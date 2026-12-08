import { Link } from "react-router-dom";
import { AiFeature, AiProgress } from "../../components/AiFeature";
import { useAiRequest, useAiStatus } from "../../lib/useAi";

// 문서 탭의 "문서 간 모순 찾기"(AI, 선택 기능): 서로 다른 문서에서 같은 대상을 다르게 적은 곳을 짚는다. 읽기만 한다.
interface Place {
  doc: string;
  documentId: string;
  sectionId: string;
  chapterNo: string;
  title: string;
  quote: string;
}
interface Result {
  model: string;
  compared: number;
  skipped: number;
  conflicts: { a: Place; b: Place; reason: string }[];
}

export function ConsistencyCard({ projectId }: { projectId: string }) {
  const ai = useAiStatus();
  const { running, result, error, request } = useAiRequest<Result>();
  if (!ai?.enabled) return null;
  const where = (p: Place) => (
    <div>
      <Link to={`/projects/${projectId}/documents/${p.documentId}?section=${p.sectionId}`} target="_blank" title="새 창 열기">
        {p.doc} {p.chapterNo} {p.title}
      </Link>
      : “{p.quote}”
    </div>
  );
  return (
    <section className="card" aria-labelledby="consistency-title">
      <h2 id="consistency-title">문서 간 모순 찾기</h2>
      <AiFeature feature="consistency" label="AI 문서 간 모순 찾기" sends="여러 문서에서 서로 비슷한 문장">
        <p className="hint mb-0">직접 쓴 글에서 서로 비슷한 문장을 골라, 같은 대상을 다르게 적었는지 AI가 봅니다. 양식 예시와 자료에서 자동으로 만든 표는 보지 않습니다.</p>
        <div>
          <button type="button" className="btn btn-tertiary" disabled={running} onClick={() => void request(`/projects/${projectId}/ai-consistency`)}>
            모순 찾기
          </button>
        </div>
        <AiProgress running={running} error={error} />
        {result && (
          <>
            <p role="status">
              비슷한 문장 {result.compared}쌍을 견주어 {result.conflicts.length}건을 짚었습니다({result.model}).
              {result.skipped > 0 && ` 덜 비슷한 ${result.skipped}쌍은 견주지 않았습니다.`} 짚지 않은 곳이 모두 맞다는 보증은 아닙니다.
            </p>
            {result.conflicts.length > 0 && (
              <ul className="ai-list stack gap-1" aria-label="AI가 짚은 모순">
                {result.conflicts.map((c, n) => (
                  <li key={n} className="ai-draft">
                    {where(c.a)}
                    {where(c.b)}
                    <p className="hint">{c.reason}</p>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </AiFeature>
    </section>
  );
}
