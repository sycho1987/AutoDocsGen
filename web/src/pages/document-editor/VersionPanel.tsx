import { useState } from "react";
import type { DocumentVersion } from "../../api/types";
import { AiFeature, AiProgress } from "../../components/AiFeature";
import { useAiRequest } from "../../lib/useAi";

// 개정이력과 버전 확정. 확정하면 지금 내용과 문서의 작성자·검토자·승인자 명단이 그 버전에 고정된다.
interface Summary {
  model: string;
  summary: string;
  baseVersion: string;
  sections: { chapterNo: string; title: string }[];
}

export function VersionPanel({
  documentId,
  versions,
  onConfirm,
  busy,
  canConfirm = true,
}: {
  documentId: string;
  versions: DocumentVersion[] | null;
  onConfirm: (changeSummary: string) => void;
  busy: boolean;
  /** 버전 확정 권한(작성·관리자) */
  canConfirm?: boolean;
}) {
  const [changeSummary, setChangeSummary] = useState("");
  const ai = useAiRequest<Summary>();

  return (
    <div className="card">
      <h2>개정이력</h2>
      <div className="stack mb-3">
        {versions?.length === 0 && <span className="hint">아직 확정된 버전이 없습니다.</span>}
        {versions?.map((v) => (
          <div key={v.id} className="row justify-between">
            <strong>{v.versionNo}</strong>
            <span>{v.changeSummary ?? ""}</span>
            <span className="hint">{v.revisionDate.slice(0, 10)}</span>
          </div>
        ))}
      </div>

      <div className="field">
        <label htmlFor="version-summary">변경 요약</label>
        <input id="version-summary" className="input" value={changeSummary} onChange={(e) => setChangeSummary(e.target.value)} />
      </div>

      {canConfirm && !!versions?.length && (
        <div className="mt-3">
          <AiFeature feature="change-summary" label="AI 변경 요약 초안" sends="마지막 확정 버전에서 바뀐 절의 앞뒤 글">
            <div>
              <button type="button" className="btn btn-tertiary" disabled={busy || ai.running} onClick={() => void ai.request(`/documents/${documentId}/ai-change-summary`)}>
                변경 요약 초안 만들기
              </button>
            </div>
            <AiProgress {...ai} />
            {ai.result && (
              <div className="ai-draft stack">
                <span>{ai.result.summary}</span>
                <span className="hint">
                  {ai.result.model} · {ai.result.baseVersion}에서 바뀐 절 {ai.result.sections.length}개: {ai.result.sections.slice(0, 12).map((s) => `${s.chapterNo} ${s.title}`).join(", ")}
                  {ai.result.sections.length > 12 && " 등"}
                </span>
                <div>
                  <button type="button" className="btn btn-secondary" onClick={() => setChangeSummary(ai.result!.summary)}>
                    변경 요약 칸에 넣기
                  </button>
                </div>
              </div>
            )}
          </AiFeature>
        </div>
      )}

      <button
        className="btn btn-primary mt-3"
        disabled={busy || !changeSummary || !canConfirm}
        title={canConfirm ? undefined : "버전 확정은 작성·관리자 역할만 할 수 있습니다"}
        onClick={() => {
          onConfirm(changeSummary);
          setChangeSummary("");
        }}
      >
        버전 확정
      </button>
    </div>
  );
}
