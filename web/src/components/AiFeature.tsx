import { useId, useState, type ReactNode } from "react";
import type { AiFeatureId } from "../api/types";
import { setAiFeature, useAiStatus } from "../lib/useAi";

// AI 기능 하나의 자리: KRDS 토글 스위치로 켜고 끄고(처음에는 꺼짐, 내 계정에만 적용), 켰을 때만 안내와 버튼을 보인다.
// 관리자가 AI 기능을 모두 껐거나 LLM 설정을 쓸 수 없으면 아무것도 보이지 않는다.
export function AiFeature({ feature, label, sends, children }: {
  feature: AiFeatureId;
  /** 예: "AI 변경 요약 초안" */
  label: string;
  /** 다른 컴퓨터의 LLM이면 그리로 전송되는 것(예: "바뀐 절의 앞뒤 글") */
  sends: string;
  children: ReactNode;
}) {
  const ai = useAiStatus();
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!ai?.enabled) return null;
  const on = ai.features.includes(feature);
  return (
    <div className="ai-feature stack gap-1">
      <div className="krds-form-toggle-switch medium">
        <input
          type="checkbox"
          role="switch"
          id={id}
          checked={on}
          disabled={busy}
          onChange={async (e) => {
            setBusy(true);
            setFailed(false);
            try {
              await setAiFeature(feature, e.target.checked);
            } catch {
              setFailed(true);
            } finally {
              setBusy(false);
            }
          }}
        />
        <label htmlFor={id}>
          <span className="switch-toggle">
            <i />
          </span>
          {label}
        </label>
      </div>
      {failed && <span role="alert" className="text-danger">켜고 끄기를 저장하지 못했습니다.</span>}
      {on && (
        <>
          <span className="hint">{ai.remoteHost ? `누르면 ${sends}이(가) LLM 서버(${ai.remoteHost})로 전송됩니다.` : "이 컴퓨터의 LLM이 처리합니다(외부로 전송하지 않음)."} 결과는 틀릴 수 있으니 확인하고 쓰세요.</span>
          {children}
        </>
      )}
    </div>
  );
}

/** 실행 중 안내와 오류 */
export function AiProgress({ running, error }: { running: boolean; error: string | null }) {
  return (
    <>
      {running && <p role="status" className="hint mb-0">AI가 처리하고 있습니다. 모델에 따라 수십 초에서 몇 분 걸립니다.</p>}
      {error && <div role="alert" className="banner banner-danger">{error}</div>}
    </>
  );
}
