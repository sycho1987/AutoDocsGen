import { Router } from "express";
import { asyncHandler, notFound } from "../http";
import { loadProjectProgress } from "../services/progress";

export const progressRouter = Router();

// 프로젝트 전체와 문서별 작성 진도(%) — 프로젝트 읽기 권한
progressRouter.get("/projects/:projectId/progress", asyncHandler(async (req, res) => {
  res.json(await loadProjectProgress(req.params.projectId));
}));

// 한 문서의 절별 진행 상태(편집기 목차에 표시)
progressRouter.get("/projects/:projectId/documents/:documentId/progress", asyncHandler(async (req, res) => {
  const progress = await loadProjectProgress(req.params.projectId, { documentId: req.params.documentId, withSections: true });
  const doc = progress.documents[0];
  if (!doc) throw notFound("문서를 찾을 수 없습니다.");
  res.json(doc);
}));
