import { useState } from "react";
import { AiFeature, AiProgress } from "../../components/AiFeature";
import { useAiRequest } from "../../lib/useAi";

// 한글 가져오기에서 규칙으로 읽지 못한 표(머리글 이름이 다른 표)가 무엇인지 AI가 제안한다(선택 기능). 고른 맞춤은 서버의 같은 규칙으로 읽어 미리보기에 나온다.
export interface HeaderMap {
  header: string[];
  kind: "units" | "pairs" | "requirements";
  columns: Record<string, number>;
}
type Suggested = HeaderMap & { tables: number; rows: number; sample: string[][] };
const KIND = { units: "CSC/CSU 구성표", pairs: "CSC·CSU 구성표", requirements: "요구사항 표" } as const;
const ROLE: Record<string, string> = { level: "구분", name: "명칭", designId: "설계식별자", csc: "CSC", csu: "CSU", id: "식별자", title: "요구사항" };
const sameHeader = (a: HeaderMap, b: HeaderMap) => a.header.join("\u0001") === b.header.join("\u0001");

export function HwpHeadersAi({ projectId, file, chosen, busy, onChange }: { projectId: string; file: File; chosen: HeaderMap[]; busy: boolean; onChange: (maps: HeaderMap[]) => void }) {
  const ai = useAiRequest<{ model: string; maps: Suggested[] }>();
  const [asked, setAsked] = useState(false);
  return (
    <AiFeature feature="hwp-headers" label="AI 모르는 표 알아보기" sends="읽지 못한 표의 머리글과 앞의 세 행">
      <div>
        <button
          type="button"
          className="btn btn-tertiary"
          disabled={ai.running || busy}
          onClick={async () => {
            const form = new FormData();
            form.append("file", file);
            setAsked(true);
            onChange([]);
            await ai.request(`/projects/${projectId}/hwp-import/ai-headers`, form);
          }}
        >
          머리글이 다른 표 알아보기
        </button>
      </div>
      <AiProgress {...ai} />
      {asked && ai.result && ai.result.maps.length === 0 && <p role="status">구성이나 요구사항으로 보이는 표를 더 찾지 못했습니다({ai.result.model}).</p>}
      {ai.result && ai.result.maps.length > 0 && (
        <fieldset className="ai-draft stack">
          <legend>읽을 표를 고르세요. 고르면 미리보기에 더해집니다({ai.result.model}).</legend>
          {ai.result.maps.map((m) => {
            const { header, kind, columns } = m;
            const on = chosen.some((c) => sameHeader(c, m));
            return (
              <div key={header.join("|")}>
                <label className="row gap-1">
                  <input type="checkbox" checked={on} disabled={busy} onChange={(e) => onChange(e.target.checked ? [...chosen, { header, kind, columns }] : chosen.filter((c) => !sameHeader(c, m)))} />
                  <strong>{KIND[kind]}</strong> {header.filter(Boolean).join(" | ")} ({m.rows}행)
                </label>
                <span className="hint">
                  {Object.entries(columns).map(([role, c]) => `${ROLE[role]} = "${header[c]}"`).join(", ")} · 예: {(m.sample[0] ?? []).filter(Boolean).join(" | ")}
                </span>
              </div>
            );
          })}
        </fieldset>
      )}
    </AiFeature>
  );
}
