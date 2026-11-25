import { useEffect, useId, useState } from "react";
import { api } from "../../api/client";
import type { ChangeControl, DocumentVersion } from "../../api/types";
import { StatusBadge } from "../../components/StatusBadge";
import { CR_STATUS } from "../../lib/configManagement";

// 개정이력과 버전 확정. 새 버전의 근거가 된 변경요청을 고른다(서버 services/changeRequests.ts):
// 엄격 프로젝트에서 형상 기준선에 든 문서는 이 문서를 대상으로 하는 승인된 변경요청이 있어야 확정된다.
export function VersionPanel({
  documentId,
  versions,
  onConfirm,
  busy,
  canConfirm = true,
}: {
  documentId?: string;
  versions: DocumentVersion[] | null;
  onConfirm: (changeSummary: string, changeRequestNos: string[]) => void;
  busy: boolean;
  /** 버전 확정 권한(작성자·관리자) */
  canConfirm?: boolean;
}) {
  const uid = useId();
  const [changeSummary, setChangeSummary] = useState("");
  const [control, setControl] = useState<ChangeControl | null>(null);
  const [crNos, setCrNos] = useState<string[]>([]);

  // 버전을 확정하면 변경요청 상태(반영)와 기준선 여부가 바뀔 수 있어 다시 읽는다.
  useEffect(() => {
    if (!documentId) return;
    let alive = true;
    api.get<ChangeControl>(`/documents/${documentId}/change-control`).then((c) => alive && setControl(c)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [documentId, versions]);

  const missing = !!control?.required && !crNos.some((n) => control.candidates.find((c) => c.crNo === n)?.targetsDocument);

  return (
    <div className="card">
      <h2>개정이력</h2>
      <div className="stack mb-3">
        {versions?.length === 0 && <span className="hint">아직 확정된 버전이 없습니다.</span>}
        {versions?.map((v) => (
          <div key={v.id} className="row between">
            <strong>{v.versionNo}</strong>
            {v.relatedBasis && <span className="hint">근거: {v.relatedBasis}</span>}
            <StatusBadge status={v.status} />
          </div>
        ))}
      </div>

      <div className="field">
        <label htmlFor="version-summary">변경 요약</label>
        <input id="version-summary" className="input" value={changeSummary} onChange={(e) => setChangeSummary(e.target.value)} />
      </div>

      {control && (control.baselined || control.candidates.length > 0) && (
        <fieldset className="fieldset-plain mt-3" aria-describedby={`${uid}-cr-hint`}>
          <legend className="font-heading-xs">근거 변경요청{control.required ? " (필수)" : ""}</legend>
          <p id={`${uid}-cr-hint`} className={`hint ${missing ? "text-danger" : ""}`}>
            {control.required
              ? "형상 기준선에 든 문서입니다. 이 문서를 변경사항 세부내역에 넣은 승인된 변경요청을 하나 이상 고르세요(엄격 프로젝트)."
              : control.baselined
                ? "형상 기준선에 든 문서입니다. 유연 프로젝트라 변경요청 없이도 확정할 수 있습니다."
                : "이 버전의 근거가 된 변경요청이 있으면 고르세요. 번호가 제개정 이력의 관련 근거에 들어갑니다."}
          </p>
          {control.candidates.length === 0 ? (
            <p className="hint mb-0">고를 수 있는 승인된 변경요청이 없습니다. 프로젝트 홈의 형상 탭에서 등록하고 결정하세요.</p>
          ) : (
            <div className="stack gap-1">
              {control.candidates.map((c) => (
                <label key={c.crNo} className="row gap-1">
                  <input
                    type="checkbox"
                    checked={crNos.includes(c.crNo)}
                    onChange={(e) => setCrNos(e.target.checked ? [...crNos, c.crNo] : crNos.filter((n) => n !== c.crNo))}
                  />
                  {c.crNo} {c.title} <span className={`badge ${CR_STATUS[c.status].badge}`}>{CR_STATUS[c.status].label}</span>
                  {!c.targetsDocument && <span className="hint">(이 문서는 세부내역에 없음)</span>}
                </label>
              ))}
            </div>
          )}
        </fieldset>
      )}

      <button
        className="btn btn-primary mt-3"
        disabled={busy || !changeSummary || !canConfirm || missing}
        title={canConfirm ? undefined : "버전 확정은 작성자·관리자만 할 수 있습니다"}
        onClick={() => {
          onConfirm(changeSummary, crNos);
          setChangeSummary("");
          setCrNos([]);
        }}
      >
        버전 확정
      </button>
    </div>
  );
}
