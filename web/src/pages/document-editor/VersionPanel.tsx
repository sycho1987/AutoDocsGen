import { useState } from "react";
import type { DocumentVersion } from "../../api/types";
import { StatusBadge } from "../../components/StatusBadge";

export function VersionPanel({
  versions,
  onConfirm,
  busy,
}: {
  versions: DocumentVersion[] | null;
  onConfirm: (changeSummary: string) => void;
  busy: boolean;
}) {
  const [changeSummary, setChangeSummary] = useState("");

  return (
    <div className="card">
      <h2>개정이력</h2>
      <div className="stack mb-3">
        {versions?.length === 0 && <span className="hint">아직 확정된 버전이 없습니다.</span>}
        {versions?.map((v) => (
          <div key={v.id} className="row between">
            <strong>{v.versionNo}</strong>
            <StatusBadge status={v.status} />
          </div>
        ))}
      </div>

      <div className="field">
        <label>변경 요약</label>
        <input className="input" value={changeSummary} onChange={(e) => setChangeSummary(e.target.value)} />
      </div>

      <button
        className="btn btn-primary mt-3"
        disabled={busy || !changeSummary}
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
