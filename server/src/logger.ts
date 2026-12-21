import { AsyncLocalStorage } from "async_hooks";
import crypto from "crypto";
import type { NextFunction, Request, Response } from "express";

// 서버 로그는 한 줄에 JSON 하나다: { time, level, reqId?, msg, ...fields }. 운영에서 모아 찾기 쉽게(외부 패키지 없이).
// 비밀번호·토큰·키는 필드 이름으로 가려 남기지 않는다(test/logger.test.ts).
// 명령줄 도구(migrate·backup·seed)는 사람이 읽으므로 setLogFormat("text")로 글만 찍는다.

type Level = "debug" | "info" | "warn" | "error";
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
type Fields = Record<string, unknown>;

let format: "json" | "text" = process.env.LOG_FORMAT === "text" ? "text" : "json";
const minLevel = (): number => ORDER[(process.env.LOG_LEVEL as Level) in ORDER ? (process.env.LOG_LEVEL as Level) : "info"];

export function setLogFormat(f: "json" | "text"): void {
  format = f;
}

const context = new AsyncLocalStorage<{ reqId: string }>();
/** 지금 처리 중인 요청의 id(요청 밖이면 undefined) */
export const currentRequestId = (): string | undefined => context.getStore()?.reqId;

// 이름에 이런 말이 들어간 필드는 값을 남기지 않는다.
const SECRET_KEY = /pass(word)?|token|secret|api[-_]?key|authorization|cookie|credential|jwt/i;
const REDACTED = "[redacted]";

/** 오류는 이름·메시지·코드·스택으로 바꾸고, 비밀 이름의 필드는 가린다. */
export function sanitize(value: unknown, depth = 0): unknown {
  if (value instanceof Error) {
    const out: Fields = { name: value.name, message: value.message };
    const code = (value as { code?: unknown }).code;
    if (typeof code === "string" || typeof code === "number") out.code = code;
    if (value.stack) out.stack = value.stack;
    return out;
  }
  if (value === null || typeof value !== "object") return value;
  if (depth >= 4) return "[…]";
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => sanitize(v, depth + 1));
  const out: Fields = {};
  for (const [k, v] of Object.entries(value)) out[k] = SECRET_KEY.test(k) ? REDACTED : sanitize(v, depth + 1);
  return out;
}

function write(level: Level, msg: string, fields?: Fields): void {
  if (ORDER[level] < minLevel()) return;
  const stream = level === "error" || level === "warn" ? process.stderr : process.stdout;
  const clean = fields ? (sanitize(fields) as Fields) : undefined;
  // 스택은 error 수준에만 남긴다(경고는 메시지면 충분하고 로그가 길어진다).
  const err = clean?.err as Fields | undefined;
  if (level !== "error" && err && typeof err === "object") delete err.stack;
  if (format === "text") {
    stream.write(`${msg}${typeof err?.message === "string" ? `: ${err.message}` : ""}\n`);
    return;
  }
  const line: Fields = { time: new Date().toISOString(), level };
  const reqId = currentRequestId();
  if (reqId) line.reqId = reqId;
  line.msg = msg;
  if (clean) Object.assign(line, clean);
  let text: string;
  try {
    text = JSON.stringify(line);
  } catch {
    text = JSON.stringify({ time: line.time, level, reqId, msg, note: "필드를 JSON으로 바꾸지 못함" });
  }
  stream.write(`${text}\n`);
}

/** 오류 값을 err 필드로 넣을 때 쓴다: log.warn("…", errField(e)) */
export const errField = (err: unknown): Fields => ({ err: err instanceof Error ? err : { message: String(err) } });

export const log = {
  debug: (msg: string, fields?: Fields) => write("debug", msg, fields),
  info: (msg: string, fields?: Fields) => write("info", msg, fields),
  warn: (msg: string, fields?: Fields) => write("warn", msg, fields),
  error: (msg: string, fields?: Fields) => write("error", msg, fields),
};

// 요청마다 id를 붙인다: 응답 머리글 X-Request-Id와 그 요청에서 찍는 모든 로그의 reqId가 같다(사용자가 알려 주면 로그를 찾는다).
// 들어온 X-Request-Id는 믿지 않고 서버가 새로 만든다(로그 위조·주입 방지).
export function requestId(_req: Request, res: Response, next: NextFunction): void {
  const reqId = crypto.randomUUID();
  res.setHeader("X-Request-Id", reqId);
  context.run({ reqId }, next);
}
