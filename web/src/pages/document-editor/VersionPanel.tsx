import { useState } from "react";
import type { DocumentVersion } from "../../api/types";

// 개정이력과 버전 확정. 확정하면 지금 내용과 문서의 작성자·검토자·승인자 명단이 그 버전에 고정된다.
export function VersionPanel({
  versions,
  onConfirm,
  busy,
  canConfirm = true,
}: {
  versions: DocumentVersion[] | null;
  onConfirm: (changeSummary: string) => void;
  busy: boolean;
  /** 버전 확정 권한(작성·관리자) */
  canConfirm?: boolean;
}) {
  const [changeSummary, setChangeSummary] = useState("");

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
