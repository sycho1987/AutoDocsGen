import { Request, Response, Router } from "express";
import { z } from "zod";
import { asyncHandler, HttpError, notFound, parseBody } from "../http";
import { createHeavyLimiter } from "../loginRateLimit";
import { askDocuments, deriveRequirements, describeCode, describeTerms, draftCaption, draftDocumentReason, draftSectionReason, draftTest, extractRequirements } from "../services/authoringAi";
import { checkSection, draftSection, findConflicts, reviewImpact, reviewQuestions, summarizeChanges } from "../services/documentAi";
import { ChatFn, queueLlm } from "../services/llmClient";
import { activeLlm } from "../services/llmSettings";
import { MILESTONES } from "../services/milestoneReadiness";
import { requirementInProject } from "../services/ownership";
import { ASPECTS, loadReviewInput, reviewQuality, reviewTrace } from "../services/requirementAi";

// AI 도우미(모두 선택 기능): 제안만 돌려주고 아무것도 저장하지 않는다. 규칙은 services/requirementAi.ts·documentAi.ts·authoringAi.ts, 원칙은 docs/design/ai-assist.md.
// 도식 초안은 routes/blocks.ts(diagram-generate), 한글 표 머리글 맞추기는 routes/hwpImport.ts.
export const aiRouter = Router({ caseSensitive: true });

// 요구사항마다 한두 번씩 부르므로 내보내기 한도(heavyLimiter)와 따로 센다.
export const aiLimiter = createHeavyLimiter({ max: 120 });
// 문서 간 모순 찾기는 LLM을 여러 번 부른다.
const wideLimiter = createHeavyLimiter({ max: 10 });

/** 한 번에 하나씩 LLM을 부르고 결과에 모델 이름을 붙여 보낸다. 기다리던 사용자가 떠나면 부르지 않는다. */
export async function respond(res: Response, job: (chat: ChatFn) => Promise<object>) {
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

// ───────────── 작성 돕기(services/authoringAi.ts) ─────────────

aiRouter.post("/projects/:projectId/test-cases/:id/ai-draft", aiLimiter, asyncHandler(async (req, res) => {
  const form = parseBody(z.object({ description: z.string().max(300).default(""), purpose: z.string().max(20000).default("") }), req.body);
  await respond(res, (chat) => draftTest(req.params.projectId, req.params.id, form, chat));
}));

// 원문 읽기(routes/sourceText.ts)가 나눈 문장을 화면이 조금씩 보낸다. 긴 문서는 여러 번 부른다.
const SourceLines = z.object({ lines: z.array(z.string().trim().min(1).max(1500)).min(1).max(40) }).refine((b) => b.lines.join("").length <= 12000, "한 번에 보낼 수 있는 글보다 깁니다.");
aiRouter.post("/projects/:projectId/ai-extract-requirements", aiLimiter, asyncHandler(async (req, res) => {
  const { lines } = parseBody(SourceLines, req.body);
  await respond(res, (chat) => extractRequirements(req.params.projectId, lines, chat));
}));

aiRouter.post("/projects/:projectId/requirements/:id/ai-derive", aiLimiter, asyncHandler(async (req, res) => {
  const draft = parseBody(z.object(Texts), req.body);
  await respond(res, (chat) => deriveRequirements(req.params.projectId, req.params.id, draft, chat));
}));

const CodeItems = z.object({ items: z.array(z.object({ kind: z.enum(["변수", "함수"]), type: z.string().max(1000), name: z.string().min(1).max(500), comment: z.string().max(500), code: z.string().max(1500) })).min(1).max(10) });
aiRouter.post("/projects/:projectId/ai-describe-code", aiLimiter, asyncHandler(async (req, res) => {
  const { items } = parseBody(CodeItems, req.body);
  await respond(res, (chat) => describeCode(items, chat));
}));

aiRouter.post("/projects/:projectId/ai-ask", aiLimiter, asyncHandler(async (req, res) => {
  const { question, documentId } = parseBody(z.object({ question: z.string().trim().min(2).max(500), documentId: z.string().uuid().optional() }), req.body);
  await respond(res, (chat) => askDocuments(req.params.projectId, question, documentId, chat));
}));

const Caption = z.object({ columns: z.array(z.string().max(500)).max(50).optional(), rows: z.array(z.array(z.string().max(5000)).max(50)).max(15).optional(), source: z.string().max(50000).optional() });
aiRouter.post("/blocks/:blockId/ai-caption", aiLimiter, asyncHandler(async (req, res) => {
  const content = parseBody(Caption, req.body);
  await respond(res, (chat) => draftCaption(req.params.blockId, content, chat));
}));

const note = z.string().trim().max(500).default("");
aiRouter.post("/sections/:sectionId/ai-reason", aiLimiter, asyncHandler(async (req, res) => {
  const b = parseBody(z.object({ action: z.enum(["delete", "not-applicable"]), note }), req.body);
  await respond(res, (chat) => draftSectionReason(req.params.sectionId, b.action, b.note, chat));
}));
aiRouter.post("/projects/:projectId/ai-document-reason", aiLimiter, asyncHandler(async (req, res) => {
  const b = parseBody(z.object({ documentTypeCode: z.string().min(1).max(20), action: z.enum(["exclude", "merge"]), note }), req.body);
  await respond(res, (chat) => draftDocumentReason(req.params.projectId, b.documentTypeCode, b.action, b.note, chat));
}));

aiRouter.post("/projects/:projectId/ai-terms", aiLimiter, asyncHandler(async (req, res) => {
  const { terms } = parseBody(z.object({ terms: z.array(z.string().trim().min(1).max(100)).min(1).max(15) }), req.body);
  await respond(res, (chat) => describeTerms(req.params.projectId, terms, chat));
}));
