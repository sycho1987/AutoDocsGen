import { pool } from "../db";

// 프로젝트 찾기(찾기만, 바꾸기 없음): 작성 중인 최신 내용에서 글자를 찾아 위치와 앞뒤 글자를 돌려준다.
//  - 문서: 블록(텍스트 본문, 표의 머리글·칸, 표·그림·도식의 캡션)과 절 제목. 확정 버전과 도식 코드(Mermaid)는 찾지 않는다.
//  - 자료: 요구사항·설계·시험(문서 장절로 반영되기 전의 원천). 문서 하나로 좁히면 찾지 않는다.
// 대소문자는 구분하지 않는다. 결과는 최대 LIMIT건(넘으면 truncated).

export const SEARCH_LIMIT = 200;
const CONTEXT = 30;

export type SearchHit =
  | {
      kind: "document";
      documentId: string;
      documentTypeCode: string;
      deviceName: string | null;
      sectionId: string;
      chapterNo: string;
      sectionTitle: string;
      blockId: string | null;
      /** 찾은 곳: 절 제목, 본문, 표, 캡션 */
      field: string;
      snippet: string;
      count: number;
    }
  | {
      kind: "requirement" | "design" | "test";
      id: string;
      /** 요구사항 화면의 탭(system·software·design·test) */
      tab: string;
      field: string;
      snippet: string;
      count: number;
    };

/** text 안의 첫 일치 앞뒤를 잘라 보여 줄 글자와 일치 수. 없으면 null. */
export function matchIn(text: string | null | undefined, term: string): { snippet: string; count: number } | null {
  if (!text) return null;
  const hay = text.toLowerCase();
  const needle = term.toLowerCase();
  let at = hay.indexOf(needle);
  if (at < 0) return null;
  const first = at;
  let count = 0;
  while (at >= 0) {
    count++;
    at = hay.indexOf(needle, at + needle.length);
  }
  const start = Math.max(0, first - CONTEXT);
  const end = Math.min(text.length, first + term.length + CONTEXT);
  const snippet = `${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`.replace(/\s+/g, " ");
  return { snippet, count };
}

/** LIKE 패턴의 특수 문자(\ % _)를 글자 그대로 찾게 바꾼다(ESCAPE '\'). */
const likePattern = (term: string) => `%${term.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** 블록 payload에서 찾을 글자 칸: [칸 이름, 글자] */
function blockFields(blockType: string, payload: Record<string, unknown>): [string, string][] {
  const out: [string, string][] = [];
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const cell = (v: unknown) => (v == null ? "" : String(v)); // 표 칸에는 숫자도 있다(엑셀에서 올린 표)
  if (blockType === "TEXT") out.push(["본문", str(payload.markdown)]);
  if (blockType === "TABLE") {
    const cols = Array.isArray(payload.columns) ? payload.columns.map(cell) : [];
    const rows = Array.isArray(payload.rows) ? (payload.rows as unknown[]).map((r) => (Array.isArray(r) ? r.map(cell).join(" | ") : "")) : [];
    out.push(["표", [cols.join(" | "), ...rows].join("\n")]);
  }
  out.push(["캡션", str(payload.caption)]);
  return out;
}

export async function searchProject(projectId: string, term: string, opts: { documentId?: string } = {}): Promise<{ hits: SearchHit[]; truncated: boolean }> {
  const hits: SearchHit[] = [];
  const full = () => hits.length > SEARCH_LIMIT; // 상한을 넘으면 더 찾지 않는다
  const pattern = likePattern(term);
  // JSON 글자(payload)는 따옴표·역슬래시·줄바꿈을 이스케이프하고, 표 칸은 JS에서 " | "로 잇는다.
  // 그런 글자가 든 검색어는 DB에서 미리 거르지 않고(모든 최신 블록을 읽어) JS에서만 맞춘다.
  const jsonSafe = !/["\\\n]|\s\|\s/.test(term);
  const docFilter = opts.documentId ? `AND pd.id = $3` : "";
  const params = opts.documentId ? [projectId, pattern, opts.documentId] : [projectId, pattern];
  const ORDER = `ORDER BY pd.document_type_code, d.name NULLS FIRST, chapter_sort_key(ds.chapter_no)`;

  // 절 제목(장절 번호 포함)
  const sections = (
    await pool.query(
      `SELECT pd.id AS "documentId", pd.document_type_code AS "documentTypeCode", d.name AS "deviceName",
              ds.id AS "sectionId", ds.chapter_no AS "chapterNo", COALESCE(ds.title_override, ds.title) AS "sectionTitle"
         FROM document_sections ds
         JOIN project_documents pd ON pd.id = ds.project_document_id
         LEFT JOIN devices d ON d.id = pd.device_id
        WHERE pd.project_id = $1 AND pd.status <> 'TAILORED_OUT' ${docFilter}
          AND LOWER(ds.chapter_no || ' ' || COALESCE(ds.title_override, ds.title)) LIKE $2 ESCAPE '\\'
        ${ORDER}`,
      params
    )
  ).rows as { documentId: string; documentTypeCode: string; deviceName: string | null; sectionId: string; chapterNo: string; sectionTitle: string }[];
  for (const s of sections) {
    const m = matchIn(`${s.chapterNo} ${s.sectionTitle}`, term);
    if (m) hits.push({ kind: "document", ...s, blockId: null, field: "절 제목", ...m });
  }

  // 블록(각 블록의 최신 리비전). 공유 블록(개념도·용어)은 연결된 절마다 나온다.
  const blocks = (
    await pool.query(
      `SELECT pd.id AS "documentId", pd.document_type_code AS "documentTypeCode", d.name AS "deviceName",
              ds.id AS "sectionId", ds.chapter_no AS "chapterNo", COALESCE(ds.title_override, ds.title) AS "sectionTitle",
              cb.id AS "blockId", cb.block_type AS "blockType", r.payload
         FROM section_block_bindings sbb
         JOIN document_sections ds ON ds.id = sbb.section_id
         JOIN project_documents pd ON pd.id = ds.project_document_id
         LEFT JOIN devices d ON d.id = pd.device_id
         JOIN content_blocks cb ON cb.id = sbb.block_id
         -- 블록마다 최신 리비전 하나만 먼저 고른다(색인으로 한 건, 지난 리비전의 payload는 비교하지 않는다)
         JOIN content_block_revisions r ON r.id = (SELECT x.id FROM content_block_revisions x WHERE x.block_id = cb.id ORDER BY x.revision_no DESC LIMIT 1)
        WHERE pd.project_id = $1 AND pd.status <> 'TAILORED_OUT' ${docFilter}
          ${jsonSafe ? `AND LOWER(CAST(r.payload AS TEXT)) LIKE $2 ESCAPE '\\'` : `AND CAST($2 AS TEXT) IS NOT NULL`}
        ${ORDER}, sbb.order_index`,
      params
    )
  ).rows as { documentId: string; documentTypeCode: string; deviceName: string | null; sectionId: string; chapterNo: string; sectionTitle: string; blockId: string; blockType: string; payload: unknown }[];
  for (const b of blocks) {
    if (full()) break;
    const payload = (typeof b.payload === "string" ? JSON.parse(b.payload) : b.payload) as Record<string, unknown>;
    const { payload: _p, blockType, ...where } = b;
    for (const [field, text] of blockFields(blockType, payload ?? {})) {
      const m = matchIn(text, term);
      if (m) hits.push({ kind: "document", ...where, field, ...m });
    }
  }

  if (!opts.documentId) {
    const text = (cols: string[]) => `LOWER(${cols.map((c) => `COALESCE(${c}, '')`).join(` || ' ' || `)}) LIKE $2 ESCAPE '\\'`;
    const data: { kind: "requirement" | "design" | "test"; sql: string; fields: [string, string][]; tab: (r: Record<string, unknown>) => string }[] = [
      {
        kind: "requirement",
        sql: `SELECT id, device_id AS "deviceId", title, description, source, design_overview AS "designOverview", design_decisions AS "designDecisions"
                FROM requirement_items WHERE project_id = $1 AND ${text(["id", "title", "description", "source", "design_overview", "design_decisions"])} ORDER BY id`,
        fields: [["id", "식별자"], ["title", "제목"], ["description", "본문"], ["source", "출처"], ["designOverview", "설계 개요"], ["designDecisions", "설계 결정사항"]],
        tab: (r) => (r.deviceId ? "software" : "system"),
      },
      {
        kind: "design",
        sql: `SELECT id, description FROM design_items WHERE project_id = $1 AND ${text(["id", "description"])} ORDER BY id`,
        fields: [["id", "식별자"], ["description", "설명"]],
        tab: () => "manage", // 설계 항목은 요구사항 화면의 관리 탭에서 본다
      },
      {
        kind: "test",
        sql: `SELECT id, description, purpose, result_summary AS "resultSummary", CAST(test_spec AS TEXT) AS "testSpec"
                FROM test_cases WHERE project_id = $1 AND ${text(["id", "description", "purpose", "result_summary", "CAST(test_spec AS TEXT)"])} ORDER BY id`,
        fields: [["id", "식별자"], ["description", "설명"], ["purpose", "목적"], ["resultSummary", "결과"], ["testSpec", "시험 명세"]],
        tab: () => "test",
      },
    ];
    for (const d of data) {
      if (full()) break;
      for (const row of (await pool.query(`${d.sql} LIMIT ${SEARCH_LIMIT + 1}`, [projectId, pattern])).rows as Record<string, unknown>[]) {
        for (const [key, label] of d.fields) {
          const m = matchIn(row[key] == null ? null : String(row[key]), term);
          if (m) hits.push({ kind: d.kind, id: String(row.id), tab: d.tab(row), field: label, ...m });
        }
      }
    }
  }

  return { hits: hits.slice(0, SEARCH_LIMIT), truncated: hits.length > SEARCH_LIMIT };
}
