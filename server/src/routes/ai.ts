import { Request, Response, Router } from "express";
import { z } from "zod";
import { asyncHandler, HttpError, notFound, parseBody } from "../http";
import { createHeavyLimiter } from "../loginRateLimit";
import { checkSection, draftSection, findConflicts, reviewImpact, reviewQuestions, summarizeChanges } from "../services/documentAi";
import { ChatFn, queueLlm } from "../services/llmClient";
import { activeLlm } from "../services/llmSettings";
import { MILESTONES } from "../services/milestoneReadiness";
import { requirementInProject } from "../services/ownership";
import { ASPECTS, loadReviewInput, reviewQuality, reviewTrace } from "../services/requirementAi";

// AI 도우미(모두 선택 기능): 제안만 돌려주고 아무것도 저장하지 않는다. 규칙은 services/requirementAi.ts·documentAi.ts, 원칙은 docs/design/ai-assist.md.
// 도식 초안은 routes/blocks.ts(diagram-generate).
export const aiRouter = Router({ caseSensitive: true });

// 요구사항마다 한두 번씩 부르므로 내보내기 한도(heavyLimiter)와 따로 센다.
const aiLimiter = createHeavyLimiter({ max: 120 });
// 문서 간 모순 찾기는 LLM을 여러 번 부른다.
const wideLimiter = createHeavyLimiter({ max: 10 });

/** 한 번에 하나씩 LLM을 부르고 결과에 모델 이름을 붙여 보낸다. 기다리던 사용자가 떠나면 부르지 않는다. */
async function respond(res: Response, job: (chat: ChatFn) => Promise<object>) {
  const llm = await activeLlm();
  try {
    const result = await queueLlm(() => job(llm.chat), () => res.destroyed);
    if (result !== null && !res.destroyed) res.json({ model: llm.model, ...result });
  } catch (err) {
    if (err instanceof HttpError) throw err;
    console.warn("[ai] LLM 호출 실패:", err instanceof Error ? err.message : err);
    res.status(503).json({ title: "Service Unavailable", status: 503, detail: "LLM에 연결하지 못했습니다. AI 없이 계속 작성할 수 있습니다(관리자: 관리 > LLM 설정에서 연결 시험)." });
  }
}

const Texts = { title: z.string().max(300), description: z.string().max(20000) };

aiRouter.post("/projects/:projectId/requirements/:id/ai-review", aiLimiter, asyncHandler(async (req, res) => {
  const { aspect, title, description } = parseBody(z.object({ aspect: z.enum(ASPECTS), title: Texts.title.optional(), description: Texts.description.optional() }), req.body);
  const input = await loadReviewInput(req.params.projectId, req.params.id, { title, description });
  await respond(res, async (chat) => ({ aspect, ...(aspect === "quality" ? await reviewQuality(input, chat) : await reviewTrace(input, chat)) }));
}));

aiRouter.post("/projects/:projectId/requirements/:id/ai-impact", aiLimiter, asyncHandler(async (req, res) => {
  const draft = parseBody(z.object(Texts), req.body);
  await respond(res, (chat) => reviewImpact(req.params.projectId, req.params.id, draft, chat));
}));

// 제안을 적용했는지 넘겼는지만 감사 기록에 남긴다(auditTrail). 제안의 내용은 남기지 않는다. 도움이 되는지 나중에 비율로 보기 위한 것이다.
const Decision = z.object({ kind: z.enum(["issue", "duplicate", "subcategory", "methods", "parent", "unit", "test", "impact"]), decision: z.enum(["applied", "dismissed"]) });
aiRouter.post("/projects/:projectId/requirements/:id/ai-decisions", asyncHandler(async (req: Request, res) => {
  parseBody(Decision, req.body);
  if (!(await requirementInProject(req.params.id as string, req.params.projectId as string))) throw notFound("요구사항을 찾을 수 없습니다.");
  res.status(204).send();
}));

aiRouter.post("/sections/:sectionId/ai-draft", aiLimiter, asyncHandler(async (req, res) => {
  const { instruction } = parseBody(z.object({ instruction: z.string().trim().max(2000).default("") }), req.body);
  await respond(res, (chat) => draftSection(req.params.sectionId, instruction, chat));
}));

aiRouter.post("/sections/:sectionId/ai-check", aiLimiter, asyncHandler(async (req, res) => {
  await respond(res, (chat) => checkSection(req.params.sectionId, chat));
}));

aiRouter.post("/documents/:documentId/ai-change-summary", aiLimiter, asyncHandler(async (req, res) => {
  await respond(res, (chat) => summarizeChanges(req.params.documentId, chat));
}));

aiRouter.post("/projects/:projectId/milestones/:code/ai-questions", aiLimiter, asyncHandler(async (req, res) => {
  const code = MILESTONES.find((m) => m.code === req.params.code)?.code;
  if (!code) throw notFound("검토회의를 찾을 수 없습니다.");
  await respond(res, (chat) => reviewQuestions(req.params.projectId, code, chat));
}));

aiRouter.post("/projects/:projectId/ai-consistency", wideLimiter, asyncHandler(async (req, res) => {
  await respond(res, (chat) => findConflicts(req.params.projectId, chat, () => res.destroyed));
}));
