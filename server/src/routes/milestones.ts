import { Router } from "express";
import { pool } from "../db";
import { asyncHandler, attachment, notFound, unprocessable } from "../http";
import { heavyLimiter } from "../loginRateLimit";
import { loadMilestoneReadiness, MILESTONES } from "../services/milestoneReadiness";
import { loadProjectControl } from "../services/programType";
import { renderReviewDeck } from "../services/reviewSlides";
import { SLIDE_THEMES, SlideTheme } from "../services/slides";

// 마일스톤(검토회의)별 준비도 점검(services/milestoneReadiness.ts)과 회의 발표자료 초안(services/reviewSlides.ts). 프로젝트 읽기 권한.
export const milestonesRouter = Router({ caseSensitive: true });

milestonesRouter.get("/projects/:projectId/milestone-readiness", asyncHandler(async (req, res) => {
  const control = await loadProjectControl(pool, req.params.projectId);
  res.json({ milestones: await loadMilestoneReadiness(pool, req.params.projectId), catalog: MILESTONES, controlLevel: control.controlLevel, skipped: control.skippedMilestones });
}));

// 검토회의 발표자료 초안(.pptx). theme=midnight|light, documents=true면 검토 대상 문서의 내용 요약 슬라이드를 붙인다.
milestonesRouter.get("/projects/:projectId/milestones/:code/slides", heavyLimiter, asyncHandler(async (req, res) => {
  const code = MILESTONES.find((m) => m.code === req.params.code)?.code;
  if (!code) throw notFound("검토회의를 찾을 수 없습니다.");
  const requested = String(req.query.theme ?? "midnight");
  const theme = SLIDE_THEMES.find((t) => t.id === requested)?.id as SlideTheme | undefined;
  if (!theme) throw unprocessable(`theme은 ${SLIDE_THEMES.map((t) => t.id).join(", ")} 중 하나여야 합니다.`);
  const result = await renderReviewDeck(req.params.projectId, code, { theme, includeDocuments: req.query.documents === "true" });
  if (!result) throw notFound();
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.presentationml.presentation");
  res.setHeader("Content-Disposition", attachment(result.filename));
  res.setHeader("X-Slide-Count", String(result.slideCount));
  res.send(result.pptx);
}));
