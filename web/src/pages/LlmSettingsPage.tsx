import { useEffect, useId, useState } from "react";
import { Navigate } from "react-router-dom";
import { api } from "../api/client";
import type { LlmSettings } from "../api/types";
import { useAuth } from "../auth/useAuth";
import { KrdsField } from "../components/KrdsField";
import { llmHelp } from "../help/content";
import { useHelp } from "../help/useHelp";
import { useUnsavedChanges } from "../lib/unsavedChanges";
import { usePageActions } from "../lib/usePageActions";

type Result = { ok: true; durationMs: number; structured: boolean } | { ok: false; message: string };
type ModelList = { ok: true; models: string[] } | { ok: false; message: string };

const formOf = (s: LlmSettings) => ({ baseUrl: s.baseUrl, model: s.model, apiKey: "", clearKey: false, allowRemote: s.allowRemote });
type Form = ReturnType<typeof formOf>;

/** 이 컴퓨터의 주소인지(서버와 같은 규칙). 아직 주소 모양이 아니면 null */
function isLocalUrl(value: string): boolean | null {
  try {
    return ["127.0.0.1", "localhost", "[::1]"].includes(new URL(value.trim()).hostname);
  } catch {
    return null;
  }
}

// LLM 설정(관리자 전용): OpenAI 호환 서버의 주소·API 키·모델. 저장된 키는 화면으로 돌아오지 않는다.
export function LlmSettingsPage() {
  const { user } = useAuth();
  useHelp(llmHelp);
  const { busy, notice, setNotice, run } = usePageActions();
  const [saved, setSaved] = useState<LlmSettings | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const modelSelectId = useId();

  useEffect(() => {
    if (user?.role !== "ADMIN") return;
    api
      .get<LlmSettings>("/llm-settings")
      .then((s) => {
        setSaved(s);
        setForm(formOf(s));
      })
      .catch(() => setNotice("LLM 설정을 불러오지 못했습니다."));
  }, [user?.role, setNotice]);

  useUnsavedChanges(!!saved && !!form && JSON.stringify(form) !== JSON.stringify(formOf(saved)));

  if (user && user.role !== "ADMIN") return <Navigate to="/" replace />;

  const edit = (patch: Partial<Form>) => {
    setForm((f) => (f ? { ...f, ...patch } : f));
    setMessage(null);
  };
  const act = (action: () => Promise<void>) => {
    setNotice(null);
    setMessage(null);
    return run(action);
  };
  const remote = form ? isLocalUrl(form.baseUrl) === false : false;
  // 키 칸이 비어 있으면 저장된 키를 그대로 쓰고(생략), 지우기를 고르면 빈 값을 보낸다.
  const connection = (f: Form) => ({ baseUrl: f.baseUrl, allowRemote: remote && f.allowRemote, ...(f.clearKey ? { apiKey: "" } : f.apiKey ? { apiKey: f.apiKey } : {}) });
  const ready = !!form && form.baseUrl.trim() !== "" && (!remote || form.allowRemote);

  const apply = (s: LlmSettings, text: string) => {
    setSaved(s);
    setForm(formOf(s));
    setMessage({ ok: true, text });
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>LLM 설정</h1>
          <p>AI 기능에 쓸 LLM 서버를 정합니다. OpenAI 호환 API를 제공하는 서버면 연결할 수 있습니다.</p>
        </div>
      </div>
      {notice && <div role="alert" className="banner banner-danger mb-4">{notice}</div>}
      {saved && (
        <section className="card stack" aria-labelledby="ai-enabled-title">
          <h2 id="ai-enabled-title">AI 기능 허용</h2>
          <label className="row gap-1">
            <input
              type="checkbox"
              checked={saved.aiEnabled}
              disabled={busy}
              onChange={(e) => {
                const enabled = e.target.checked;
                void act(async () => {
                  const s = await api.put<LlmSettings>("/llm-settings/enabled", { enabled });
                  setSaved((p) => (p ? { ...p, aiEnabled: s.aiEnabled } : s));
                });
              }}
            />
            <span>이 서버에서 AI 기능 허용</span>
          </label>
          <p className="hint">허용하면 사용자가 각 화면에서 기능마다 켜고 끕니다(처음에는 모두 꺼짐). 허용하지 않으면 모든 사용자에게서 AI 기능이 사라지고 내용을 LLM에 보내지 않습니다. 나머지 기능은 그대로입니다.</p>
        </section>
      )}
      {saved && form && (
        <form
          className="card stack"
          onSubmit={(e) => {
            e.preventDefault();
            void act(async () => apply(await api.put<LlmSettings>("/llm-settings", { ...connection(form), model: form.model }), "저장했습니다. 다음 요청부터 이 설정을 씁니다."));
          }}
        >
          <p className="hint">
            {saved.configured
              ? `지금 쓰는 LLM: ${saved.model} (${saved.baseUrl})`
              : saved.fallback
                ? `아직 설정하지 않아 기본값인 로컬 Ollama를 씁니다: ${saved.fallback.model} (${saved.fallback.baseUrl})`
                : "아직 설정하지 않았습니다."}
          </p>
          <KrdsField label="서버 주소(URL)" required type="text" inputMode="url" autoComplete="off" spellCheck={false} value={form.baseUrl} onChange={(e) => edit({ baseUrl: e.target.value })} hint="보통 /v1까지 입력합니다(예: http://127.0.0.1:11434/v1)." />
          {remote && (
            <div className="banner banner-warning stack">
              <span>이 컴퓨터가 아닌 주소입니다. AI 기능을 쓸 때 사용자가 쓴 설명, 프로젝트의 구성 이름·식별자, 요구사항·시험의 글, 문서 본문이 이 서버로 전송됩니다. 보낼 수 있는 자료 등급인지 먼저 확인하세요.</span>
              <label className="row gap-1">
                <input type="checkbox" checked={form.allowRemote} onChange={(e) => edit({ allowRemote: e.target.checked })} />
                <span>내용이 이 서버로 전송되는 것을 확인했습니다.</span>
              </label>
            </div>
          )}
          <KrdsField
            label="API 키"
            type="password"
            autoComplete="new-password"
            value={form.apiKey}
            disabled={form.clearKey}
            onChange={(e) => edit({ apiKey: e.target.value })}
            hint={saved.hasApiKey ? "저장된 키가 있습니다. 비워 두면 그대로 씁니다. 저장된 키는 다시 볼 수 없습니다." : "키가 필요 없는 서버면 비워 둡니다. 암호화해 저장하며 저장한 뒤에는 다시 볼 수 없습니다."}
          />
          {saved.hasApiKey && (
            <label className="row gap-1">
              <input type="checkbox" checked={form.clearKey} onChange={(e) => edit({ clearKey: e.target.checked, apiKey: "" })} />
              <span>저장된 키 지우기</span>
            </label>
          )}
          <KrdsField label="모델" required type="text" autoComplete="off" spellCheck={false} value={form.model} onChange={(e) => edit({ model: e.target.value })} hint="모델 목록을 불러와 고르거나, 목록을 주지 않는 서버면 이름을 직접 입력합니다." />
          <div className="row">
            <button
              type="button"
              className="btn btn-tertiary"
              disabled={busy || !ready}
              onClick={() =>
                act(async () => {
                  const r = await api.post<ModelList>("/llm-settings/models", connection(form));
                  setModels(r.ok ? r.models : []);
                  if (!r.ok) setMessage({ ok: false, text: `모델 목록을 불러오지 못했습니다. ${r.message}` });
                  else setMessage({ ok: r.models.length > 0, text: r.models.length ? `모델 ${r.models.length}개를 불러왔습니다.` : "서버가 알려 준 모델이 없습니다. 이름을 직접 입력하세요." });
                })
              }
            >
              모델 목록 불러오기
            </button>
            {models.length > 0 && (
              <>
                <label htmlFor={modelSelectId}>불러온 모델</label>
                <select id={modelSelectId} className="select" value={models.includes(form.model) ? form.model : ""} onChange={(e) => e.target.value && edit({ model: e.target.value })}>
                  <option value="">선택하세요</option>
                  {models.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </>
            )}
          </div>
          {message && (
            <div role={message.ok ? "status" : "alert"} className={`banner ${message.ok ? "banner-info" : "banner-danger"}`}>
              {message.text}
            </div>
          )}
          <div className="row">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy || !ready || !form.model.trim()}
              onClick={() =>
                act(async () => {
                  const r = await api.post<Result>("/llm-settings/test", { ...connection(form), model: form.model });
                  setMessage(
                    r.ok
                      ? { ok: true, text: `연결했습니다(${(r.durationMs / 1000).toFixed(1)}초).${r.structured ? "" : " 이 서버는 JSON 스키마 출력을 지원하지 않아 초안이 실패하는 일이 더 있을 수 있습니다."}` }
                      : { ok: false, text: r.message }
                  );
                })
              }
            >
              {busy ? "확인 중…" : "연결 시험"}
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy || !ready || !form.model.trim()}>
              저장
            </button>
            {saved.configured && (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy}
                onClick={() => {
                  if (!window.confirm("저장한 주소·키·모델을 지우고 기본값(로컬 Ollama)으로 되돌릴까요?")) return;
                  setModels([]);
                  void act(async () => apply(await api.delete<LlmSettings>("/llm-settings"), "기본값으로 되돌렸습니다."));
                }}
              >
                기본값으로 되돌리기
              </button>
            )}
          </div>
          <span className="hint">연결 시험은 짧은 시험 문장만 보냅니다(프로젝트 내용은 보내지 않습니다). 저장하지 않은 입력값으로 확인합니다.</span>
        </form>
      )}
    </div>
  );
}
