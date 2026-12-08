import { pool } from "../db";
import { notFound } from "../http";
import { cut } from "./aiCommon";

// AI 도우미가 읽는 문서의 글: 작성 중인 최신 블록과 절의 정보.

type Payload = Record<string, unknown>;
export interface Passage {
  documentId: string;
  code?: string;
  device?: string | null;
  type?: string;
  doc: string;
  sectionId: string;
  chapterNo: string;
  title: string;
  blockId: string;
  text: string;
  /** 자료에서 자동으로 만든 블록 */
  auto: boolean;
  /** 사람이 고친 블록(양식 예시 그대로가 아님) */
  edited: boolean;
}

const cell = (v: unknown) => (v == null ? "" : String(v));
/** 블록의 글(도식 코드는 빼고 캡션만) */
export function blockText(type: string, raw: unknown): string {
  const p = ((typeof raw === "string" ? JSON.parse(raw) : raw) ?? {}) as Payload;
  const caption = typeof p.caption === "string" ? p.caption : "";
  if (type === "TEXT") return typeof p.markdown === "string" ? p.markdown : "";
  if (type === "TABLE") {
    const cols = Array.isArray(p.columns) ? p.columns.map(cell).join(" | ") : "";
    const rows = Array.isArray(p.rows) ? (p.rows as unknown[]).map((r) => (Array.isArray(r) ? r.map(cell).join(" | ") : "")) : [];
    return [caption, cols, ...rows].filter(Boolean).join("\n");
  }
  return caption;
}

/** 블록(cb)의 가장 최근 저장본 id */
export const LATEST = `(SELECT x.id FROM content_block_revisions x WHERE x.block_id = cb.id ORDER BY x.revision_no DESC LIMIT 1)`;

/** 작성 중인 최신 글. where는 고정된 조건문만 넣는다(값은 $1). */
export async function passages(where: "pd.project_id = $1" | "ds.id = $1", id: string): Promise<Passage[]> {
  const rows = (
    await pool.query(
      `SELECT pd.id AS "documentId", pd.document_type_code AS code, d.name AS device, ds.id AS "sectionId", ds.chapter_no AS "chapterNo",
              COALESCE(ds.title_override, ds.title) AS title, cb.id AS "blockId", cb.block_type AS type, r.payload, r.revision_no AS rev, r.author_id AS author
         FROM section_block_bindings sbb
         JOIN document_sections ds ON ds.id = sbb.section_id
         JOIN project_documents pd ON pd.id = ds.project_document_id
         LEFT JOIN devices d ON d.id = pd.device_id
         JOIN content_blocks cb ON cb.id = sbb.block_id
         JOIN content_block_revisions r ON r.id = ${LATEST}
        WHERE ${where} AND pd.status <> 'TAILORED_OUT'
        ORDER BY pd.document_type_code, d.name NULLS FIRST, chapter_sort_key(ds.chapter_no), sbb.order_index`,
      [id]
    )
  ).rows as { documentId: string; code: string; device: string | null; sectionId: string; chapterNo: string; title: string; blockId: string; type: string; payload: unknown; rev: number; author: string | null }[];
  return rows.map((r) => {
    const p = (typeof r.payload === "string" ? JSON.parse(r.payload) : r.payload) as Payload | null;
    return {
      documentId: r.documentId, code: r.code, device: r.device, type: r.type, doc: r.device ? `${r.code}(${r.device})` : r.code, sectionId: r.sectionId, chapterNo: r.chapterNo, title: r.title, blockId: r.blockId,
      text: blockText(r.type, p), auto: Boolean(p?.generator), edited: r.author !== null || Number(r.rev) > 1,
    };
  });
}

export async function sectionInfo(sectionId: string) {
  const s = (
    await pool.query(
      `SELECT ds.chapter_no AS "chapterNo", COALESCE(ds.title_override, ds.title) AS title, st.guidance, pd.project_id AS "projectId", pd.device_id AS "deviceId",
              pd.document_type_code AS code, t.name_kr AS "docName"
         FROM document_sections ds
         JOIN project_documents pd ON pd.id = ds.project_document_id
         JOIN document_type_templates t ON t.code = pd.document_type_code
         LEFT JOIN section_templates st ON st.id = ds.template_section_id
        WHERE ds.id = $1`,
      [sectionId]
    )
  ).rows[0] as { chapterNo: string; title: string; guidance: string | null; projectId: string; deviceId: string | null; code: string; docName: string } | undefined;
  if (!s) throw notFound("절을 찾을 수 없습니다.");
  return s;
}
export const heading = (s: { code: string; docName: string; chapterNo: string; title: string; guidance: string | null }) =>
  `[문서] ${s.code} ${s.docName}\n[절] ${s.chapterNo} ${s.title}\n[작성 안내]\n${cut(s.guidance ?? "(없음)", 3000)}`;
