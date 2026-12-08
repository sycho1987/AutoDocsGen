import { AiFeature, AiProgress } from "../../../components/AiFeature";
import { useAiRequest } from "../../../lib/useAi";

/** 표·도식 캡션 초안(선택 기능): 캡션 칸에 넣기만 하고 저장은 사람이 한다. */
export function CaptionAi({ blockId, content, disabled, onPick }: { blockId: string; content: { columns?: string[]; rows?: string[][]; source?: string }; disabled: boolean; onPick: (caption: string) => void }) {
  const ai = useAiRequest<{ model: string; caption: string }>();
  return (
    <AiFeature feature="caption-draft" label="AI 캡션 초안" sends={content.source !== undefined ? "도식 코드와 절 제목" : "표의 앞부분과 절 제목"}>
      <div>
        <button
          type="button"
          className="btn btn-tertiary"
          disabled={disabled || ai.running}
          onClick={async () => {
            const r = await ai.request(`/blocks/${blockId}/ai-caption`, content);
            if (r) onPick(r.caption);
          }}
        >
          캡션 초안 넣기
        </button>
      </div>
      <AiProgress {...ai} />
      {ai.result && <p role="status" className="hint mb-0">캡션 칸에 넣었습니다({ai.result.model}). 고친 뒤 저장하세요.</p>}
    </AiFeature>
  );
}
