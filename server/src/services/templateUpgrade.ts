import { QueryableClient } from "../db";
import { autoPopulateStructureSection, autoPopulateTraceabilitySections } from "./documentAutoPopulate";
import { getSubstitutionTokens, insertSectionFromTemplate, seedDocumentSections, SectionTemplateRow } from "./documentSeeding";
import { MANUAL_2022, MANUAL_2024 } from "./manualVersions";

// 표준 목차(절 템플릿)를 원본에 맞게 고친 문서의 뒤처리. `npm run seed`가 템플릿을 넣은 뒤 부른다(여러 번 불러도 결과가 같다).
//  - 장절번호의 뜻이 바뀐 문서(RESTRUCTURED): 사람이 손대지 않은 문서는 새 목차로 다시 만든다.
//    손댄 문서는 내용을 그대로 두고, 새 목차와 맞지 않는 절만 "직접 추가한 절"로 바꾼다(엉뚱한 안내문·규칙이 붙지 않고 지우거나 고칠 수 있다).
//  - 절이 하나 더해진 문서(ADDED): 기존 문서에도 그 절을 넣는다(번호가 비어 있고 상위 절이 있을 때).

export const RESTRUCTURED: readonly (readonly [version: string, code: string])[] = [
  [MANUAL_2024, "STrP"], [MANUAL_2024, "SIR"], // 1.2 문서개요, 2장이 본문(소프트웨어 지원자원·설치 개요)
  [MANUAL_2022, "STrP"], [MANUAL_2022, "SIR"], // 3장부터 본문
  [MANUAL_2022, "SCS"], // 4.2는 구매 소프트웨어별 설치 절차뿐
];
const ADDED: readonly (readonly [version: string, code: string, chapterNo: string])[] = [[MANUAL_2022, "SDD", "4.1.4"]];

/** 이 문서의 절을 장절번호로 템플릿에 이을 때 제목도 같아야 하는가(고치기 전 목차로 만든 이전 파일을 가져올 때 쓴다) */
export const titleMustMatch = (version: string, code: string) => RESTRUCTURED.some(([v, c]) => v === version && c === code);

interface DocRow {
  id: string;
  projectId: string;
  deviceId: string | null;
}

/** 사람이 손댄 흔적(확정본, 직접 추가하거나 이름을 바꾼 절, 테일러링, 사람이 저장한 블록, 직접 연결한 공유 블록)이 있는가 */
async function isTouched(db: QueryableClient, docId: string): Promise<boolean> {
  const structural = await db.query(
    `SELECT 1 AS x WHERE EXISTS (SELECT 1 FROM document_versions WHERE project_document_id = $1)
        OR EXISTS (SELECT 1 FROM section_tailoring_records WHERE project_document_id = $1)
        OR EXISTS (SELECT 1 FROM document_sections WHERE project_document_id = $1 AND (title_override IS NOT NULL OR (template_section_id IS NULL AND generated_kind IS NULL)))
        OR EXISTS (SELECT 1 FROM document_sections ds JOIN section_block_bindings b ON b.section_id = ds.id JOIN content_blocks cb ON cb.id = b.block_id
                   WHERE ds.project_document_id = $1 AND cb.scope = 'SHARED' AND cb.block_type <> 'IMAGE')`,
    [docId]
  );
  if (structural.rows.length > 0) return true;
  const revs = (
    await db.query(
      `SELECT r.block_id AS b, r.revision_no AS n, r.author_id AS a, r.payload FROM document_sections ds JOIN section_block_bindings sbb ON sbb.section_id = ds.id
         JOIN content_blocks cb ON cb.id = sbb.block_id AND cb.scope = 'LOCAL' JOIN content_block_revisions r ON r.block_id = cb.id
        WHERE ds.project_document_id = $1`,
      [docId]
    )
  ).rows as { b: string; n: number; a: string | null; payload: { generator?: unknown } | null }[];
  // 자동 생성 표는 원천 자료를 따라 리비전이 늘어난다(사람이 고친 것이 아니다).
  const auto = new Set(revs.filter((r) => r.payload?.generator).map((r) => r.b));
  return revs.some((r) => r.a != null || (Number(r.n) > 1 && !auto.has(r.b)));
}

export interface TemplateUpgradeResult {
  rebuilt: number;
  detachedDocs: number;
  addedSections: number;
}

/** chapters: 규정·문서마다 지금 서식 데이터에 있는 장절번호 */
export async function upgradeChangedTemplates(db: QueryableClient, chapters: (version: string, code: string) => string[]): Promise<TemplateUpgradeResult> {
  const result: TemplateUpgradeResult = { rebuilt: 0, detachedDocs: 0, addedSections: 0 };
  for (const [version, code] of RESTRUCTURED) {
    const current = new Set(chapters(version, code));
    const templates = (await db.query(`SELECT id, chapter_no AS "chapterNo" FROM section_templates WHERE manual_version = $1 AND document_type_code = $2`, [version, code])).rows as { id: string; chapterNo: string }[];
    const gone = templates.filter((t) => !current.has(t.chapterNo));
    const goneIds = new Set(gone.map((t) => t.id));
    const linked = (
      await db.query(
        `SELECT ds.id, ds.project_document_id AS "docId", st.id AS "templateId", (ds.title = st.title) AS same
           FROM document_sections ds JOIN section_templates st ON st.id = ds.template_section_id WHERE st.manual_version = $1 AND st.document_type_code = $2`,
        [version, code]
      )
    ).rows as { id: string; docId: string; templateId: string; same: unknown }[];
    const stale = linked.filter((l) => goneIds.has(l.templateId) || !l.same);
    const rebuild: DocRow[] = [];
    for (const docId of new Set(stale.map((l) => l.docId))) {
      if (await isTouched(db, docId)) {
        for (const l of stale.filter((x) => x.docId === docId)) await db.query(`UPDATE document_sections SET template_section_id = NULL WHERE id = $1`, [l.id]);
        result.detachedDocs += 1;
      } else {
        rebuild.push((await db.query(`SELECT id, project_id AS "projectId", device_id AS "deviceId" FROM project_documents WHERE id = $1`, [docId])).rows[0] as DocRow);
        await db.query(`DELETE FROM document_sections WHERE project_document_id = $1`, [docId]);
      }
    }
    for (const t of gone) await db.query(`DELETE FROM section_templates WHERE id = $1`, [t.id]);
    for (const doc of rebuild) {
      await seedDocumentSections(db, doc.id, code, await getSubstitutionTokens(db, doc.projectId));
      await autoPopulateStructureSection(db, doc.id, code, doc.deviceId, doc.projectId);
      await autoPopulateTraceabilitySections(db, doc.id, code, doc.deviceId, doc.projectId);
      result.rebuilt += 1;
    }
  }
  for (const [version, code, chapterNo] of ADDED) {
    const t = (
      await db.query(`SELECT id, parent_section_id, order_index, chapter_no, title, sample_content FROM section_templates WHERE manual_version = $1 AND document_type_code = $2 AND chapter_no = $3`, [version, code, chapterNo])
    ).rows[0] as SectionTemplateRow | undefined;
    if (!t) continue;
    const targets = (
      await db.query(
        `SELECT pd.id, pd.project_id AS "projectId", parent.id AS "parentId" FROM project_documents pd JOIN projects p ON p.id = pd.project_id
           JOIN document_sections parent ON parent.project_document_id = pd.id AND parent.template_section_id = $1
          WHERE p.manual_version = $2 AND pd.document_type_code = $3
            AND NOT EXISTS (SELECT 1 FROM document_sections x WHERE x.project_document_id = pd.id AND (x.chapter_no = $4 OR x.template_section_id = $5))
            AND NOT EXISTS (SELECT 1 FROM section_tailoring_records r WHERE r.project_document_id = pd.id AND r.chapter_no = $4)`,
        [t.parent_section_id, version, code, chapterNo, t.id]
      )
    ).rows as { id: string; projectId: string; parentId: string }[];
    for (const d of targets) {
      await insertSectionFromTemplate(db, d.id, t, d.parentId, await getSubstitutionTokens(db, d.projectId));
      result.addedSections += 1;
    }
  }
  return result;
}
