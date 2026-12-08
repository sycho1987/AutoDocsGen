import { Router } from "express";
import { z } from "zod";
import { requireAdmin } from "../auth";
import { asyncHandler, parseBody } from "../http";
import { heavyLimiter } from "../loginRateLimit";
import { auditReq } from "../services/audit";
import { AI_FEATURES, loadAiFeatures, setAiFeature } from "../services/aiFeatures";
import { LlmHttpError, listOpenAiModels, llmTimeoutMs, openAiChat, parseJsonReply } from "../services/llmClient";
import { clearLlmSettings, LlmConnectionInput, llmSettingsView, llmStatus, modelSchema, resolveConnection, saveLlmSettings, setAiEnabled } from "../services/llmSettings";

// LLM 연결 설정(관리자 전용): OpenAI 호환 주소·API 키·모델. 규칙은 services/llmSettings.ts.
export const llmSettingsRouter = Router({ caseSensitive: true });
llmSettingsRouter.use(requireAdmin);

const LlmSettingsInput = LlmConnectionInput.extend({ model: modelSchema });

llmSettingsRouter.get("/", asyncHandler(async (_req, res) => {
  res.json(await llmSettingsView());
}));

llmSettingsRouter.put("/", asyncHandler(async (req, res) => {
  const d = parseBody(LlmSettingsInput, req.body);
  await saveLlmSettings(d, d.model);
  // 키 값은 남기지 않고 바꿨는지만 남긴다.
  await auditReq(req, "LLM_SETTINGS_UPDATED", {
    targetType: "llm-settings",
    detail: { baseUrl: d.baseUrl, model: d.model, allowRemote: d.allowRemote, apiKey: d.apiKey === undefined ? "그대로" : d.apiKey ? "변경" : "없음" },
  });
  res.json(await llmSettingsView());
}));

llmSettingsRouter.delete("/", asyncHandler(async (req, res) => {
  await clearLlmSettings();
  await auditReq(req, "LLM_SETTINGS_CLEARED", { targetType: "llm-settings" });
  res.json(await llmSettingsView());
}));

llmSettingsRouter.put("/enabled", asyncHandler(async (req, res) => {
  const { enabled } = parseBody(z.object({ enabled: z.boolean() }), req.body);
  await setAiEnabled(enabled);
  await auditReq(req, "AI_FEATURES_TOGGLED", { targetType: "llm-settings", detail: { enabled } });
  res.json(await llmSettingsView());
}));

/** LLM 서버 쪽 실패는 우리 서버의 오류가 아니므로 200과 ok: false로 이유를 알린다(관리자에게만 보인다). */
function failure(err: unknown): { ok: false; message: string } {
  if (err instanceof LlmHttpError) {
    const hint = err.httpStatus === 401 || err.httpStatus === 403 ? " API 키를 확인하세요." : err.httpStatus === 404 ? " 주소(/v1까지)와 모델 이름을 확인하세요." : "";
    return { ok: false, message: `${err.message}.${hint}${err.upstream ? ` 서버의 설명: ${err.upstream}` : ""}` };
  }
  if (err instanceof Error && err.name === "TimeoutError") return { ok: false, message: "제한 시간 안에 응답이 없습니다." };
  if (err instanceof TypeError) return { ok: false, message: "LLM 서버에 연결하지 못했습니다. 주소와 서버 실행 여부를 확인하세요." };
  return { ok: false, message: err instanceof Error ? err.message : "알 수 없는 오류입니다." };
}

// 저장하기 전에 입력한 값으로 확인한다.
llmSettingsRouter.post("/models", heavyLimiter, asyncHandler(async (req, res) => {
  const conn = await resolveConnection(parseBody(LlmConnectionInput, req.body));
  try {
    res.json({ ok: true, models: await listOpenAiModels({ ...conn, timeoutMs: 15_000 }) });
  } catch (err) {
    res.json(failure(err));
  }
}));

// 짧은 시험 문장만 보낸다(프로젝트 내용은 보내지 않는다).
llmSettingsRouter.post("/test", heavyLimiter, asyncHandler(async (req, res) => {
  const d = parseBody(LlmSettingsInput, req.body);
  const conn = await resolveConnection(d);
  const t0 = Date.now();
  let structured = true;
  try {
    const chat = openAiChat({ ...conn, model: d.model, timeoutMs: llmTimeoutMs() }, () => (structured = false));
    const raw = await chat(
      [
        { role: "system", content: '연결 시험이다. JSON {"answer": "확인"}만 출력한다. 설명은 쓰지 않는다.' },
        { role: "user", content: "연결을 확인한다." },
      ],
      { type: "object", properties: { answer: { type: "string" } }, required: ["answer"] }
    );
    let json = false;
    try {
      json = typeof (parseJsonReply(raw) as { answer?: unknown } | null)?.answer === "string";
    } catch {
      // json: false로 알린다
    }
    if (!json) {
      res.json({ ok: false, message: "연결은 되지만 모델이 요청한 JSON 형식으로 답하지 않았습니다. 다른 모델을 골라 보세요." });
      return;
    }
    res.json({ ok: true, durationMs: Date.now() - t0, structured });
  } catch (err) {
    res.json(failure(err));
  }
}));

// 편집기 안내용(로그인한 모든 사용자): 어느 모델을 쓰고, 내용이 다른 컴퓨터로 전송되는지.
export const llmStatusRouter = Router({ caseSensitive: true });
llmStatusRouter.get("/", asyncHandler(async (req, res) => {
  res.json({ ...(await llmStatus()), features: await loadAiFeatures(req.user!.id) });
}));

// 본인의 AI 기능을 하나씩 켜고 끈다(계정에 저장, 다른 사람에게는 영향이 없다).
llmStatusRouter.put("/features", asyncHandler(async (req, res) => {
  const { feature, enabled } = parseBody(z.object({ feature: z.enum(AI_FEATURES), enabled: z.boolean() }), req.body);
  res.json({ features: await setAiFeature(req.user!.id, feature, enabled) });
}));
