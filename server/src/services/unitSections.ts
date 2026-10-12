import { Queryable } from "./generatedBlocks";
import { stubMermaidFor } from "./diagram";

// SDD 양식은 CSC/CSU마다 절이 반복된다(별첨1-5 목차):
//   3.2.2 구성요소별 실행개념      → 3.2.2.i CSC → 3.2.2.i.j CSU → 3.2.2.i.j.1 OO 다이어그램
//   4.1   소프트웨어 구성요소 설계 → 4.1.i CSC(상세 Class Diagram) → 4.1.i.j CSU → 4.1.i.j.1 설계 제한사항, 4.1.i.j.2 함수설명
// 등록한 CSC/CSU를 기준으로 이 절들을 문서 목차에 자동으로 만들고(이름·순서가 바뀌면 따라가고, 지운 구성의 절은 정리한다),
// 사용자가 쓴 내용은 지우지 않는다. 자동 생성한 절은 document_sections.generated_kind가 표시되며 목차에서 직접 고칠 수 없다.

export type GeneratedKind = "exec-intro" | "exec-units" | "exec-csc" | "exec-csu" | "exec-diagram" | "design-csc" | "design-csu" | "design-limit" | "design-func";

interface UnitRow {
  id: string;
  level: "CSC" | "CSU";
  parentUnitId: string | null;
  name: string;
}

interface Desired {
  key: string;
  kind: GeneratedKind;
  unitId: string | null;
  chapterNo: string;
  title: string;
  /** 부모 절의 장번호(표준 목차의 3.2·4.1 또는 이 함수가 만든 절) */
  parentChapterNo: string;
  blocks: { blockType: "TEXT" | "TABLE" | "DIAGRAM"; payload: Record<string, unknown> }[];
}

const keyOf = (kind: string, unitId: string | null) => `${kind}:${unitId ?? ""}`;

const LIMIT_TABLE = {
  caption: "설계 제한사항",
  columns: ["구분", "내용"],
  rows: [
    ["입력조건", "○ 〔입력 조건〕"],
    ["오류, 예외처리", "○ 〔오류·예외 처리 방법〕"],
    ["입력에 대한 응답 및 응답시간", "○ 〔응답 내용과 응답시간〕"],
    ["메모리 사용", "〔사용 메모리〕"],
    ["데이터 전송방법", "해당사항 없음"],
    ["인터럽트 처리조건", "〔인터럽트 처리 조건〕"],
  ],
};
const FUNC_TABLE = (csu: string) => ({
  caption: `${csu} 변수·함수목록`,
  columns: ["구분", "형식(반환값)", "이름", "기능"],
  rows: [
    ["변수", "〔형식〕", "〔변수명〕", "〔기능〕"],
    ["함수", "〔반환 형식〕", "〔함수명()〕", "〔기능〕"],
  ],
});

/** 등록한 CSC/CSU(문서가 CSCI 전용이면 그 CSCI의 것, 공통 문서면 모든 CSCI의 것)에서 만들어야 할 절 목록. 순수 함수. */
export function desiredUnitSections(cscs: { csc: UnitRow; csus: UnitRow[] }[]): Desired[] {
  if (cscs.length === 0) return [];
  const out: Desired[] = [];
  const add = (d: Omit<Desired, "key">) => out.push({ ...d, key: keyOf(d.kind, d.unitId) });
  add({ kind: "exec-intro", unitId: null, chapterNo: "3.2.1", title: "실행 개념", parentChapterNo: "3.2", blocks: [{ blockType: "DIAGRAM", payload: { diagramType: "flowchart", mermaidSource: stubMermaidFor("flowchart", "소프트웨어 구성요소 실행 개념"), caption: "소프트웨어 구성요소 실행 개념도" } }] });
  add({ kind: "exec-units", unitId: null, chapterNo: "3.2.2", title: "구성요소별 실행개념", parentChapterNo: "3.2", blocks: [] });
  cscs.forEach(({ csc, csus }, i) => {
    const e = `3.2.2.${i + 1}`;
    const d = `4.1.${i + 1}`;
    add({ kind: "exec-csc", unitId: csc.id, chapterNo: e, title: csc.name, parentChapterNo: "3.2.2", blocks: [] });
    add({ kind: "design-csc", unitId: csc.id, chapterNo: d, title: csc.name, parentChapterNo: "4.1", blocks: [{ blockType: "DIAGRAM", payload: { diagramType: "class", mermaidSource: stubMermaidFor("class", csc.name), caption: `${csc.name} 상세 Class Diagram` } }] });
    csus.forEach((csu, j) => {
      const ej = `${e}.${j + 1}`;
      const dj = `${d}.${j + 1}`;
      add({ kind: "exec-csu", unitId: csu.id, chapterNo: ej, title: csu.name, parentChapterNo: e, blocks: [] });
      add({ kind: "exec-diagram", unitId: csu.id, chapterNo: `${ej}.1`, title: "OO 다이어그램", parentChapterNo: ej, blocks: [{ blockType: "DIAGRAM", payload: { diagramType: "sequence", mermaidSource: stubMermaidFor("sequence", `${csu.name} 실행 흐름`), caption: `${csu.name} OO 다이어그램` } }] });
      add({ kind: "design-csu", unitId: csu.id, chapterNo: dj, title: csu.name, parentChapterNo: d, blocks: [] });
      add({ kind: "design-limit", unitId: csu.id, chapterNo: `${dj}.1`, title: "설계 제한사항", parentChapterNo: dj, blocks: [{ blockType: "TABLE", payload: LIMIT_TABLE }] });
      add({ kind: "design-func", unitId: csu.id, chapterNo: `${dj}.2`, title: "함수설명", parentChapterNo: dj, blocks: [{ blockType: "TABLE", payload: FUNC_TABLE(csu.name) }] });
    });
  });
  return out;
}

interface ExistingRow {
  id: string;
  parentId: string | null;
  chapterNo: string;
  title: string;
  kind: GeneratedKind;
  unitId: string | null;
  snapshotted: boolean;
  /** 사람이 고친 블록이 있는지(있으면 지우지 않고 직접 추가한 절로 남긴다) */
  touched: boolean;
}

export interface SyncResult {
  created: number;
  updated: number;
  removed: number;
  kept: number;
}

/**
 * SDD 문서의 CSC/CSU 기반 절을 구성에 맞춘다. SDD가 아니면 아무것도 하지 않는다.
 *  - 확정한 버전(스냅샷)에 들어간 절이 하나라도 있으면 "고정 번호 모드": 이미 있는 절의 번호·제목은 건드리지 않고(확정본이 달라지지 않게), 새 구성의 절은 남는 번호에 덧붙인다.
 *  - 없으면 구성 순서대로 번호를 다시 매기고 이름을 맞춘다.
 *  - 구성이 사라진 절은, 사람이 고친 내용이 없고 확정본에도 없으면 지우고, 아니면 직접 추가한 절로 남긴다(내용 보존).
 */
export async function syncUnitSections(db: Queryable, doc: { id: string; projectId: string; documentTypeCode: string; deviceId: string | null }): Promise<SyncResult> {
  const result: SyncResult = { created: 0, updated: 0, removed: 0, kept: 0 };
  if (doc.documentTypeCode !== "SDD") return result;

  // 1) 구성: CSCI 전용 문서는 그 CSCI의 CSC/CSU, 공통 문서는 프로젝트 전체
  const units = (
    await db.query(
      `SELECT su.id, su.level, su.parent_unit_id AS "parentUnitId", su.name
       FROM software_units su JOIN devices d ON d.id = su.device_id
       WHERE d.project_id = $1 ${doc.deviceId ? "AND d.id = $2" : ""}
       ORDER BY d.created_at, d.id, su.order_index, su.created_at, su.name`,
      doc.deviceId ? [doc.projectId, doc.deviceId] : [doc.projectId]
    )
  ).rows as UnitRow[];
  const cscs = units.filter((u) => u.level === "CSC").map((csc) => ({ csc, csus: units.filter((u) => u.level === "CSU" && u.parentUnitId === csc.id) }));

  // 2) 부모가 될 표준 절(3.2, 4.1)이 지워졌으면 그 가지는 만들지 않는다.
  const sections = (
    await db.query(
      `SELECT ds.id, ds.parent_section_id AS "parentId", ds.chapter_no AS "chapterNo", ds.title, ds.generated_kind AS kind, ds.generated_unit_id AS "unitId",
              EXISTS (SELECT 1 FROM document_version_snapshots s WHERE s.section_id = ds.id) AS snapshotted,
              EXISTS (SELECT 1 FROM section_block_bindings sbb JOIN content_block_revisions r ON r.block_id = sbb.block_id
                      WHERE sbb.section_id = ds.id AND (r.author_id IS NOT NULL OR r.revision_no > 1)) AS touched
       FROM document_sections ds WHERE ds.project_document_id = $1`,
      [doc.id]
    )
  ).rows as (ExistingRow & { kind: GeneratedKind | null })[];
  const byChapter = new Map(sections.map((s) => [s.chapterNo, s]));
  const generated = sections.filter((s): s is ExistingRow => !!s.kind);
  const existingByKey = new Map(generated.map((s) => [keyOf(s.kind, s.unitId), s]));
  const hasParent = (n: string) => byChapter.has(n);

  const desired = desiredUnitSections(cscs).filter((d) => (["3.2", "4.1"].includes(d.parentChapterNo) ? hasParent(d.parentChapterNo) : true));
  const desiredKeys = new Set(desiredUnitSections(cscs).map((d) => d.key));
  const obsolete = generated.filter((s) => !desiredKeys.has(keyOf(s.kind, s.unitId)));
  // 사람이 고쳤거나 확정본에 든 절은 지우지 않는다. 그 절의 부모(구성에서 만든 묶음 절)도 함께 남긴다 — 부모를 지우면 하위 절이 따라 지워진다.
  const protectedIds = new Set(obsolete.filter((s) => s.touched || s.snapshotted).map((s) => s.id));
  const byId = new Map(sections.map((s) => [s.id, s]));
  for (const id of [...protectedIds]) {
    for (let p = byId.get(id)?.parentId; p; p = byId.get(p)?.parentId ?? null) protectedIds.add(p);
  }
  // 지울 절의 번호는 다시 쓸 수 있다.
  const removable = obsolete.filter((s) => !protectedIds.has(s.id));
  // 확정본에 든 절이 있거나 사람이 고친 절이 사라진 구성에 남게 되면, 번호를 다시 매기지 않고 덧붙이기만 한다(그 절들의 번호를 지키려고).
  const frozen = generated.some((s) => s.snapshotted) || protectedIds.size > 0;

  // 3) 번호 배정
  const used = new Set(sections.filter((s) => !removable.some((r) => r.id === s.id)).map((s) => s.chapterNo));
  const assigned = new Map<string, string>(); // desired 장번호(원래) → 실제 장번호
  const parentOf = (d: Desired) => assigned.get(d.parentChapterNo) ?? d.parentChapterNo;
  const plan: { d: Desired; chapterNo: string; existing?: ExistingRow }[] = [];
  for (const d of desired) {
    const existing = existingByKey.get(d.key);
    let chapterNo = d.chapterNo;
    if (frozen) {
      if (existing) chapterNo = existing.chapterNo;
      else {
        const parent = parentOf(d);
        let n = 1;
        while (used.has(`${parent}.${n}`)) n += 1;
        chapterNo = `${parent}.${n}`;
      }
    } else {
      const holder = byChapter.get(chapterNo);
      const holderWillMove = holder?.kind && !removable.some((r) => r.id === holder.id) && desiredKeys.has(keyOf(holder.kind, holder.unitId));
      if (holder && holder.id !== existing?.id && !holderWillMove && !removable.some((r) => r.id === holder.id)) {
        // 직접 추가한 절이 이 번호를 쓰고 있으면 건너뛴다(사용자 내용을 옮기지 않는다).
        console.warn(`[unitSections] ${chapterNo}는 직접 추가한 절이 쓰고 있어 건너뜁니다.`);
        continue;
      }
    }
    assigned.set(d.chapterNo, chapterNo);
    used.add(chapterNo);
    plan.push({ d, chapterNo, existing });
  }

  // 4) 사라진 구성의 절은 위에서 가려 두었다(obsolete).

  // 5) 적용: 번호가 바뀌는 절은 임시 번호로 옮긴 뒤 최종 번호를 준다(UNIQUE 충돌 방지).
  for (const p of plan) {
    if (p.existing && p.existing.chapterNo !== p.chapterNo && !p.existing.snapshotted) {
      await db.query(`UPDATE document_sections SET chapter_no = $1 WHERE id = $2`, [`~${p.existing.id}`, p.existing.id]);
    }
  }
  for (const s of obsolete) {
    if (!protectedIds.has(s.id)) {
      await db.query(`DELETE FROM document_sections WHERE id = $1`, [s.id]);
      result.removed += 1;
    } else {
      await db.query(`UPDATE document_sections SET generated_kind = NULL, generated_unit_id = NULL WHERE id = $1`, [s.id]);
      result.kept += 1;
    }
  }
  const idByChapter = new Map<string, string>(sections.filter((s) => !obsolete.some((o) => o.id === s.id)).map((s) => [s.chapterNo, s.id]));
  const idOfPlanned = new Map<string, string>(); // 실제 장번호 → 절 id
  let order = Number((await db.query(`SELECT COALESCE(MAX(order_index), -1) + 1 AS next FROM document_sections WHERE project_document_id = $1`, [doc.id])).rows[0].next);
  for (const p of plan) {
    const parentNo = p.d.parentChapterNo === "3.2" || p.d.parentChapterNo === "4.1" ? p.d.parentChapterNo : assigned.get(p.d.parentChapterNo);
    const parentId = (parentNo && (idOfPlanned.get(parentNo) ?? idByChapter.get(parentNo))) ?? null;
    if (p.existing) {
      const frozenRow = p.existing.snapshotted;
      if (!frozenRow && (p.existing.chapterNo !== p.chapterNo || p.existing.title !== p.d.title)) {
        await db.query(`UPDATE document_sections SET chapter_no = $1, title = $2, title_override = NULL, parent_section_id = $3 WHERE id = $4`, [p.chapterNo, p.d.title, parentId, p.existing.id]);
        result.updated += 1;
      }
      idOfPlanned.set(p.chapterNo, p.existing.id);
      continue;
    }
    const inserted = await db.query(
      `INSERT INTO document_sections (project_document_id, template_section_id, parent_section_id, chapter_no, title, order_index, generated_kind, generated_unit_id)
       VALUES ($1, NULL, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [doc.id, parentId, p.chapterNo, p.d.title, order++, p.d.kind, p.d.unitId]
    );
    const sectionId = inserted.rows[0].id as string;
    idOfPlanned.set(p.chapterNo, sectionId);
    result.created += 1;
    for (let i = 0; i < p.d.blocks.length; i++) {
      const b = p.d.blocks[i];
      const block = await db.query(`INSERT INTO content_blocks (scope, block_type, owner_section_id) VALUES ('LOCAL', $1, $2) RETURNING id`, [b.blockType, sectionId]);
      await db.query(`INSERT INTO section_block_bindings (section_id, block_id, order_index) VALUES ($1,$2,$3)`, [sectionId, block.rows[0].id, i]);
      await db.query(`INSERT INTO content_block_revisions (block_id, revision_no, payload) VALUES ($1,1,$2)`, [block.rows[0].id, b.payload]);
    }
  }
  return result;
}
