import { Router } from "express";
import { z } from "zod";
import { chapterNoSchema, NOTE } from "../schemas";
import { pool } from "../db";
import { runGenerators } from "../services/generators";
import { syncConceptImage } from "../services/conceptImage";
import { restoreSectionSamples } from "../services/documentSeeding";
import { sectionInDocument } from "../services/ownership";
import { assertSectionEditable } from "../services/sectionGuards";
import { assertSectionRenamable, placeMovedSection, placeNewSection } from "../services/sectionStructure";
import { clearNotApplicable, markNotApplicable, removeSection, restoreSection } from "../services/sectionTailoring";
import { asyncHandler, conflictOnUnique, notFound, parseBody, unprocessable, updateSet, withTransaction } from "../http";


// 문서의 절: 추가·수정·삭제(규칙에 따라)·해당없음·복원·양식 예시 복원.
export const documentSectionsRouter = Router({ caseSensitive: true });
// 절 행의 응답 컬럼(표시 제목은 사용자가 바꾼 제목이 있으면 그것, 없으면 표준 제목).
const SECTION_COLUMNS = `id, project_document_id AS "projectDocumentId", template_section_id AS "templateSectionId",
  parent_section_id AS "parentSectionId", title_override AS "titleOverride",
  order_index AS "orderIndex", chapter_no AS "chapterNo", COALESCE(title_override, title) AS title`;

/** 경로의 문서(이 프로젝트의 것이 아니면 404) */
async function docOf(projectId: string, documentId: string): Promise<{ id: string; projectId: string; documentTypeCode: string; deviceId: string | null }> {
  const doc = (
    await pool.query(`SELECT id, project_id AS "projectId", document_type_code AS "documentTypeCode", device_id AS "deviceId" FROM project_documents WHERE id = $1 AND project_id = $2`, [documentId, projectId])
  ).rows[0];
  if (!doc) throw notFound();
  return doc;
}

// 절 제목은 목차·머리말에 들어가므로 다른 이름 칸처럼 길이를 제한한다.
const sectionTitle = z.string().trim().min(1).max(300);

const SectionCreate = z.object({
  chapterNo: chapterNoSchema,
  title: sectionTitle,
  parentSectionId: z.string().uuid().optional(),
});

documentSectionsRouter.post("/projects/:projectId/documents/:documentId/sections", asyncHandler(async (req, res) => {
  const body = parseBody(SectionCreate, req.body);
  const { documentId, projectId } = req.params;
  const { chapterNo, title, parentSectionId } = body;
  if (parentSectionId) {
    if (!(await sectionInDocument(parentSectionId, documentId))) throw unprocessable("상위 절이 이 문서의 것이 아닙니다.");
  }
  // 있는 장 아래의 절이나 새 부록만(services/sectionStructure.ts). 상위 절은 장절번호에서 찾는다.
  const parentId = await placeNewSection(pool, await docOf(projectId, documentId), chapterNo, parentSectionId);
  const maxOrder = await pool.query(
    `SELECT COALESCE(MAX(order_index), -1) + 1 AS next FROM document_sections WHERE project_document_id = $1`,
    [documentId]
  );
  const { rows } = await pool.query(
    `INSERT INTO document_sections (project_document_id, template_section_id, parent_section_id, chapter_no, title, order_index)
     VALUES ($1, NULL, $2, $3, $4, $5)
     RETURNING ${SECTION_COLUMNS}`,
    [documentId, parentId, chapterNo, title, maxOrder.rows[0].next]
  ).catch(conflictOnUnique("이미 같은 장번호의 절이 있습니다."));
  res.status(201).json({ ...rows[0], guidance: null, blocks: [] });
}));

const SectionUpdate = z.object({
  chapterNo: chapterNoSchema.optional(),
  title: sectionTitle.optional(),
});

documentSectionsRouter.patch("/projects/:projectId/documents/:documentId/sections/:sectionId", asyncHandler(async (req, res) => {
  const body = parseBody(SectionUpdate, req.body);
  const { projectId, sectionId, documentId } = req.params;
  const { chapterNo, title } = body;
  if (!chapterNo && !title) {
    throw unprocessable("chapterNo 또는 title 중 하나는 필요합니다.");
  }
  if (!(await sectionInDocument(sectionId, documentId))) throw notFound();
  await assertSectionEditable(sectionId);
  await assertSectionRenamable(pool, sectionId, chapterNo); // 표준 목차의 번호·제목은 고정, 직접 추가한 절만 바꾼다
  // 번호를 바꾸면 추가할 때와 같은 규칙(있는 장 아래·새 부록만)으로 자리를 다시 정한다.
  const parentId = chapterNo ? await placeMovedSection(pool, await docOf(projectId, documentId), sectionId, chapterNo) : undefined;
  // 직접 추가한 절의 제목은 title_override에 저장한다.
  const u = updateSet({ chapter_no: chapterNo, title_override: title, parent_section_id: parentId });
  const { rows } = await pool.query(
    `UPDATE document_sections SET ${u.sql} WHERE id = ${u.next()} AND project_document_id = ${u.next()}
     RETURNING ${SECTION_COLUMNS}`,
    [...u.values, sectionId, documentId]
  ).catch(conflictOnUnique("이미 같은 장번호의 절이 있습니다."));
  if (!rows[0]) throw notFound();
  res.json(rows[0]);
}));

const ReasonRequest = z.object({ reason: NOTE.optional() });

// 표준 목차의 절은 규칙에 따라 삭제한다(필수=불가, 조건부=사유 필수, 생략 가능=자유). 사유는 ?reason= 으로 받는다.
documentSectionsRouter.delete("/projects/:projectId/documents/:documentId/sections/:sectionId", asyncHandler(async (req, res) => {
  const { sectionId, documentId } = req.params;
  await removeSection({
    documentId,
    sectionId,
    reason: parseBody(ReasonRequest, req.query).reason,
    actorId: req.user?.id,
  });
  res.status(204).send();
}));

documentSectionsRouter.post("/projects/:projectId/documents/:documentId/sections/:sectionId/not-applicable", asyncHandler(async (req, res) => {
  const { reason } = parseBody(ReasonRequest, req.body ?? {});
  await markNotApplicable({ documentId: req.params.documentId, sectionId: req.params.sectionId, reason, actorId: req.user?.id });
  res.status(204).send();
}));

documentSectionsRouter.delete("/projects/:projectId/documents/:documentId/sections/:sectionId/not-applicable", asyncHandler(async (req, res) => {
  await clearNotApplicable({ documentId: req.params.documentId, sectionId: req.params.sectionId });
  res.status(204).send();
}));

const RestoreSectionRequest = z.object({ chapterNo: chapterNoSchema });

documentSectionsRouter.post("/projects/:projectId/documents/:documentId/sections/restore", asyncHandler(async (req, res) => {
  const { chapterNo } = parseBody(RestoreSectionRequest, req.body);
  res.status(201).json(await restoreSection({ projectId: req.params.projectId, documentId: req.params.documentId, chapterNo }));
}));


// 실수로 지운 양식 예시(문장·표·도식)를 템플릿에서 다시 가져온다. 이미 있는 블록은 그대로 두고 빠진 것만 추가한다.
// 추가한 뒤 구성·표·개념도에서 자동으로 채우는 절이면 그 내용으로 바로 대체된다.
documentSectionsRouter.post("/projects/:projectId/documents/:documentId/sections/:sectionId/restore-samples", asyncHandler(async (req, res) => {
  const { projectId, documentId, sectionId } = req.params;
  const doc = await docOf(projectId, documentId);
  const added = await withTransaction(async (client) => {
    const n = await restoreSectionSamples(client, projectId, documentId, sectionId);
    if (n === null) throw unprocessable("이 절에는 양식 예시가 없습니다(직접 추가한 절이거나 예시가 없는 절).");
    if (n > 0) {
      await runGenerators(client, { id: documentId, projectId, documentTypeCode: doc.documentTypeCode, deviceId: doc.deviceId });
      await syncConceptImage(client, projectId); // SDP 1.2(2022-6호는 모든 문서의 1.2)
    }
    return n;
  });
  res.json({ added });
}));
