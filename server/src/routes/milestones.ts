import { Router } from "express";
import { pool } from "../db";
import { asyncHandler } from "../http";
import { loadMilestoneReadiness, MILESTONES } from "../services/milestoneReadiness";

// 마일스톤(검토회의)별 준비도 점검. 규칙과 근거는 services/milestoneReadiness.ts. 프로젝트 읽기 권한.
export const milestonesRouter = Router({ caseSensitive: true });

milestonesRouter.get("/projects/:projectId/milestone-readiness", asyncHandler(async (req, res) => {
  res.json({ milestones: await loadMilestoneReadiness(pool, req.params.projectId), catalog: MILESTONES });
}));
