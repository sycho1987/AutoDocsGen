import type { ReactNode } from "react";
import { useAiRequest } from "../lib/useAi";
import { AiFeature, AiProgress } from "./AiFeature";

/** 제외·해당없음 사유 후보(선택 기능). 실제 사정은 사람만 알므로 맞는 것을 고르게 하고, 칸에 적은 것이 있으면 그것을 다듬는다. */
export function ReasonAi({ path, body, note, children, onPick }: { path: string; body: object; note: string; /** 버튼 위에 둘 것(문서 고르기) */ children?: ReactNode; onPick: (reason: string) => void }) {
  const ai = useAiRequest<{ model: string; reasons: string[] }>();
  return (
    <AiFeature feature="reason-draft" label="AI 사유 초안" sends="문서·절의 이름과 작성 안내, 사업·CSCI 이름, 적은 사유">
      {children}
      <div>
        <button type="button" className="btn btn-tertiary" disabled={ai.running} onClick={() => void ai.request(path, { ...body, note: note.slice(0, 500) })}>
          {note.trim() ? "적은 사유 다듬기" : "사유 후보 보기"}
        </button>
      </div>
      <AiProgress {...ai} />
      {ai.result && (
        <div className="ai-draft stack gap-1">
          <span className="hint">{ai.result.reasons.length ? "실제 사정과 맞는 것만 고르세요." : "쓸 만한 후보를 만들지 못했습니다. 사정을 짧게 적고 다시 눌러 보세요."}</span>
          <ul className="ai-list stack gap-1" aria-label="AI 사유 후보">
            {ai.result.reasons.map((r) => (
              <li key={r}>
                {r}{" "}
                <button
                  type="button"
                  className="btn btn-text"
                  onClick={() => {
                    onPick(r);
                    ai.setResult(null);
                  }}
                >
                  이 사유 쓰기
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </AiFeature>
  );
}
