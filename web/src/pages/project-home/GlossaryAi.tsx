import { useState } from "react";
import { AiFeature, AiProgress } from "../../components/AiFeature";
import { useAiRequest } from "../../lib/useAi";

/** 용어·약어 설명 초안(선택 기능): 설명이 빈 행만 채운다. 문서에 쓰임이 없는 용어는 모델이 아는 일반 뜻이라 따로 알린다. */
export function GlossaryAi({ projectId, empty, onFill }: { projectId: string; /** 설명이 빈 용어 */ empty: string[]; onFill: (found: Map<string, string>) => void }) {
  const ai = useAiRequest<{ model: string; items: { term: string; description: string; fromDocuments: boolean }[] }>();
  const [note, setNote] = useState<string | null>(null);
  async function fill() {
    setNote(null);
    const general: string[] = [];
    const missed: string[] = [];
    let count = 0;
    for (let i = 0; i < empty.length; i += 10) {
      const r = await ai.request(`/projects/${projectId}/ai-terms`, { terms: empty.slice(i, i + 10) });
      if (!r) break;
      const found = r.items.filter((t) => t.description);
      count += found.length;
      general.push(...found.filter((t) => !t.fromDocuments).map((t) => t.term));
      missed.push(...r.items.filter((t) => !t.description).map((t) => t.term));
      onFill(new Map(found.map((t) => [t.term, t.description])));
    }
    setNote(
      `설명 ${count}개를 넣었습니다. 확인한 뒤 저장하세요.` +
        (general.length ? ` 이 사업의 글에 쓰임이 없어 일반 뜻으로 쓴 용어: ${general.join(", ")}.` : "") +
        (missed.length ? ` 쓰지 못한 용어: ${missed.join(", ")}.` : "")
    );
  }
  return (
    <AiFeature feature="glossary-draft" label="AI 용어 설명 초안" sends="설명이 빈 용어와 그 용어가 나오는 문장">
      <div>
        <button type="button" className="btn btn-tertiary" disabled={ai.running || empty.length === 0} onClick={() => void fill()}>
          빈 설명 {empty.length}개 쓰기
        </button>
      </div>
      <AiProgress {...ai} />
      {note && !ai.running && <p role="status">{note}</p>}
    </AiFeature>
  );
}
