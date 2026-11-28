import { Router } from "express";
import { z } from "zod";
import { pool } from "../db";
import { asyncHandler, HttpError, notFound, parseBody } from "../http";
import { createExclusive } from "../services/concurrency";
import { searchProject } from "../services/search";

// 프로젝트 찾기(읽기 권한). 구현은 services/search.ts.
export const searchRouter = Router({ caseSensitive: true });

// 찾기는 프로젝트의 최신 블록을 모두 훑으므로 사용자마다 한 번에 하나만 돌린다(같은 사용자가 겹쳐 보내면 429).
const exclusive = createExclusive(() => new HttpError(429, undefined, "앞의 찾기가 끝난 뒤에 다시 찾으세요."));

const SearchQuery = z.object({
  q: z.string().trim().min(2, "두 글자 이상 입력하세요.").max(100),
  documentId: z.string().uuid().optional(),
});

searchRouter.get("/projects/:projectId/search", asyncHandler(async (req, res) => {
  const { q, documentId } = parseBody(SearchQuery, req.query);
  const { projectId } = req.params;
  // 문서로 좁힐 때 그 문서가 이 프로젝트의 것인지 확인한다(다른 프로젝트 문서를 엿보지 못하게).
  if (documentId && !(await pool.query(`SELECT 1 FROM project_documents WHERE id = $1 AND project_id = $2`, [documentId, projectId])).rows[0]) throw notFound();
  res.json({ q, ...(await exclusive(req.user!.id, () => searchProject(projectId, q, { documentId }))) });
}));
