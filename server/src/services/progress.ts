import { pool } from "../db";
import { allStrings, PROJECT_PLACEHOLDER, SAMPLE_PLACEHOLDER } from "./documentChecks";

// 산출문서 작성 진도(%). 절 단위로 세고, 작성 중인 절은 절반으로 반영한다.
//  - 양식 예시 그대로인 블록: 미작성. 사람이 고쳐 저장한(저자가 있거나 첫 리비전 이후의 리비전이 있는) 블록: 작성됨 — 단, 예시 자리표시자(〔…〕·[모델번호] 등)가 남았거나
//    AI 도식 초안을 아직 확인하지 않았으면 작성 중. 구성·장비 계층에서 자동 생성한 블록은 작성됨.
//  - 분모에서 빼는 절: 구분용(내용 없이 하위 절만 묶는, 편집기의 "고정") 절, "해당없음"으로 표시한 절. 지운 절은 이미 문서에 없다.
//  - 문서: 작성 대상(테일러링에서 빠지지 않았고 다른 문서에 포함되지 않은)만 센다. 프로젝트: 작성 대상 문서 진도율의 평균.
//  - 승인 진도는 작성 진도와 따로 센다(승인·기준선 상태 문서 수 / 작성 대상 문서 수).

export type BlockState = "DONE" | "DRAFT" | "SAMPLE";
export type SectionState = "DONE" | "IN_PROGRESS" | "NOT_STARTED" | "EXCLUDED";
export const IN_PROGRESS_WEIGHT = 0.5;

/** 블록 하나의 상태. edited = 사람이 저장한 리비전이 있는지(양식 예시를 처음 넣을 때는 저자가 없다). */
export function blockState(payload: Record<string, unknown> | null, edited: boolean): BlockState {
  if (!payload) return "SAMPLE";
  if (payload.generator) return "DONE"; // 구성·원천 표에서 자동 생성
  if (!edited) return "SAMPLE";
  const strings = allStrings(payload);
  const leftover = strings.some((s) => PROJECT_PLACEHOLDER.test(s) || new RegExp(SAMPLE_PLACEHOLDER.source).test(s));
  const ai = payload.ai as { reviewed?: boolean } | undefined;
  return leftover || (ai && ai.reviewed !== true) ? "DRAFT" : "DONE";
}

/** 절의 상태. 블록이 없거나 모두 양식 예시면 미작성, 모두 작성됨이면 작성됨, 그 사이는 작성 중. */
export function sectionState(blocks: BlockState[]): Exclude<SectionState, "EXCLUDED"> {
  if (blocks.length === 0 || blocks.every((b) => b === "SAMPLE")) return "NOT_STARTED";
  return blocks.every((b) => b === "DONE") ? "DONE" : "IN_PROGRESS";
}

export interface ProgressCounts {
  done: number;
  inProgress: number;
  notStarted: number;
  excluded: number;
}

/** 진도율(0~100 정수). 셀 절이 하나도 없으면 0. */
export function percentOf(c: ProgressCounts): number {
  const total = c.done + c.inProgress + c.notStarted;
  return total === 0 ? 0 : Math.round(((c.done + IN_PROGRESS_WEIGHT * c.inProgress) / total) * 100);
}

export interface SectionProgress {
  sectionId: string;
  chapterNo: string;
  title: string;
  state: SectionState;
}

export interface DocumentProgress {
  documentId: string;
  documentTypeCode: string;
  deviceName: string | null;
  /** 문서 상태(PLANNED·DRAFTING·TAILORED_OUT) */
  status: string;
  /** 작성 대상인지(제외되었거나 다른 문서에 포함된 문서는 진도에 넣지 않는다) */
  applicable: boolean;
  percent: number | null;
  counts: ProgressCounts;
  sections?: SectionProgress[];
}

export interface ProjectProgress {
  percent: number;
  documents: DocumentProgress[];
  /** 작성 대상 문서 수와 그중 버전을 한 번 이상 확정한 문서 수 */
  documentCount: number;
  confirmedCount: number;
}

export async function loadProjectProgress(projectId: string, opts: { documentId?: string; withSections?: boolean } = {}): Promise<ProjectProgress> {
  const docs = (
    await pool.query(
      `SELECT pd.id, pd.document_type_code AS "documentTypeCode", pd.status, pd.merged_into_document_id AS "mergedInto", d.name AS "deviceName"
       FROM project_documents pd LEFT JOIN devices d ON d.id = pd.device_id
       WHERE pd.project_id = $1 ORDER BY pd.created_at, pd.document_type_code`,
      [projectId]
    )
  ).rows as { id: string; documentTypeCode: string; status: string; mergedInto: string | null; deviceName: string | null }[];

  const sections = (
    await pool.query(
      `SELECT ds.id, ds.project_document_id AS "documentId", ds.chapter_no AS "chapterNo", COALESCE(ds.title_override, ds.title) AS title,
              ds.parent_section_id AS "parentSectionId", ds.template_section_id AS "templateSectionId", (st.guidance IS NULL AND st.sample_content IS NULL) AS "templateEmpty"
       FROM document_sections ds
       JOIN project_documents pd ON pd.id = ds.project_document_id
       LEFT JOIN section_templates st ON st.id = ds.template_section_id
       WHERE pd.project_id = $1 ORDER BY chapter_sort_key(ds.chapter_no)`,
      [projectId]
    )
  ).rows as { id: string; documentId: string; chapterNo: string; title: string; parentSectionId: string | null; templateSectionId: string | null; templateEmpty: unknown }[];

  const blocks = (
    await pool.query(
      `SELECT sbb.section_id AS "sectionId",
              (SELECT payload FROM content_block_revisions r WHERE r.block_id = cb.id ORDER BY r.revision_no DESC LIMIT 1) AS payload,
              (EXISTS (SELECT 1 FROM content_block_revisions r WHERE r.block_id = cb.id AND r.author_id IS NOT NULL)
               OR (SELECT MAX(r.revision_no) FROM content_block_revisions r WHERE r.block_id = cb.id) > 1) AS edited
       FROM section_block_bindings sbb
       JOIN document_sections ds ON ds.id = sbb.section_id
       JOIN project_documents pd ON pd.id = ds.project_document_id
       JOIN content_blocks cb ON cb.id = sbb.block_id
       WHERE pd.project_id = $1`,
      [projectId]
    )
  ).rows as { sectionId: string; payload: Record<string, unknown> | string | null; edited: unknown }[];

  const na = (
    await pool.query(`SELECT project_document_id AS "documentId", chapter_no AS "chapterNo" FROM section_tailoring_records WHERE action = 'NOT_APPLICABLE' AND project_document_id IN (SELECT id FROM project_documents WHERE project_id = $1)`, [projectId])
  ).rows as { documentId: string; chapterNo: string }[];
  const naKeys = new Set(na.map((r) => `${r.documentId}|${r.chapterNo}`));

  const blocksBySection = new Map<string, BlockState[]>();
  for (const b of blocks) {
    const payload = typeof b.payload === "string" ? (JSON.parse(b.payload) as Record<string, unknown>) : b.payload;
    const list = blocksBySection.get(b.sectionId) ?? [];
    list.push(blockState(payload, Boolean(b.edited)));
    blocksBySection.set(b.sectionId, list);
  }
  const parentIds = new Set(sections.map((s) => s.parentSectionId).filter(Boolean));
  const sectionsByDoc = new Map<string, typeof sections>();
  for (const s of sections) sectionsByDoc.set(s.documentId, [...(sectionsByDoc.get(s.documentId) ?? []), s]);

  const documents: DocumentProgress[] = [];
  for (const d of docs) {
    if (opts.documentId && d.id !== opts.documentId) continue;
    const applicable = d.status !== "TAILORED_OUT" && !d.mergedInto;
    const counts: ProgressCounts = { done: 0, inProgress: 0, notStarted: 0, excluded: 0 };
    const detail: SectionProgress[] = [];
    for (const s of sectionsByDoc.get(d.id) ?? []) {
      // 구분용 절: 하위 절만 묶는 절(표준 목차의 빈 절, 또는 구성에서 만든 CSC/CSU 묶음 절처럼 템플릿이 없고 블록도 없는 절)
      const divider = parentIds.has(s.id) && (s.templateSectionId ? Boolean(s.templateEmpty) : (blocksBySection.get(s.id)?.length ?? 0) === 0);
      const state: SectionState = divider || naKeys.has(`${d.id}|${s.chapterNo}`) ? "EXCLUDED" : (({ DONE: "DONE", IN_PROGRESS: "IN_PROGRESS", NOT_STARTED: "NOT_STARTED" }) as const)[sectionState(blocksBySection.get(s.id) ?? [])];
      if (state === "DONE") counts.done++;
      else if (state === "IN_PROGRESS") counts.inProgress++;
      else if (state === "NOT_STARTED") counts.notStarted++;
      else counts.excluded++;
      if (opts.withSections) detail.push({ sectionId: s.id, chapterNo: s.chapterNo, title: s.title, state });
    }
    documents.push({
      documentId: d.id,
      documentTypeCode: d.documentTypeCode,
      deviceName: d.deviceName,
      status: d.status,
      applicable,
      percent: applicable ? percentOf(counts) : null,
      counts,
      ...(opts.withSections ? { sections: detail } : {}),
    });
  }
  const targets = documents.filter((d) => d.applicable);
  const percent = targets.length === 0 ? 0 : Math.round(targets.reduce((sum, d) => sum + (d.percent ?? 0), 0) / targets.length);
  const confirmed = new Set(
    (await pool.query(`SELECT DISTINCT dv.project_document_id AS id FROM document_versions dv JOIN project_documents pd ON pd.id = dv.project_document_id WHERE pd.project_id = $1`, [projectId])).rows.map((r) => String(r.id))
  );
  return { percent, documents, documentCount: targets.length, confirmedCount: targets.filter((d) => confirmed.has(d.documentId)).length };
}
