import { Router } from "express";
import { z } from "zod";
import { pool } from "../db";
import { renderDocumentVersionHtml } from "../render";
import { changeControlFor } from "../services/changeRequests";
import { createDocumentVersion, DOCUMENT_VERSION_COLUMNS } from "../services/documentVersions";
import { runDocumentChecks, runVersionChecks } from "../services/documentChecks";
import { asyncHandler, notFound, parseBody } from "../http";


// 문서 버전 확정·조회·미리보기·작성 규칙 점검.
export const documentVersionsRouter = Router({ caseSensitive: true });
// 작성자/검토자/승인자는 버전 확정과 별개로, 문서 편집기의 별도 팝업(서명자 관리)에서 관리한다
// (server/src/routes/review.ts의 document_version_signers CRUD).
const DocumentVersionCreate = z.object({
  changeSummary: z.string().min(1),
  relatedBasis: z.string().optional(),
  // 이 버전의 근거가 된 변경요청 번호(엄격 프로젝트의 기준선 문서는 필수, services/changeRequests.ts)
  changeRequestNos: z.array(z.string().min(1).max(64)).max(20).optional(),
});

documentVersionsRouter.get("/documents/:documentId/versions", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${DOCUMENT_VERSION_COLUMNS} FROM document_versions
     WHERE project_document_id = $1 ORDER BY created_at DESC`,
    [req.params.documentId]
  );
  res.json(rows);
}));

documentVersionsRouter.post("/documents/:documentId/versions", asyncHandler(async (req, res) => {
  const body = parseBody(DocumentVersionCreate, req.body);
  const { documentId } = req.params;
  const { changeSummary, relatedBasis, changeRequestNos } = body;
  const result = await createDocumentVersion({
    documentId,
    changeSummary,
    relatedBasis,
    changeRequestNos,
    userId: req.user?.id ?? null,
  });
  res.status(201).json(result);
}));

// 새 버전의 형상통제 상태: 기준선에 든 문서인지, 변경요청이 필요한지, 근거로 고를 수 있는 변경요청(편집기의 버전 확정 화면).
documentVersionsRouter.get("/documents/:documentId/change-control", asyncHandler(async (req, res) => {
  res.json(await changeControlFor(pool, req.params.documentId));
}));

documentVersionsRouter.get("/document-versions/:versionId", asyncHandler(async (req, res) => {
  const versionResult = await pool.query(
    `SELECT ${DOCUMENT_VERSION_COLUMNS} FROM document_versions WHERE id = $1`,
    [req.params.versionId]
  );
  const version = versionResult.rows[0];
  if (!version) throw notFound();

  const snapshotResult = await pool.query(
    `SELECT dvs.section_id AS "sectionId", dvs.block_id AS "blockId", dvs.order_index AS "orderIndex",
            ds.chapter_no AS "chapterNo", COALESCE(ds.title_override, ds.title) AS "sectionTitle",
            cbr.payload
     FROM document_version_snapshots dvs
     JOIN document_sections ds ON ds.id = dvs.section_id
     JOIN content_block_revisions cbr ON cbr.id = dvs.block_revision_id
     WHERE dvs.document_version_id = $1
     ORDER BY chapter_sort_key(ds.chapter_no), dvs.order_index`,
    [req.params.versionId]
  );
  res.json({ ...version, snapshot: snapshotResult.rows });
}));

// HTML 미리보기: 확정 버전, 또는 문서의 작성 중인 현재 내용(확정·검토·승인 없이 볼 수 있다).
documentVersionsRouter.get("/document-versions/:versionId/preview", asyncHandler(async (req, res) => {
  const html = await renderDocumentVersionHtml(req.params.versionId);
  if (!html) throw notFound();
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(html);
}));

documentVersionsRouter.get("/documents/:documentId/preview", asyncHandler(async (req, res) => {
  const html = await renderDocumentVersionHtml({ documentId: req.params.documentId });
  if (!html) throw notFound();
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(html);
}));

// 작성 규칙 점검. 문서 전체(현재 편집 중인 내용) 또는 확정 버전 기준으로 ERROR/WARNING/INFO 목록을 돌려준다.
documentVersionsRouter.get("/projects/:projectId/documents/:documentId/checks", asyncHandler(async (req, res) => {
  res.json(await runDocumentChecks({ documentId: req.params.documentId }));
}));

documentVersionsRouter.get("/document-versions/:versionId/checks", asyncHandler(async (req, res) => {
  res.json(await runVersionChecks(req.params.versionId));
}));
