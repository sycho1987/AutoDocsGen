import { useState } from "react";
import { AiFeature, AiProgress } from "../../components/AiFeature";
import { useAiRequest } from "../../lib/useAi";
import { useUnsavedChanges } from "../../lib/unsavedChanges";

// 문서 편집기의 절마다 있는 AI 도우미(선택 기능): 본문 초안, 내용 점검. 초안은 고쳐서 새 텍스트 블록으로 넣을 때만 저장된다.
interface Draft {
  model: string;
  markdown: string;
  used: { id: string; text: string; reason: string }[];
}
interface Check {
  model: string;
  issues: { kind: string; label: string; quote: string; reason: string }[];
}

export function SectionAi({ sectionId, canAdd, busy, onInsert }: {
  sectionId: string;
  /** 이 절에 텍스트 블록을 더할 수 있는지(편집 권한, 내용 제한 없음) */
  canAdd: boolean;
  busy: boolean;
  /** 새 텍스트 블록으로 저장한다. 성공하면 true */
  onInsert: (markdown: string) => Promise<boolean>;
}) {
  const draft = useAiRequest<Draft>();
  const check = useAiRequest<Check>();
  const [instruction, setInstruction] = useState("");
  const [text, setText] = useState("");
  useUnsavedChanges(text !== "");
  return (
    <section className="stack gap-2 mt-3" aria-label="이 절의 AI 도우미">
      {canAdd && (
        <AiFeature feature="section-draft" label="AI 본문 초안" sends="이 절의 작성 안내와 부탁, 프로젝트·구성 이름, 관련 요구사항의 글">
          <div className="field">
            <label htmlFor="ai-draft-ask">부탁할 내용 (선택)</label>
            <textarea id="ai-draft-ask" className="textarea" maxLength={2000} aria-describedby="ai-draft-hint" value={instruction} onChange={(e) => setInstruction(e.target.value)} />
            <span id="ai-draft-hint" className="hint">넣고 싶은 사실을 적으면 그것으로 씁니다. 등록한 구성·요구사항은 자동으로 참고하고, 모르는 값은 〔 〕로 비웁니다.</span>
          </div>
          <div>
            <button
              type="button"
              className="btn btn-tertiary"
              disabled={draft.running || busy}
              onClick={async () => {
                if (text && !window.confirm("고치던 초안이 새 초안으로 바뀝니다. 계속할까요?")) return;
                const r = await draft.request(`/sections/${sectionId}/ai-draft`, { instruction });
                if (r) setText(r.markdown);
              }}
            >
              본문 초안 만들기
            </button>
          </div>
          <AiProgress {...draft} />
          {draft.result && text !== "" && (
            <div className="ai-draft stack">
              <div className="field">
                <label htmlFor="ai-draft-text">AI 초안 · {draft.result.model} (고친 뒤 넣으세요)</label>
                <textarea id="ai-draft-text" className="textarea" value={text} onChange={(e) => setText(e.target.value)} />
              </div>
              {draft.result.used.length > 0 && <span className="hint">AI가 근거로 든 자료: {draft.result.used.map((u) => u.id).join(", ")}</span>}
              <div className="row">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy || !text.trim()}
                  onClick={async () => {
                    if (await onInsert(text)) {
                      setText("");
                      draft.setResult(null);
                    }
                  }}
                >
                  새 텍스트 블록으로 넣기
                </button>
                <button
                  type="button"
                  className="btn btn-text"
                  onClick={() => {
                    setText("");
                    draft.setResult(null);
                  }}
                >
                  버리기
                </button>
              </div>
            </div>
          )}
        </AiFeature>
      )}
      <AiFeature feature="section-check" label="AI 절 내용 점검" sends="이 절의 작성 안내와 저장된 글">
        <div>
          <button type="button" className="btn btn-tertiary" disabled={check.running} onClick={() => void check.request(`/sections/${sectionId}/ai-check`)}>
            저장된 내용 점검
          </button>
        </div>
        <AiProgress {...check} />
        {check.result &&
          (check.result.issues.length === 0 ? (
            <p role="status">짚을 것이 없습니다({check.result.model}). 문제가 없다는 보증은 아닙니다.</p>
          ) : (
            <ul className="ai-list stack gap-1" aria-label="AI 절 점검 결과">
              {check.result.issues.map((i, n) => (
                <li key={n} className="ai-draft">
                  <span className="badge badge-warning">{i.label}</span> {i.quote && `“${i.quote}”`}
                  <p className="hint">{i.reason}</p>
                </li>
              ))}
            </ul>
          ))}
      </AiFeature>
    </section>
  );
}
