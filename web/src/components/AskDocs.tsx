import { useId, useState } from "react";
import type { SearchHit } from "../api/types";
import { useAiRequest } from "../lib/useAi";
import { AiFeature, AiProgress } from "./AiFeature";
import { SearchResults } from "./SearchResults";

/** 문서에 묻기(선택 기능): 작성 중인 글에서 답을 찾고 근거가 된 곳을 함께 보인다. 근거를 대지 못한 답은 보이지 않는다. */
export function AskDocs({ projectId, documentId, onPick }: { projectId: string; documentId?: string; onPick: (hit: SearchHit) => void }) {
  const id = useId();
  const [question, setQuestion] = useState("");
  const ai = useAiRequest<{ model: string; answer: string; sources: SearchHit[] }>();
  const r = ai.result;
  return (
    <AiFeature feature="ask-docs" label={documentId ? "AI 이 문서에 묻기" : "AI 문서에 묻기"} sends={documentId ? "질문과 이 문서의 관련 부분" : "질문과 관련된 문서·요구사항·시험의 글"}>
      <form
        className="stack gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          if (question.trim().length >= 2) void ai.request(`/projects/${projectId}/ai-ask`, { question: question.trim(), documentId });
        }}
      >
        <div className="field">
          <label htmlFor={id}>질문</label>
          <input id={id} className="input" maxLength={500} value={question} onChange={(e) => setQuestion(e.target.value)} />
        </div>
        <div>
          <button type="submit" className="btn btn-tertiary" disabled={ai.running || question.trim().length < 2}>
            묻기
          </button>
        </div>
      </form>
      <AiProgress {...ai} />
      {r && (
        <div className="ai-draft stack" role="region" aria-label="AI 답">
          {r.answer ? (
            <>
              <p className="text-pre">{r.answer}</p>
              <span className="hint">{r.model} · 아래 근거를 눌러 원문을 확인하세요.</span>
              <SearchResults hits={r.sources} truncated={false} showDocument={!documentId} onPick={onPick} label="근거" />
            </>
          ) : (
            <p role="status">작성된 글에서 답을 찾지 못했습니다({r.model}). 글에 답이 있는데 못 찾았을 수도 있으니 찾기도 써 보세요.</p>
          )}
        </div>
      )}
    </AiFeature>
  );
}
