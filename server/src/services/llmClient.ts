// LLM 호출. 두 가지 방식을 지원한다.
//  - OpenAI 호환(/chat/completions, /models): 관리 화면에서 정한 서버(연구소 내부 LLM, vLLM, Ollama의 /v1, Claude 등)
//  - Ollama 고유 API(/api/chat): 설정하지 않았을 때의 기본값(환경 변수 OLLAMA_URL)
// 어느 쪽이든 다른 주소로 넘기는 응답(리다이렉트)은 따라가지 않는다(내용·API 키가 다른 서버로 가지 않게).

import { HttpError } from "../http";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** format은 답의 JSON 스키마 */
export type ChatFn = (messages: ChatMessage[], format: unknown) => Promise<string>;

export const isLocalHost = (hostname: string) => ["127.0.0.1", "localhost", "[::1]", "::1"].includes(hostname);

// LLM은 한 번에 하나만 돌린다(동시에 여러 요청이 오면 줄을 세운다) — 큰 모델 여러 개가 메모리를 다투지 않게.
// 한 사람이 줄을 독차지하지 않게 사람마다, 그리고 전체의 수를 제한한다.
const MAX_PER_USER = 3;
const MAX_QUEUE = 30;
let queue: Promise<unknown> = Promise.resolve();
let total = 0;
const waiting = new Map<string, number>();

/** 차례가 왔을 때 cancelled()가 참이면(기다리던 사용자가 떠남) 부르지 않고 null */
export async function queueLlm<T>(userId: string, job: () => Promise<T>, cancelled: () => boolean): Promise<T | null> {
  const mine = waiting.get(userId) ?? 0;
  if (mine >= MAX_PER_USER) throw new HttpError(429, "앞서 부탁한 AI 작업이 아직 끝나지 않았습니다. 끝난 뒤에 다시 눌러 주세요.");
  if (total >= MAX_QUEUE) throw new HttpError(429, "AI 작업을 기다리는 사람이 많습니다. 잠시 뒤에 다시 눌러 주세요.");
  waiting.set(userId, mine + 1);
  total++;
  const run = queue.then(() => (cancelled() ? null : job()));
  queue = run.catch(() => undefined);
  try {
    return await run;
  } finally {
    total--;
    const left = waiting.get(userId)! - 1;
    if (left) waiting.set(userId, left);
    else waiting.delete(userId);
  }
}

/** 제한 시간이 지나거나 사용자가 떠나면 끊는다 */
const signalOf = (cfg: { timeoutMs: number; signal?: AbortSignal }) => AbortSignal.any([AbortSignal.timeout(cfg.timeoutMs), ...(cfg.signal ? [cfg.signal] : [])]);
/** 읽을 수 없는 답의 원문이 오류 글(로그·응답)에 섞이지 않게 한다 */
const parseReply = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("LLM 서버의 응답을 읽을 수 없습니다(JSON이 아님).");
  }
};

// ───────────── Ollama(기본값) ─────────────
export interface OllamaConfig {
  url: string;
  model: string;
  timeoutMs: number;
  /** 사용자가 떠나면 끊는다 */
  signal?: AbortSignal;
}

export const llmTimeoutMs = (env: NodeJS.ProcessEnv = process.env) => Number(env.DIAGRAM_LLM_TIMEOUT_MS ?? 180_000);

export function llmConfig(env: NodeJS.ProcessEnv = process.env): OllamaConfig {
  const url = (env.OLLAMA_URL ?? "http://127.0.0.1:11434").replace(/\/+$/, "");
  if (!isLocalHost(new URL(url).hostname) && env.OLLAMA_ALLOW_REMOTE !== "1") {
    throw new Error("OLLAMA_URL은 이 컴퓨터(127.0.0.1)여야 합니다. 다른 컴퓨터를 쓰려면 OLLAMA_ALLOW_REMOTE=1을 설정하세요(문서 내용이 그 컴퓨터로 전송됩니다).");
  }
  return { url, model: env.DIAGRAM_LLM_MODEL ?? "gemma4:26b-mlx", timeoutMs: llmTimeoutMs(env) };
}

/** Ollama /api/chat(구조화 출력). */
export function ollamaChat(cfg: OllamaConfig): ChatFn {
  return async (messages, format) => {
    const res = await fetch(`${cfg.url}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: cfg.model, messages, stream: false, think: false, format, options: { temperature: 0.2, num_predict: 3000 } }),
      redirect: "error",
      signal: signalOf(cfg),
    });
    if (!res.ok) throw new LlmHttpError(res.status);
    const json = parseReply(await res.text()) as { message?: { content?: string } };
    return json.message?.content ?? "";
  };
}

// ───────────── OpenAI 호환 ─────────────
export interface OpenAiConfig {
  /** /v1까지의 주소 */
  baseUrl: string;
  model: string;
  apiKey: string | null;
  timeoutMs: number;
  /** 사용자가 떠나면 끊는다 */
  signal?: AbortSignal;
}

/** LLM 서버의 오류 응답. message에는 상태 번호만 넣고, 서버가 보낸 설명(upstream)은 관리자의 연결 시험에서만 보여 준다. */
export class LlmHttpError extends Error {
  constructor(
    readonly httpStatus: number,
    readonly upstream = ""
  ) {
    super(`LLM 서버 응답 오류(${httpStatus})`);
  }
}

/** 형식을 강제하면 공백만 끝없이 만드는 모델이 있다. 이만큼 이어지면 끊는다. */
const BLANK_RUN = 200;
class BlankRunError extends Error {}

/** 흘려 보내는 답(SSE)을 모은다. 공백만 이어지면 연결을 끊고 BlankRunError. */
async function readStream(body: ReadableStream<Uint8Array>): Promise<string> {
  const decoder = new TextDecoder();
  let content = "";
  let rest = "";
  const take = (line: string) => {
    const data = /^data:\s*(.*)$/.exec(line.trim())?.[1];
    if (!data || data === "[DONE]") return;
    const chunk = parseReply(data) as { error?: unknown; choices?: { delta?: { content?: unknown } }[] };
    if (chunk.error) throw new Error("LLM 서버가 답을 보내다가 오류를 알렸습니다.");
    const piece = chunk.choices?.[0]?.delta?.content;
    if (typeof piece === "string") content += piece;
    if (content.length >= BLANK_RUN && !content.slice(-BLANK_RUN).trim()) throw new BlankRunError("LLM이 공백만 이어서 만들었습니다.");
  };
  // 반복을 벗어나면(오류 포함) 연결이 끊겨 서버도 만들기를 멈춘다.
  for await (const bytes of body) {
    const lines = (rest + decoder.decode(bytes, { stream: true })).split("\n");
    rest = lines.pop()!;
    lines.forEach(take);
  }
  take(rest + decoder.decode());
  return content;
}

async function callOpenAi(cfg: Omit<OpenAiConfig, "model">, path: string, body?: unknown): Promise<unknown> {
  const res = await fetch(`${cfg.baseUrl}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "error",
    signal: signalOf(cfg),
  });
  if (res.ok && res.body && res.headers.get("content-type")?.includes("text/event-stream")) return { choices: [{ message: { content: await readStream(res.body) } }] };
  const text = await res.text();
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  if (!res.ok) {
    const error = (json as { error?: { message?: unknown } | string } | undefined)?.error;
    const detail = typeof error === "string" ? error : typeof error?.message === "string" ? error.message : "";
    throw new LlmHttpError(res.status, (cfg.apiKey ? detail.split(cfg.apiKey).join("***") : detail).slice(0, 300));
  }
  if (json === undefined) throw new Error("LLM 서버의 응답이 JSON이 아닙니다. 주소가 /v1까지인지 확인하세요.");
  return json;
}

/** 엄격한 구조화 출력(strict)은 모든 객체에 additionalProperties: false를 요구한다. */
function strictSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(strictSchema);
  if (schema === null || typeof schema !== "object") return schema;
  const out: Record<string, unknown> = Object.fromEntries(Object.entries(schema).map(([k, v]) => [k, strictSchema(v)]));
  return out.type === "object" ? { ...out, additionalProperties: false } : out;
}

/**
 * OpenAI 호환 /chat/completions. 서버마다 받는 값이 달라 공통인 것만 보낸다:
 * temperature·max_tokens는 거절하는 모델이 있어 보내지 않는다(길이는 제한 시간으로 막는다).
 * 답은 흘려받는다(stream). 흘려 보내지 않고 한 번에 답하는 서버도 된다.
 * JSON 스키마 출력을 지원하지 않는 서버(400·422)이거나 스키마 때문에 공백만 만들면 스키마 없이 한 번 더 부른다 — 답은 어느 경우든 호출한 쪽이 검증한다.
 */
export function openAiChat(cfg: OpenAiConfig, onPlain?: () => void): ChatFn {
  return async (messages, format) => {
    const base = { model: cfg.model, messages, stream: true };
    let json: unknown;
    try {
      json = await callOpenAi(cfg, "/chat/completions", { ...base, response_format: { type: "json_schema", json_schema: { name: "reply", strict: true, schema: strictSchema(format) } } });
    } catch (err) {
      if (!(err instanceof BlankRunError) && !(err instanceof LlmHttpError && (err.httpStatus === 400 || err.httpStatus === 422))) throw err;
      json = await callOpenAi(cfg, "/chat/completions", base);
      onPlain?.();
    }
    const content = (json as { choices?: { message?: { content?: unknown } }[] }).choices?.[0]?.message?.content;
    return typeof content === "string" ? content : "";
  };
}

/** 서버가 알려 주는 모델 이름(/models). */
export async function listOpenAiModels(cfg: Omit<OpenAiConfig, "model">): Promise<string[]> {
  const json = (await callOpenAi(cfg, "/models")) as { data?: { id?: unknown }[] };
  if (!Array.isArray(json?.data)) return [];
  return [...new Set(json.data.map((m) => m?.id).filter((id): id is string => typeof id === "string" && id !== ""))].sort().slice(0, 500);
}

/** 답에서 JSON을 읽는다. 생각 과정(<think>)과 코드펜스로 감싼 답도 받는다. */
export function parseJsonReply(raw: string): unknown {
  const text = raw.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  return JSON.parse(/^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text)?.[1] ?? text);
}
