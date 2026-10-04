import { useState } from "react";
import type { DocumentVersion } from "../../api/types";
import { StatusBadge } from "../../components/StatusBadge";

export function VersionPanel({
  versions,
  onConfirm,
  busy,
  canConfirm = true,
}: {
  versions: DocumentVersion[] | null;
  onConfirm: (changeSummary: string) => void;
  busy: boolean;
  /** 버전 확정 권한(작성자·관리자) */
  canConfirm?: boolean;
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
        <label htmlFor="version-summary">변경 요약</label>
        <input id="version-summary" className="input" value={changeSummary} onChange={(e) => setChangeSummary(e.target.value)} />
      </div>

      <button
        className="btn btn-primary mt-3"
        disabled={busy || !changeSummary || !canConfirm}
        title={canConfirm ? undefined : "버전 확정은 작성자·관리자만 할 수 있습니다"}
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
