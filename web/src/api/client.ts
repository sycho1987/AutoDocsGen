// 같은 출처 상대 경로를 기본으로 쓴다(서버가 웹을 함께 서빙하거나, Vite 개발 서버 프록시가 넘겨 준다 — vite.config.ts).
// API가 다른 출처에 있을 때만 VITE_API_ORIGIN(예: http://192.168.0.10:3001)을 지정한다.
const API_ORIGIN = import.meta.env.VITE_API_ORIGIN ?? "";
const BASE_URL = `${API_ORIGIN}/api/v1`;

export class ApiError extends Error {
  status: number;
  detail?: string;
  constructor(status: number, message: string, detail?: string) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

/** 화면에 보일 오류 글: 서버가 준 안내가 있으면 그것을, 아니면 fallback을 쓴다. */
export const errorText = (err: unknown, fallback = "요청에 실패했습니다."): string => (err instanceof ApiError ? err.detail ?? err.message : fallback);

function getToken(): string | null {
  return localStorage.getItem("autodocsgen_token");
}

export function setToken(token: string | null) {
  if (token) localStorage.setItem("autodocsgen_token", token);
  else localStorage.removeItem("autodocsgen_token");
}

function authHeaders(): Record<string, string> {
  const token = getToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** 토큰 만료/무효 시 세션이 남아있는 것처럼 보이며 화면이 "불러오는 중"에 멈추는 대신, 즉시 로그인 화면으로 되돌린다. */
function handleUnauthorized(res: Response) {
  if (res.status === 401 && window.location.pathname !== "/login") {
    setToken(null);
    window.location.assign("/login");
  }
}

/** JSON 응답을 읽고, 실패면 로그인 만료를 처리한 뒤 ApiError를 던진다. */
async function readJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) {
    handleUnauthorized(res);
    throw new ApiError(res.status, data?.title ?? `요청 실패 (${res.status})`, data?.detail);
  }
  return data as T;
}

async function request<T>(method: string, path: string, body?: unknown, isForm = false, signal?: AbortSignal, extraHeaders?: Record<string, string>): Promise<T> {
  const headers = { ...authHeaders(), ...extraHeaders };
  if (body !== undefined && !isForm) headers["Content-Type"] = "application/json";
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: isForm ? (body as FormData) : body !== undefined ? JSON.stringify(body) : undefined,
    signal,
  });
  if (res.status === 204) return undefined as T;
  return readJson<T>(res);
}

/** 목록 응답과 함께 전체 개수(X-Total-Count 헤더)를 돌려준다. */
async function getWithTotal<T>(path: string): Promise<{ data: T; total: number }> {
  const res = await fetch(`${BASE_URL}${path}`, { headers: authHeaders() });
  return { data: await readJson<T>(res), total: Number(res.headers.get("X-Total-Count") ?? 0) };
}

async function requestText(path: string): Promise<string> {
  const res = await fetch(`${BASE_URL}${path}`, { headers: authHeaders() });
  const text = await res.text();
  if (!res.ok) {
    handleUnauthorized(res);
    throw new ApiError(res.status, `요청 실패 (${res.status})`);
  }
  return text;
}

export const api = {
  get: <T>(path: string) => request<T>("GET", path),
  getText: (path: string) => requestText(path),
  getWithTotal,
  post: <T>(path: string, body?: unknown, signal?: AbortSignal, headers?: Record<string, string>) => request<T>("POST", path, body, body instanceof FormData, signal, headers),
  put: <T>(path: string, body?: unknown) => request<T>("PUT", path, body),
  patch: <T>(path: string, body?: unknown) => request<T>("PATCH", path, body),
  delete: <T>(path: string) => request<T>("DELETE", path),
  postForm: <T>(path: string, form: FormData) => request<T>("POST", path, form, true),
};

/** 응답의 Content-Disposition(filename*=UTF-8'')에서 파일 이름을 읽는다. */
function filenameOf(res: Response): string | null {
  const m = res.headers.get("Content-Disposition")?.match(/filename\*=UTF-8''([^;]+)/i);
  try {
    return m ? decodeURIComponent(m[1]) : null;
  } catch {
    return null;
  }
}

/** 로그인이 필요한 파일을 내려받는다. filename을 주지 않으면 서버가 정한 이름(Content-Disposition)을 쓴다. */
export async function downloadFile(path: string, filename?: string) {
  const res = await fetch(`${BASE_URL}${path}`, { headers: authHeaders() });
  if (!res.ok) {
    // 서버의 안내(예: 요청 한도, 내보낼 도식 없음)를 그대로 보여 준다.
    const data = await res.json().catch(() => undefined);
    throw new ApiError(res.status, data?.title ?? `다운로드 실패 (${res.status})`, data?.detail);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename ?? filenameOf(res) ?? "download";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** 로그인이 필요한 파일을 토큰으로 받아 blob 주소로 돌려준다(쓴 뒤 URL.revokeObjectURL로 해제). */
export async function fetchBlobUrl(path: string): Promise<string> {
  const res = await fetch(`${BASE_URL}${path}`, { headers: authHeaders() });
  if (!res.ok) throw new ApiError(res.status, `파일을 불러오지 못했습니다 (${res.status})`);
  return URL.createObjectURL(await res.blob());
}
