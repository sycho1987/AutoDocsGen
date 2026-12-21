import { Response } from "express";
import { conflict, HttpError } from "../http";
import { createHeavyLimiter } from "../loginRateLimit";
import { ChatFn, queueLlm } from "../services/llmClient";
import { activeLlm } from "../services/llmSettings";
import { log, errField } from "../logger";

// AI 도우미 라우트(ai.ts, hwpImport.ts)가 함께 쓰는 요청 한도와 응답.

// 요구사항마다 한두 번씩 부르므로 내보내기 한도(heavyLimiter)와 따로 센다.
export const aiLimiter = createHeavyLimiter({ max: 120 });

/**
 * 줄을 서서 한 번에 하나씩 LLM을 쓴다. 사용자가 떠나면 기다리던 것은 부르지 않고 하던 것은 끊는다(null).
 * 기다리는 동안 관리자가 AI를 끄거나 서버를 바꿀 수 있으므로 설정은 차례가 왔을 때, 그리고 부를 때마다 다시 읽는다.
 * 화면이 안내한 서버(X-LLM-Host, 이 컴퓨터면 local)와 다른 곳으로는 보내지 않는다.
 */
export async function withLlm<T>(res: Response, job: (chat: ChatFn, model: string) => Promise<T>): Promise<T | null> {
  const req = res.req;
  const check = (llm: { remoteHost: string | null }, expected: string | undefined) => {
    if (expected !== undefined && (llm.remoteHost ?? "local") !== expected) throw conflict("관리자가 LLM 서버를 바꾸었습니다. 내용이 어디로 전송되는지 화면의 안내를 다시 확인하고 눌러 주세요.");
  };
  const told = req.get("X-LLM-Host");
  check(await activeLlm(), told); // 쓸 수 없으면 줄을 서지 않는다
  const gone = new AbortController();
  res.once("close", () => gone.abort());
  try {
    return await queueLlm(
      req.user!.id,
      async () => {
        const first = await activeLlm(gone.signal);
        check(first, told);
        const chat: ChatFn = async (messages, format) => {
          const now = await activeLlm(gone.signal);
          check(now, first.remoteHost ?? "local");
          return now.chat(messages, format);
        };
        return job(chat, first.model);
      },
      () => res.destroyed
    );
  } catch (err) {
    if (gone.signal.aborted) return null;
    throw err;
  }
}

/** 결과에 모델 이름을 붙여 보낸다. */
export async function respond(res: Response, job: (chat: ChatFn) => Promise<object>) {
  try {
    const result = await withLlm(res, async (chat, model) => ({ model, ...(await job(chat)) }));
    if (result !== null && !res.destroyed) res.json(result);
  } catch (err) {
    if (err instanceof HttpError) throw err;
    log.warn("[ai] LLM 호출 실패", errField(err));
    res.status(503).json({ title: "Service Unavailable", status: 503, detail: "LLM에 연결하지 못했습니다. AI 없이 계속 작성할 수 있습니다(관리자: 관리 > LLM 설정에서 연결 시험)." });
  }
}
