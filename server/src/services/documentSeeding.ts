import { QueryableClient } from "../db";
import { systemToken } from "./identifiers";

type SampleBlockSpec = { type: "text" | "table" | "diagram"; [key: string]: unknown };

// 프로젝트에 값이 입력되지 않은 토큰을 대체할 때 쓰는, 원본 서식과 동일한 방식의 [대괄호] 표기.
const TOKEN_FALLBACK_LABEL: Record<string, string> = {
  PROJECT: "체계명",
  MODEL_NO: "모델번호",
  DEVICE_ABBR: "장비약어",
  SYSTEM_VERSION: "버전번호",
};

/**
 * 토큰 자리(`{{KEY}}` 또는 `[라벨]`)에 넣을 값. 장비약어는 적용범위식별 표의 표기("SS1(Sample System 1)")라서,
 * 식별자 예시 안(앞뒤가 - 또는 –, 예: D-{{DEVICE_ABBR}}-XXX-001)에는 실제 식별자와 같은 장비명(systemToken, "SS1")을 넣는다.
 */
function tokenValue(key: string, value: string, whole: string, at: number, length: number): string {
  const inIdentifier = /[-–]/.test(whole[at - 1] ?? "") || /[-–]/.test(whole[at + length] ?? "");
  return key === "DEVICE_ABBR" && inIdentifier ? systemToken(value) : value;
}

// section_templates.sample_content 안의 {{TOKEN}}들을 모든 문자열 필드(표 셀 포함)에서 재귀적으로 치환한다.
// 프로젝트에 값이 없는 토큰은 원본 서식과 동일한 방식으로 [대괄호] placeholder로 대체한다(값이 생기면 refreshProjectPlaceholders가 채운다).
export function substituteProjectTokens(value: unknown, tokens: Record<string, string | null>): unknown {
  if (typeof value === "string") {
    return value.replace(/\{\{(\w+)\}\}/g, (match, key: string, at: number, whole: string) => {
      const v = tokens[key];
      return v == null ? `[${TOKEN_FALLBACK_LABEL[key] ?? key}]` : tokenValue(key, v, whole, at, match.length);
    });
  }
  if (Array.isArray(value)) return value.map((v) => substituteProjectTokens(v, tokens));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = substituteProjectTokens(v, tokens);
    return out;
  }
  return value;
}

export async function getSubstitutionTokens(client: QueryableClient, projectId: string): Promise<Record<string, string | null>> {
  const projectRow = await client.query(
    `SELECT name, model_no AS "modelNo", device_abbr AS "deviceAbbr", system_version AS "systemVersion"
     FROM projects WHERE id = $1`,
    [projectId]
  );
  const project = projectRow.rows[0];
  // 예시 초안(sample_content)의 {{PROJECT}}/{{MODEL_NO}}/{{DEVICE_ABBR}}/{{SYSTEM_VERSION}} 토큰을 프로젝트 값으로 치환한다.
  const projectLabel = project ? `${project.name}${project.modelNo ? `(${project.modelNo})` : ""}` : "";
  return {
    PROJECT: projectLabel,
    // 비운 값(빈 글자)은 없는 것과 같이 자리표시자로 둔다.
    MODEL_NO: project?.modelNo || null,
    DEVICE_ABBR: project?.deviceAbbr || null,
    SYSTEM_VERSION: project?.systemVersion || null,
  };
}

// 문서(project_documents 행)에 표준 장/절 트리와 예시 블록을 채워 넣는다. 프로젝트 공통 문서와
// CSCI 전용 문서 인스턴스 둘 다 처음 만들어질 때 동일하게 이 시딩이 필요하다.
export async function seedDocumentSections(
  client: QueryableClient,
  documentId: string,
  documentTypeCode: string,
  substitutionTokens: Record<string, string | null>
) {
  const existingSections = await client.query(`SELECT 1 FROM document_sections WHERE project_document_id = $1 LIMIT 1`, [
    documentId,
  ]);
  if (existingSections.rowCount !== 0) return;

  // 프로젝트의 적용 규정(services/manualVersions.ts)의 서식으로 만든다.
  const templates = await client.query(
    `SELECT id, parent_section_id, order_index, chapter_no, title, sample_content FROM section_templates
     WHERE document_type_code = $1
       AND manual_version = (SELECT p.manual_version FROM project_documents pd JOIN projects p ON p.id = pd.project_id WHERE pd.id = $2)
     ORDER BY chapter_sort_key(chapter_no)`,
    [documentTypeCode, documentId]
  );
  const templateIdToSectionId = new Map<string, string>();
  for (const t of templates.rows as SectionTemplateRow[]) {
    const parentSectionId = t.parent_section_id ? templateIdToSectionId.get(t.parent_section_id) ?? null : null;
    templateIdToSectionId.set(t.id, await insertSectionFromTemplate(client, documentId, t, parentSectionId, substitutionTokens));
  }
}

export interface SectionTemplateRow {
  id: string;
  parent_section_id: string | null;
  order_index: number;
  chapter_no: string;
  title: string;
  sample_content: unknown;
}

// 템플릿 절 하나를 문서에 만들고(예시 블록 포함) 새 절의 id를 돌려준다. 문서 최초 시딩과 삭제한 절의 복원에서 함께 쓴다.
export async function insertSectionFromTemplate(
  client: QueryableClient,
  documentId: string,
  t: SectionTemplateRow,
  parentSectionId: string | null,
  substitutionTokens: Record<string, string | null>
): Promise<string> {
  const inserted = await client.query(
    `INSERT INTO document_sections (project_document_id, template_section_id, parent_section_id, chapter_no, title, order_index)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [documentId, t.id, parentSectionId, t.chapter_no, t.title, t.order_index]
  );
  const sectionId = inserted.rows[0].id as string;

  // 절 생성 시 예시 블록(문장/표/다이어그램)이 있으면 미리 채워 넣는다(빈 목차만 보고 작성을 시작해야 하는 부담을 줄임).
  const sampleBlocks = (t.sample_content as SampleBlockSpec[] | null) ?? [];
  for (let i = 0; i < sampleBlocks.length; i++) {
    const { type, ...rest } = sampleBlocks[i];
    const blockType = type === "text" ? "TEXT" : type === "table" ? "TABLE" : "DIAGRAM";
    const block = await client.query(
      `INSERT INTO content_blocks (scope, block_type, owner_section_id) VALUES ('LOCAL',$1,$2) RETURNING id`,
      [blockType, sectionId]
    );
    await client.query(`INSERT INTO section_block_bindings (section_id, block_id, order_index) VALUES ($1,$2,$3)`, [
      sectionId,
      block.rows[0].id,
      i,
    ]);
    const payload = substituteProjectTokens(rest, substitutionTokens);
    await client.query(`INSERT INTO content_block_revisions (block_id, revision_no, payload) VALUES ($1,1,$2)`, [
      block.rows[0].id,
      payload,
    ]);
  }
  return sectionId;
}

const SAMPLE_BLOCK_TYPE: Record<string, "TEXT" | "TABLE" | "DIAGRAM"> = { text: "TEXT", table: "TABLE", diagram: "DIAGRAM" };

/**
 * 실수로 지운 양식 예시를 되살린다. 절의 템플릿 예시 중 "지금 절에 없는 종류/개수"만 끝에 다시 추가한다
 * (예: 예시가 텍스트 1·표 1인데 표만 남아 있으면 텍스트만 추가). 이미 있는 블록은 건드리지 않아 중복되거나 덮어쓰지 않는다.
 * 돌려주는 값은 추가한 블록 수. 예시가 없는 절(사용자가 직접 추가한 절 등)은 null.
 */
export async function restoreSectionSamples(client: QueryableClient, projectId: string, documentId: string, sectionId: string): Promise<number | null> {
  const row = (
    await client.query(
      `SELECT st.sample_content, st.content_lock AS "contentLock" FROM document_sections ds JOIN section_templates st ON st.id = ds.template_section_id
       WHERE ds.id = $1 AND ds.project_document_id = $2`,
      [sectionId, documentId]
    )
  ).rows[0];
  const samples = ((row?.sample_content as SampleBlockSpec[] | null) ?? []).filter((s) => SAMPLE_BLOCK_TYPE[s.type]);
  if (samples.length === 0) return null;

  const existing = (
    await client.query(
      `SELECT cb.id, cb.block_type AS "blockType" FROM section_block_bindings sbb JOIN content_blocks cb ON cb.id = sbb.block_id WHERE sbb.section_id = $1 ORDER BY sbb.order_index`,
      [sectionId]
    )
  ).rows as { id: string; blockType: string }[];
  const have: Record<string, number> = {};
  for (const e of existing) have[e.blockType] = (have[e.blockType] ?? 0) + 1;

  const tokens = await getSubstitutionTokens(client, projectId);
  // 표준 문안·고정 형식(FIXED) 절은 직접 고칠 수 없으므로, 프로젝트 정보가 바뀐 뒤에도 문안을 맞출 수 있게
  // 이미 있는 블록을 같은 종류의 예시 순서대로 새 리비전으로 다시 채운다.
  let refilled = 0;
  if (row.contentLock === "FIXED") {
    const taken: Record<string, number> = {};
    for (const sample of samples) {
      const blockType = SAMPLE_BLOCK_TYPE[sample.type];
      const idx = taken[blockType] ?? 0;
      const target = existing.filter((e) => e.blockType === blockType)[idx];
      taken[blockType] = idx + 1;
      if (!target) continue;
      const { type: _t, ...rest } = sample;
      const payload = substituteProjectTokens(rest, tokens);
      const latest = (await client.query(`SELECT payload FROM content_block_revisions WHERE block_id = $1 ORDER BY revision_no DESC LIMIT 1`, [target.id])).rows[0];
      if (latest && JSON.stringify(latest.payload) === JSON.stringify(payload)) continue;
      await client.query(
        `INSERT INTO content_block_revisions (block_id, revision_no, payload)
         VALUES ($1, (SELECT COALESCE(MAX(revision_no),0)+1 FROM content_block_revisions WHERE block_id = $1), $2)`,
        [target.id, payload]
      );
      refilled += 1;
    }
  }
  let order = Number((await client.query(`SELECT COALESCE(MAX(order_index) + 1, 0) AS next FROM section_block_bindings WHERE section_id = $1`, [sectionId])).rows[0].next);
  let added = 0;
  const seen: Record<string, number> = {};
  for (const sample of samples) {
    const blockType = SAMPLE_BLOCK_TYPE[sample.type];
    seen[blockType] = (seen[blockType] ?? 0) + 1;
    if (seen[blockType] <= (have[blockType] ?? 0)) continue; // 이 종류는 이미 그만큼 있다
    const { type: _type, ...rest } = sample;
    const block = await client.query(`INSERT INTO content_blocks (scope, block_type, owner_section_id) VALUES ('LOCAL',$1,$2) RETURNING id`, [blockType, sectionId]);
    await client.query(`INSERT INTO section_block_bindings (section_id, block_id, order_index) VALUES ($1,$2,$3)`, [sectionId, block.rows[0].id, order]);
    await client.query(`INSERT INTO content_block_revisions (block_id, revision_no, payload) VALUES ($1,1,$2)`, [block.rows[0].id, substituteProjectTokens(rest, tokens)]);
    order += 1;
    added += 1;
  }
  return added + refilled;
}

const RENDERED_KEYS = new Set(["svg", "mermaidSource", "renderer"]);

/** 최신 리비전의 글을 바꿔 저장한다(손대지 않은 예시는 그 자리에서, 사람이 고친 블록은 새 리비전으로, 확정본에 든 예시는 그대로). 바꿨으면 true */
async function saveReplaced(client: QueryableClient, r: { id: string; blockId: string; revisionNo: number; authorId: string | null; payload: unknown; snapshotted: boolean | number }, next: unknown, authorId: string | null): Promise<boolean> {
  if (JSON.stringify(next) === JSON.stringify(r.payload)) return false;
  const untouched = Number(r.revisionNo) === 1 && !r.authorId;
  if (untouched && r.snapshotted) return false;
  if (untouched) await client.query(`UPDATE content_block_revisions SET payload = $1 WHERE id = $2`, [next, r.id]);
  else {
    await client.query(
      `INSERT INTO content_block_revisions (block_id, revision_no, payload, author_id)
       VALUES ($1, (SELECT COALESCE(MAX(revision_no), 0) + 1 FROM content_block_revisions WHERE block_id = $1), $2, $3)`,
      [r.blockId, next, authorId]
    );
  }
  return true;
}

/**
 * 프로젝트 정보를 나중에 채웠을 때, 이미 만든 절에 남은 [모델번호]·[장비약어]·[버전번호]·[체계명] 자리표시자를 그 값으로 바꾼다.
 * 값이 생긴 항목만 바꾸고, 각 블록의 최신 내용만 본다.
 *  - 손대지 않은 예시 블록(리비전 1개, 작성자 없음, 확정 버전에 들지 않음): 그 리비전을 그 자리에서 고친다
 *    (처음부터 그 값으로 만든 것과 같다 — 작성 진도·자동 생성에서 "고친 블록"으로 보지 않게).
 *  - 확정 버전에 든 손대지 않은 예시: 그대로 둔다(새 리비전을 쌓으면 "고친 블록"이 되고, 고치면 확정본이 바뀐다). 점검이 자리표시자를 알려 준다.
 *  - 사람이 고친 블록: 바꾼 사람(authorId)으로 새 리비전을 더한다.
 * 바꾼 블록 수를 돌려준다.
 */
export async function refreshProjectPlaceholders(client: QueryableClient, projectId: string, authorId: string | null): Promise<number> {
  const tokens = await getSubstitutionTokens(client, projectId); // [체계명]은 시딩과 같은 "이름(모델번호)"
  const replacements: [string, string, string][] = []; // [자리표시자, 토큰 이름, 값]
  for (const [key, label] of Object.entries(TOKEN_FALLBACK_LABEL)) {
    const value = tokens[key];
    if (value) replacements.push([`[${label}]`, key, value]);
  }
  if (!replacements.length) return 0;
  // 도식의 그림(svg)·코드(mermaidSource)·렌더러 표시는 서버가 Mermaid로 그린 결과라 글자를 직접 바꾸지 않는다
  // (이스케이프 없이 HTML이 들어가고 코드와 그림이 어긋난다). 캡션 등 나머지 글자만 바꾼다.
  const replaceIn = (v: unknown): unknown => {
    if (typeof v === "string")
      return replacements.reduce((s, [from, key, value]) => {
        let out = "";
        let i = 0;
        for (let at = s.indexOf(from); at >= 0; at = s.indexOf(from, i)) {
          out += s.slice(i, at) + tokenValue(key, value, s, at, from.length);
          i = at + from.length;
        }
        return out + s.slice(i);
      }, v);
    if (Array.isArray(v)) return v.map(replaceIn);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, RENDERED_KEYS.has(k) ? x : replaceIn(x)]));
    return v;
  };
  const like = replacements.map((_, i) => `CAST(r.payload AS TEXT) LIKE $${i + 2}`).join(" OR ");
  const rows = (
    await client.query(
      `SELECT r.id, r.block_id AS "blockId", r.revision_no AS "revisionNo", r.author_id AS "authorId", r.payload,
              EXISTS (SELECT 1 FROM document_version_snapshots s WHERE s.block_revision_id = r.id) AS "snapshotted"
         FROM content_block_revisions r
         JOIN content_blocks cb ON cb.id = r.block_id
         LEFT JOIN document_sections ds ON ds.id = cb.owner_section_id
         LEFT JOIN project_documents pd ON pd.id = ds.project_document_id
        WHERE (pd.project_id = $1 OR cb.owner_project_id = $1)
          AND r.revision_no = (SELECT MAX(x.revision_no) FROM content_block_revisions x WHERE x.block_id = r.block_id)
          AND (${like})`,
      [projectId, ...replacements.map(([from]) => `%${from}%`)]
    )
  ).rows as { id: string; blockId: string; revisionNo: number; authorId: string | null; payload: unknown; snapshotted: boolean | number }[];
  let changed = 0;
  for (const r of rows) {
    const payload = typeof r.payload === "string" ? JSON.parse(r.payload) : r.payload;
    const next = replaceIn(payload);
    if (await saveReplaced(client, { ...r, payload }, next, authorId)) changed++;
  }
  return changed;
}

/**
 * 프로젝트 정보(사업명·모델번호·장비약어·버전)를 고쳤을 때, 양식 예시에서 온 글의 옛 값을 새 값으로 바꾼다.
 * 절의 양식 예시를 옛 값으로 채운 글과 똑같은 칸·줄만 바꾼다 — 사람이 직접 쓴 문장에서 짧은 옛 값(ADG, 1.0)을 찾아 바꾸면 식별자나 다른 수치까지 바뀐다.
 * 리비전을 다루는 방법은 refreshProjectPlaceholders와 같다. 바꾼 블록 수를 돌려준다.
 */
export async function refreshProjectValues(client: QueryableClient, projectId: string, before: Record<string, string | null>, authorId: string | null): Promise<number> {
  const after = await getSubstitutionTokens(client, projectId);
  const rows = (
    await client.query(
      `SELECT r.id, r.block_id AS "blockId", r.revision_no AS "revisionNo", r.author_id AS "authorId", r.payload, st.sample_content AS "sample",
              EXISTS (SELECT 1 FROM document_version_snapshots s WHERE s.block_revision_id = r.id) AS "snapshotted"
         FROM content_block_revisions r
         JOIN content_blocks cb ON cb.id = r.block_id
         JOIN document_sections ds ON ds.id = cb.owner_section_id
         JOIN project_documents pd ON pd.id = ds.project_document_id
         JOIN section_templates st ON st.id = ds.template_section_id
        WHERE pd.project_id = $1
          AND r.revision_no = (SELECT MAX(x.revision_no) FROM content_block_revisions x WHERE x.block_id = r.block_id)
          AND CAST(st.sample_content AS TEXT) LIKE '%{{%'`,
      [projectId]
    )
  ).rows as { id: string; blockId: string; revisionNo: number; authorId: string | null; payload: unknown; sample: unknown; snapshotted: boolean | number }[];
  const parsed = (v: unknown) => (typeof v === "string" ? JSON.parse(v) : v);
  let changed = 0;
  for (const r of rows) {
    const swaps = new Map<string, string>();
    const collect = (v: unknown): void => {
      if (typeof v === "string") {
        for (const part of new Set([v, ...v.split("\n")])) {
          if (!/\{\{\w+\}\}/.test(part)) continue;
          const from = substituteProjectTokens(part, before) as string;
          const to = substituteProjectTokens(part, after) as string;
          if (from !== to) swaps.set(from, to);
        }
      } else if (v && typeof v === "object") Object.values(v).forEach(collect);
    };
    collect(parsed(r.sample));
    if (!swaps.size) continue;
    const payload = parsed(r.payload) as Record<string, unknown>;
    if (payload?.generator) continue; // 자료에서 만드는 표·도식은 생성 규칙이 다시 만든다
    const keep = payload?.svg ? RENDERED_KEYS : new Set<string>(); // 아직 그리지 않은 예시 도식은 어긋날 그림이 없어 코드도 바꾼다
    const replaceIn = (v: unknown): unknown => {
      if (typeof v === "string") return swaps.get(v) ?? v.split("\n").map((line) => swaps.get(line) ?? line).join("\n");
      if (Array.isArray(v)) return v.map(replaceIn);
      if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, keep.has(k) ? x : replaceIn(x)]));
      return v;
    };
    if (await saveReplaced(client, { ...r, payload }, replaceIn(payload), authorId)) changed++;
  }
  return changed;
}
