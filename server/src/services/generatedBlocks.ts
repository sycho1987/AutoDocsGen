import { QueryableClient } from "../db";
import { prepareRevisionPayload } from "./revisionPayload";
import { chapterIn, ManualVersion, manualVersionOf } from "./manualVersions";
import { log, errField } from "../logger";

// 문서 안의 표·도식 중 "다른 데이터에서 자동으로 만든" 블록을 다루는 공통 규칙.
//  - 자동 생성한 리비전에는 payload.generator = { kind, ... } 표시를 남긴다.
//  - 갱신은 (a) 같은 kind의 자동 생성 블록, (b) 수정한 적 없는 예시 블록(리비전 1개, 표시 없음)만 대체한다.
//    사용자가 내용을 고쳐 저장하면 표시가 사라지므로(편집기 저장은 표시 없이 저장) 더 이상 자동으로 덮어쓰지 않는다.
//  - 블록이 아예 없으면 새로 만들고, 사용자가 직접 만든 블록만 있으면 존중해 건드리지 않는다.
//  - force(사용자가 "다시 생성"을 누름)는 지정한 블록을 무조건 대체한다. 이전 리비전은 남는다.

export type Queryable = Pick<QueryableClient, "query">;

// Mermaid 따옴표 라벨 안에서 문법을 깨거나 HTML로 해석될 수 있는 문자를 안전한 문자로 바꾼다.
export const mermaidText = (s: string) => s.replace(/"/g, "'").replace(/</g, "＜").replace(/>/g, "＞").replace(/[\r\n]+/g, " ").trim();
/** 이름(과 둘째 줄)을 담은 Mermaid 라벨 */
export const mermaidLabel = (name: string, extra?: string | null) => `"${mermaidText(name)}${extra ? `<br/>${mermaidText(extra)}` : ""}"`;
export type GeneratedBlockType = "DIAGRAM" | "TABLE" | "TEXT";

export interface GeneratedDoc {
  id: string;
  projectId: string;
  documentTypeCode: string;
  deviceId: string | null;
  /** 프로젝트의 적용 규정(없으면 versionOfDoc이 찾아 기억한다) */
  manualVersion?: ManualVersion;
}

/** 문서의 적용 규정 */
export async function versionOfDoc(db: Queryable, doc: GeneratedDoc): Promise<ManualVersion> {
  if (!doc.manualVersion) doc.manualVersion = await manualVersionOf(db, doc.projectId);
  return doc.manualVersion;
}

/** 2024 서식 기준 (문서 종류, 장절번호)가 이 문서에서 몇 절인가(services/manualVersions.ts). 이 문서에 없으면 null. */
export async function docChapter(db: Queryable, doc: GeneratedDoc, canonicalDoc: string, canonicalChapter: string): Promise<string | null> {
  return chapterIn(await versionOfDoc(db, doc), doc.documentTypeCode, canonicalDoc, canonicalChapter);
}

/** def가 가리키는 이 문서의 절 번호(local이면 이미 이 문서의 번호) */
export async function defChapter(db: Queryable, doc: GeneratedDoc, def: Pick<GeneratorDef, "docType" | "chapterNo" | "local">): Promise<string | null> {
  return def.local ? def.chapterNo : docChapter(db, doc, def.docType, def.chapterNo);
}

/** 자동 생성 규칙 하나: 어떤 문서의 어느 절에, 무엇을 근거로, 어떤 블록을 만드는가. */
export interface GeneratorDef {
  /** payload.generator.kind — 같은 종류의 자동 생성물을 알아보는 이름 */
  kind: string;
  /** 2024 서식의 문서 종류. 2022-6호 프로젝트에서는 이 문서에서 나온 문서(예: STD → STP·STD·STR)에 적용한다 */
  docType: string;
  /** 2024 서식의 장절번호(문서의 적용 규정에 맞게 바꿔 쓴다). local이면 이미 그 문서의 번호 */
  chapterNo: string;
  /** chapterNo가 이미 그 문서 목차의 번호(자료에서 만든 절 등) */
  local?: boolean;
  blockType: GeneratedBlockType;
  caption: string;
  /** 무엇이 바뀌면 다시 만드는가: structure=장비/CSC/CSU 구성, table=원천 표의 저장, schedule=프로젝트 일정 변경 */
  trigger: "structure" | "table" | "schedule" | "idrules" | "requirements" | "software";
  /** trigger가 table일 때 원천 표가 있는 절(같은 문서) */
  sourceChapterNo?: string;
  /**
   * 만들 payload(캡션 제외 가능)와 generator 표시에 남길 추가 정보. 만들 것이 없으면 null → 기존 내용을 그대로 둔다.
   * emptyOnly: 원천 자료가 비어 "해당 사항 없음"만 적는 결과 — 이미 자동 생성해 둔 블록만 고친다(양식 예시는 그대로 둔다).
   */
  build(db: Queryable, doc: GeneratedDoc): Promise<{ payload: Record<string, unknown>; info?: Record<string, unknown>; emptyOnly?: boolean } | null>;
}

/** 키 순서와 무관한 비교용 문자열(PostgreSQL JSONB는 키 순서를 바꿔 돌려준다) */
const stable = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(stable).join(",")}]` : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(",")}}` : JSON.stringify(v ?? null);

interface ExistingBlock {
  id: string;
  rev: number;
  payload: { generator?: { kind?: string } } | null;
}

/** 절 안의 같은 종류(표/도식) 블록들과 각 블록의 최신 리비전 */
async function blocksOf(db: Queryable, sectionId: string, blockType: GeneratedBlockType): Promise<ExistingBlock[]> {
  const rows = (
    await db.query(
      `SELECT cb.id,
              (SELECT MAX(revision_no) FROM content_block_revisions r WHERE r.block_id = cb.id) AS rev,
              (SELECT payload FROM content_block_revisions r WHERE r.block_id = cb.id ORDER BY revision_no DESC LIMIT 1) AS payload
       FROM section_block_bindings sbb JOIN content_blocks cb ON cb.id = sbb.block_id
       WHERE sbb.section_id = $1 AND cb.block_type = $2 ORDER BY sbb.order_index`,
      [sectionId, blockType]
    )
  ).rows;
  return rows.map((r) => ({ id: r.id, rev: Number(r.rev), payload: r.payload }));
}

/** def가 가리키는 절에 자동 생성 블록을 만들거나 갱신한다. 실제로 리비전을 썼으면 true. */
export async function upsertGeneratedBlock(
  db: Queryable,
  doc: GeneratedDoc,
  def: GeneratorDef,
  opts: { force?: boolean; blockId?: string; onlyAuto?: boolean } = {}
): Promise<boolean> {
  const chapterNo = await defChapter(db, doc, def);
  if (!chapterNo) return false; // 이 규정의 문서에는 없는 절
  const section = (await db.query(`SELECT id FROM document_sections WHERE project_document_id = $1 AND chapter_no = $2`, [doc.id, chapterNo])).rows[0];
  if (!section) return false;

  const built = await def.build(db, doc);
  if (!built) return false; // 그릴 것이 없으면 기존 내용(예시 포함)을 그대로 둔다

  const blocks = await blocksOf(db, section.id, def.blockType);
  const isAuto = (b: ExistingBlock) => b.payload?.generator?.kind === def.kind;
  const isUntouchedSample = (b: ExistingBlock) => b.rev === 1 && !b.payload?.generator;
  const target = opts.force
    ? (blocks.find((b) => b.id === opts.blockId) ?? blocks.find(isAuto) ?? blocks[0])
    : (blocks.find(isAuto) ?? blocks.find(isUntouchedSample));
  // 사용자가 직접 만든(또는 고친) 블록이 있으면 존중한다. 다른 종류의 자동 생성 블록만 있으면 그 뒤에 새로 만든다(한 절에 자동 표가 둘 이상인 경우).
  if (!target && blocks.some((b) => !b.payload?.generator)) return false;
  // onlyAuto: 이미 자동 생성해 둔 블록만 고친다(예시를 대체하거나 새로 만들지 않는다) — 원천 자료가 비었을 때 옛 내용을 지우는 데 쓴다.
  if ((opts.onlyAuto || built.emptyOnly) && !(target && isAuto(target))) return false;

  let payload: Record<string, unknown> = {
    ...(def.blockType === "TEXT" ? {} : { caption: def.caption }),
    ...built.payload,
    generator: { kind: def.kind, ...built.info },
  };
  if (def.blockType === "DIAGRAM") {
    // 원천이 그대로면(그림 제외 비교) 다시 그리지도, 리비전을 쌓지도 않는다. 지난번 그리기가 실패해 그림이 없으면 다시 그린다.
    if (target && !opts.force && isAuto(target)) {
      const { svg, renderer: _renderer, ...source } = target.payload as Record<string, unknown>;
      if (typeof svg === "string" && svg && stable(source) === stable(payload)) return false;
    }
    try {
      payload = (await prepareRevisionPayload(payload)) as Record<string, unknown>;
    } catch (err) {
      // SVG는 내보낼 때 다시 렌더링하므로 실패해도 저장은 계속한다.
      log.warn(`[generated] ${doc.documentTypeCode} ${def.chapterNo} SVG 렌더링 실패`, errField(err));
    }
  }

  // 표는 내용이 그대로면 리비전을 새로 쌓지 않는다(원천 자료를 고칠 때마다 문서 전체를 다시 맞추므로).
  if (def.blockType !== "DIAGRAM" && target && !opts.force && isAuto(target) && stable(target.payload) === stable(payload)) return false;

  let blockId: string;
  if (target) {
    blockId = target.id;
  } else {
    const order = (await db.query(`SELECT COALESCE(MAX(order_index) + 1, 0) AS next FROM section_block_bindings WHERE section_id = $1`, [section.id])).rows[0].next;
    blockId = (await db.query(`INSERT INTO content_blocks (scope, block_type, owner_section_id) VALUES ('LOCAL',$1,$2) RETURNING id`, [def.blockType, section.id])).rows[0].id;
    await db.query(`INSERT INTO section_block_bindings (section_id, block_id, order_index) VALUES ($1,$2,$3)`, [section.id, blockId, order]);
  }
  await db.query(
    `INSERT INTO content_block_revisions (block_id, revision_no, payload)
     VALUES ($1, (SELECT COALESCE(MAX(revision_no),0)+1 FROM content_block_revisions WHERE block_id = $1), $2)`,
    [blockId, payload]
  );
  return true;
}
