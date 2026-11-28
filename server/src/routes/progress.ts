import { Router } from "express";
import { pool } from "../db";
import { asyncHandler, notFound } from "../http";
import { runDocumentChecks } from "../services/documentChecks";
import { loadProjectProgress } from "../services/progress";
import { cachedForProject } from "../services/checksCache";

export const progressRouter = Router({ caseSensitive: true });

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

// 프로젝트 홈 개요용: 작성 대상 문서마다 작성 규칙 점검의 오류·경고 건수(현재 편집 중인 내용 기준). 점검 자체가 실패한 문서는 건너뛴다.
// 결과는 프로젝트가 바뀔 때까지 캐시한다(services/checksCache.ts).
progressRouter.get("/projects/:projectId/checks-summary", asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  res.json(
    await cachedForProject(projectId, async () => {
      const docs = (
        await pool.query(`SELECT id FROM project_documents WHERE project_id = $1 AND status <> 'TAILORED_OUT' ORDER BY created_at, id`, [projectId])
      ).rows as { id: string }[];
      const out: { documentId: string; errors: number; warnings: number }[] = [];
      for (const d of docs) {
        try {
          const r = await runDocumentChecks({ documentId: d.id });
          out.push({ documentId: d.id, errors: r.summary.errors, warnings: r.summary.warnings });
        } catch {
          // 한 문서의 점검 실패가 개요 전체를 막지 않게 한다.
        }
      }
      return out;
    })
  );
}));
