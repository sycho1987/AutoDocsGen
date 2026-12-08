import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api, ApiError } from "../api/client";
import type { AiFeatureId, LlmStatus } from "../api/types";

// AI 기능의 상태: 관리자가 켜 두었는지, 내용이 어디로 가는지, 내가 켠 기능. 한 화면의 여러 토글이 같은 값을 본다.
let status: LlmStatus | null = null;
const listeners = new Set<() => void>();
const publish = (next: LlmStatus | null) => {
  status = next;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
let loading: Promise<void> | null = null;
/** 화면을 열 때마다 새로 읽는다(관리자가 바꾸거나 다른 사용자로 로그인할 수 있다). 같은 때의 요청은 하나로 모은다. */
function load() {
  loading ??= api
    .get<LlmStatus>("/llm-status")
    .then(publish)
    .catch(() => publish(null))
    .finally(() => (loading = null));
}

export function useAiStatus() {
  const current = useSyncExternalStore(subscribe, () => status);
  useEffect(load, []);
  return current;
}

export async function setAiFeature(feature: AiFeatureId, enabled: boolean) {
  const r = await api.put<{ features: AiFeatureId[] }>("/llm-status/features", { feature, enabled });
  if (status) publish({ ...status, features: r.features });
}

/** AI 요청 하나: 실행 중·결과·오류. 화면을 떠나면 끊는다. */
export function useAiRequest<T>() {
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  async function request(path: string, body: unknown = {}): Promise<T | null> {
    abort.current?.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    setRunning(true);
    setError(null);
    setResult(null);
    try {
      const r = await api.post<T>(path, body, ctl.signal);
      if (ctl.signal.aborted) return null;
      setResult(r);
      return r;
    } catch (err) {
      if (!ctl.signal.aborted) setError(err instanceof ApiError ? err.detail ?? err.message : "AI 요청에 실패했습니다.");
      return null;
    } finally {
      if (!ctl.signal.aborted) setRunning(false);
    }
  }
  return { running, result, setResult, error, setError, request };
}
