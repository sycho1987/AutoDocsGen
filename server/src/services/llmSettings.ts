import crypto from "crypto";
import { z } from "zod";
import { deriveKey } from "../auth";
import { pool } from "../db";
import { conflict, unprocessable } from "../http";
import { ChatFn, isLocalHost, llmConfig, llmTimeoutMs, ollamaChat, openAiChat } from "./llmClient";

// LLM 연결 설정(관리자가 화면에서 정한다, 서버 전체에 하나). 없으면 환경 변수의 로컬 Ollama를 쓴다.
//  - API 키는 암호화해 저장하고 어떤 응답에도 싣지 않는다(저장 여부만 알린다).
//  - 저장된 키는 저장할 때의 서버(출처)로만 보낸다. 주소의 서버가 바뀌면 키를 다시 입력해야 한다.
//  - 이 컴퓨터가 아닌 주소는 내용이 그 서버로 전송됨을 관리자가 확인해야 쓴다(allowRemote).

// ───────────── 키 암호화(AES-256-GCM, "iv.tag.암호문" base64) ─────────────
const encrypt = (plain: string): string => {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", deriveKey("llm-api-key"), iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), data].map((b) => b.toString("base64")).join(".");
};

/** 읽을 수 없으면(JWT_SECRET이 바뀜) null */
const decrypt = (stored: string): string | null => {
  try {
    const [iv, tag, data] = stored.split(".").map((s) => Buffer.from(s, "base64"));
    const d = crypto.createDecipheriv("aes-256-gcm", deriveKey("llm-api-key"), iv, { authTagLength: 16 });
    d.setAuthTag(tag);
    return Buffer.concat([d.update(data), d.final()]).toString("utf8");
  } catch {
    return null;
  }
};

/** 입력한 주소를 /v1까지의 주소로 맞춘다. */
const baseUrlSchema = z.string().trim().min(1, "주소를 입력하세요.").max(500).transform((value, ctx) => {
  const fail = (message: string) => {
    ctx.addIssue({ code: "custom", message });
    return z.NEVER;
  };
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return fail("주소 형식이 올바르지 않습니다(예: http://127.0.0.1:11434/v1).");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return fail("주소는 http:// 또는 https://로 시작해야 합니다.");
  if (u.username || u.password || u.search || u.hash) return fail("주소에 계정·물음표(?)·샵(#)을 넣을 수 없습니다. 키는 API 키 칸에 입력하세요.");
  return (u.origin + u.pathname).replace(/\/+$/, "").replace(/\/chat\/completions$/, "");
});

export const LlmConnectionInput = z.object({
  baseUrl: baseUrlSchema,
  /** 생략하면 저장된 키를 그대로 쓰고, 빈 문자열이면 키 없이 부른다(저장된 키를 지운다). */
  apiKey: z.string().trim().max(1000).regex(/^[\x21-\x7e]*$/, "API 키에 쓸 수 없는 문자가 있습니다.").optional(),
  allowRemote: z.boolean().default(false),
});
export const modelSchema = z.string().trim().min(1, "모델을 입력하세요.").max(200);

interface Row {
  baseUrl: string | null;
  model: string | null;
  apiKeyEnc: string | null;
  allowRemote: boolean;
  aiEnabled: boolean;
  updatedAt: string;
}
type Stored = Row & { baseUrl: string; model: string };

async function loadRow(): Promise<Row | null> {
  const { rows } = await pool.query(
    `SELECT base_url AS "baseUrl", model, api_key_enc AS "apiKeyEnc", allow_remote AS "allowRemote", ai_enabled AS "aiEnabled", updated_at AS "updatedAt" FROM llm_settings WHERE id = 1`
  );
  return rows[0] ? { ...rows[0], allowRemote: Boolean(rows[0].allowRemote), aiEnabled: Boolean(rows[0].aiEnabled) } : null;
}

/** 저장한 연결(주소가 없으면 null — 기본 Ollama를 쓴다) */
const connectionOf = (row: Row | null): Stored | null => (row?.baseUrl && row.model ? (row as Stored) : null);
const loadStored = async () => connectionOf(await loadRow());

function storedKey(s: Stored): string | null {
  if (!s.apiKeyEnc) return null;
  const key = decrypt(s.apiKeyEnc);
  if (key === null) throw unprocessable("저장된 LLM API 키를 읽을 수 없습니다(서버 비밀키가 바뀌었을 수 있습니다). 관리자가 LLM 설정에서 키를 다시 입력해야 합니다.");
  return key;
}

const isRemote = (url: string) => !isLocalHost(new URL(url).hostname);

/** 화면에 입력한 값(저장 전 포함)으로 부를 주소와 키를 정한다. */
export async function resolveConnection(input: z.infer<typeof LlmConnectionInput>): Promise<{ baseUrl: string; apiKey: string | null }> {
  if (isRemote(input.baseUrl) && !input.allowRemote) {
    throw unprocessable("이 컴퓨터가 아닌 주소입니다. AI 기능에 쓰는 내용(도식 설명, 구성 이름, 요구사항·시험 문장)이 그 서버로 전송됨을 확인(체크)해야 합니다.");
  }
  if (input.apiKey !== undefined) return { baseUrl: input.baseUrl, apiKey: input.apiKey || null };
  const stored = await loadStored();
  if (!stored?.apiKeyEnc) return { baseUrl: input.baseUrl, apiKey: null };
  if (new URL(stored.baseUrl).origin !== new URL(input.baseUrl).origin) {
    throw unprocessable("서버 주소가 바뀌어 저장된 API 키를 쓰지 않습니다. 새 서버의 API 키를 입력하거나, 키가 필요 없으면 '저장된 키 지우기'를 선택하세요.");
  }
  return { baseUrl: input.baseUrl, apiKey: storedKey(stored) };
}

export async function saveLlmSettings(input: z.infer<typeof LlmConnectionInput>, model: string): Promise<void> {
  const { baseUrl, apiKey } = await resolveConnection(input);
  await pool.query(
    `INSERT INTO llm_settings (id, base_url, model, api_key_enc, allow_remote, updated_at) VALUES (1, $1, $2, $3, $4, $5)
     ON CONFLICT (id) DO UPDATE SET base_url = excluded.base_url, model = excluded.model, api_key_enc = excluded.api_key_enc, allow_remote = excluded.allow_remote, updated_at = excluded.updated_at`,
    [baseUrl, model, apiKey ? encrypt(apiKey) : null, input.allowRemote, new Date().toISOString()]
  );
}

export async function clearLlmSettings(): Promise<void> {
  await pool.query(`UPDATE llm_settings SET base_url = NULL, model = NULL, api_key_enc = NULL, allow_remote = $1, updated_at = $2 WHERE id = 1`, [false, new Date().toISOString()]);
}

/** AI 기능을 켜고 끈다. 모두 선택 기능이라 꺼도 나머지는 그대로 쓴다(연결 설정은 남는다). */
export async function setAiEnabled(enabled: boolean): Promise<void> {
  await pool.query(
    `INSERT INTO llm_settings (id, allow_remote, ai_enabled, updated_at) VALUES (1, $1, $2, $3)
     ON CONFLICT (id) DO UPDATE SET ai_enabled = excluded.ai_enabled, updated_at = excluded.updated_at`,
    [false, enabled, new Date().toISOString()]
  );
}

/** 관리 화면용. 키는 저장 여부만 알린다. */
export async function llmSettingsView() {
  const row = await loadRow();
  const s = connectionOf(row);
  let fallback: { baseUrl: string; model: string } | null = null;
  try {
    const cfg = llmConfig();
    fallback = { baseUrl: cfg.url, model: cfg.model };
  } catch {
    // 환경 변수의 주소가 허용되지 않은 값 — 기본값 없이 보여 준다
  }
  return {
    aiEnabled: row?.aiEnabled ?? true,
    configured: s !== null,
    baseUrl: s?.baseUrl ?? "",
    model: s?.model ?? "",
    hasApiKey: Boolean(s?.apiKeyEnc),
    allowRemote: s?.allowRemote ?? false,
    updatedAt: s?.updatedAt ?? null,
    /** 설정하지 않았을 때 쓰는 로컬 Ollama */
    fallback,
  };
}

/** 지금 쓰는 LLM. remoteHost는 내용이 전송되는 다른 컴퓨터(이 컴퓨터면 null). */
export async function activeLlm(signal?: AbortSignal): Promise<{ chat: ChatFn; model: string; remoteHost: string | null }> {
  const row = await loadRow();
  if (row && !row.aiEnabled) throw conflict("관리자가 AI 기능을 꺼 두었습니다.");
  const s = connectionOf(row);
  if (s) {
    const chat = openAiChat({ baseUrl: s.baseUrl, model: s.model, apiKey: storedKey(s), timeoutMs: llmTimeoutMs(), signal });
    return { chat, model: s.model, remoteHost: isRemote(s.baseUrl) ? new URL(s.baseUrl).host : null };
  }
  try {
    const cfg = llmConfig();
    return { chat: ollamaChat({ ...cfg, signal }), model: cfg.model, remoteHost: isRemote(cfg.url) ? new URL(cfg.url).host : null };
  } catch (err) {
    throw unprocessable(err instanceof Error ? err.message : "LLM 설정이 올바르지 않습니다.");
  }
}

/** 화면 안내용: AI 기능을 쓸 수 있는지, 내용이 어디로 전송되는지. 키는 읽지 않는다. */
export async function llmStatus(): Promise<{ enabled: boolean; model: string | null; remoteHost: string | null }> {
  const row = await loadRow();
  const off = { enabled: false, model: null, remoteHost: null };
  if (row && !row.aiEnabled) return off;
  const s = connectionOf(row);
  if (s) return { enabled: true, model: s.model, remoteHost: isRemote(s.baseUrl) ? new URL(s.baseUrl).host : null };
  try {
    const cfg = llmConfig();
    return { enabled: true, model: cfg.model, remoteHost: isRemote(cfg.url) ? new URL(cfg.url).host : null };
  } catch {
    return off;
  }
}
