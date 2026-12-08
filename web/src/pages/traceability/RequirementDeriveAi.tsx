import { useState } from "react";
import { api } from "../../api/client";
import { AiFeature, AiProgress } from "../../components/AiFeature";
import { useAiRequest } from "../../lib/useAi";

// 체계 요구사항 하나에서 CSCI마다의 SW 요구사항 후보를 만든다(선택 기능). 고른 것만 추가하고 이 요구사항을 상위로 잇는다.
interface Derived {
  deviceId: string;
  deviceName: string;
  title: string;
  description: string;
  category: string;
  subcategory: string;
  reason: string;
}

export function RequirementDeriveAi({ projectId, requirementId, title, description, busy, run }: {
  projectId: string;
  requirementId: string;
  title: string;
  description: string;
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
}) {
  const ai = useAiRequest<{ model: string; items: Derived[]; note: string }>();
  const [added, setAdded] = useState<string[]>([]);
  const items = ai.result?.items ?? [];
  const drop = (d: Derived) => ai.setResult((r) => (r ? { ...r, items: r.items.filter((x) => x !== d) } : r));
  const edit = (d: Derived, patch: Partial<Derived>) => ai.setResult((r) => (r ? { ...r, items: r.items.map((x) => (x === d ? { ...x, ...patch } : x)) } : r));
  return (
    <AiFeature feature="requirement-derive" label="AI SW 요구사항 도출" sends="이 요구사항의 글과 CSCI·CSC 이름, 이미 이어진 SW 요구사항">
      <div>
        <button type="button" className="btn btn-tertiary" disabled={ai.running || !(title.trim() || description.trim())} onClick={() => void ai.request(`/projects/${projectId}/requirements/${encodeURIComponent(requirementId)}/ai-derive`, { title, description })}>
          CSCI마다 나누어 보기
        </button>
      </div>
      <AiProgress {...ai} />
      {ai.result && items.length === 0 && <p role="status">{ai.result.note || "더 추가할 후보가 없습니다."}({ai.result.model})</p>}
      {items.length > 0 && (
        <ul className="ai-list stack gap-1" aria-label="AI SW 요구사항 후보">
          {items.map((d, i) => (
            <li key={`${d.deviceId}-${i}`} className="ai-draft stack">
              <p>
                <strong>{d.deviceName}</strong> · {d.category} <span className="hint">{d.reason}</span>
              </p>
              <input className="input" aria-label={`후보 ${i + 1} 제목`} maxLength={300} value={d.title} onKeyDown={(e) => e.key === "Enter" && e.preventDefault()} onChange={(e) => edit(d, { title: e.target.value })} />
              <textarea className="textarea" aria-label={`후보 ${i + 1} 본문`} maxLength={20000} value={d.description} onChange={(e) => edit(d, { description: e.target.value })} />
              <div className="row">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy || !d.title.trim()}
                  onClick={() =>
                    void run(async () => {
                      const made = await api.post<{ id: string }>(`/projects/${projectId}/requirements`, { category: d.category, subcategory: d.subcategory, title: d.title.trim(), description: d.description.trim() || undefined, deviceId: d.deviceId, parentRequirementIds: [requirementId] });
                      setAdded((a) => [...a, made.id]);
                      drop(d);
                    })
                  }
                >
                  SW 요구사항으로 추가
                </button>
                <button type="button" className="btn btn-text" onClick={() => drop(d)}>
                  넘기기
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {added.length > 0 && <p role="status" className="hint">추가했습니다: {added.join(", ")} (이 요구사항이 상위로 이어졌습니다)</p>}
    </AiFeature>
  );
}
