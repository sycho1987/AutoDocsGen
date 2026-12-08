import { AiFeature, AiProgress } from "../../components/AiFeature";
import { useAiRequest } from "../../lib/useAi";

// 시험 명세 초안(선택 기능): 연결된 요구사항에서 목적·고정 표·절차를 쓴다. 창의 빈칸에만 넣고, 저장을 눌러야 남는다. 시험 결과는 사람이 적는다.
export interface TestDraft {
  model: string;
  purpose: string;
  preconditions: { row: number; condition: string; content: string }[];
  inputs: { row: number; condition: string; content: string }[];
  expected: { row: number; content: string }[];
  criteria: { row: number; content: string }[];
  steps: { procedure: string; expected: string }[];
  requirements: string[];
}

export function TestDraftAi({ projectId, testId, description, purpose, linked, hasSteps, onFill }: {
  projectId: string;
  testId: string;
  description: string;
  purpose: string;
  /** 연결된 요구사항 수 */
  linked: number;
  /** 이미 적은 절차가 있는지(있으면 절차는 넣지 않는다) */
  hasSteps: boolean;
  onFill: (draft: TestDraft) => void;
}) {
  const ai = useAiRequest<TestDraft>();
  const d = ai.result;
  const cells = d ? d.preconditions.length + d.inputs.length + d.expected.length + d.criteria.length : 0;
  return (
    <AiFeature feature="test-draft" label="AI 시험 명세 초안" sends="시험명·목적과 연결된 요구사항의 글">
      <div className="row">
        <button type="button" className="btn btn-tertiary" disabled={ai.running || linked === 0} onClick={() => void ai.request(`/projects/${projectId}/test-cases/${encodeURIComponent(testId)}/ai-draft`, { description, purpose })}>
          시험 명세 초안 만들기
        </button>
        {linked === 0 && <span className="hint">요구사항을 연결하면 쓸 수 있습니다.</span>}
      </div>
      <AiProgress {...ai} />
      {d && (
        <div className="ai-draft stack" role="region" aria-label="AI 시험 명세 초안">
          <p>
            <strong>{d.model}</strong> · {d.requirements.join(", ")}에서 절차 {d.steps.length}단계와 표 {cells}칸을 썼습니다.
          </p>
          {d.purpose && <p>{d.purpose}</p>}
          <ol>
            {d.steps.map((s, i) => (
              <li key={i}>
                {s.procedure} {s.expected && <span className="hint">→ {s.expected}</span>}
              </li>
            ))}
          </ol>
          <span className="hint">
            비어 있는 칸에만 넣습니다. {hasSteps && "이미 적은 절차가 있어 절차는 넣지 않습니다. "}〔 〕는 요구사항에 없는 값이니 직접 정하세요.
          </span>
          <div className="row">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                onFill(d);
                ai.setResult(null);
              }}
            >
              빈칸에 넣기
            </button>
            <button type="button" className="btn btn-text" onClick={() => ai.setResult(null)}>
              버리기
            </button>
          </div>
        </div>
      )}
    </AiFeature>
  );
}
