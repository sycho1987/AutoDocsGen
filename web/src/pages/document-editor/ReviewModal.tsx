import type { CheckResult, ControlLevel, DocumentVersion, ReviewWorkflowState } from "../../api/types";
import { Modal } from "../../components/Modal";
import { ChecksPanel } from "./ChecksPanel";
import { VersionPanel } from "./VersionPanel";

// 프로토타입 단계라 다단계 검토(검토의뢰/관련기관검토/검토회의/결과반영)는 아직 두지 않고 "작성 -> 승인"만 다룬다.
const REVIEW_SEQUENCE = ["DRAFTING", "APPROVED"] as const;

// "제개정 · 검토 관리" 창: 버전 확정, 작성 규칙 점검, 검토·승인.
// 점검 오류가 있으면 엄격 프로젝트는 관리자만 사유를 남기고 예외 승인, 유연 프로젝트는 오류를 확인한 뒤 승인 권한자가 승인한다.
export function ReviewModal({
  documentId,
  versions,
  latestVersion,
  workflow,
  checks,
  busy,
  isAdmin,
  controlLevel,
  can,
  overrideReason,
  onOverrideReasonChange,
  onConfirmVersion,
  onAdvance,
  onSelectChapter,
  onClose,
}: {
  documentId?: string;
  versions: DocumentVersion[] | null;
  latestVersion: DocumentVersion | null;
  workflow: ReviewWorkflowState | null;
  checks: CheckResult | null;
  busy: boolean;
  isAdmin: boolean;
  controlLevel: ControlLevel;
  can: (capability: "VERSION_CONFIRM" | "APPROVE") => boolean;
  overrideReason: string;
  onOverrideReasonChange: (value: string) => void;
  onConfirmVersion: (changeSummary: string, changeRequestNos: string[]) => void;
  onAdvance: (toState: string, reason?: string, acknowledgeChecks?: boolean) => void;
  onSelectChapter: (chapterNo: string) => void;
  onClose: () => void;
}) {
  const currentIndex = workflow ? REVIEW_SEQUENCE.indexOf(workflow.state as (typeof REVIEW_SEQUENCE)[number]) : -1;
  const blockedByChecks = checks?.mode === "VERSION" && (checks?.summary.errors ?? 0) > 0;
  const nextState = currentIndex >= 0 && currentIndex < REVIEW_SEQUENCE.length - 1 ? REVIEW_SEQUENCE[currentIndex + 1] : null;

  return (
    <Modal title="제개정 · 검토 관리" onClose={onClose} panelStyle={{ width: "min(60rem, 100%)", height: "auto", maxHeight: "90vh", overflowY: "auto" }}>
      <div className="stack">
        <VersionPanel documentId={documentId} versions={versions} onConfirm={onConfirmVersion} busy={busy} canConfirm={can("VERSION_CONFIRM")} />

        <div className="card">
          <h2>작성 규칙 점검</h2>
          <ChecksPanel result={checks} onSelectChapter={onSelectChapter} />
        </div>

        {workflow && latestVersion && (
          <div className="card">
            <h2>검토·승인</h2>

            <div className="stepper mb-3">
              {REVIEW_SEQUENCE.map((s, i) => (
                <span key={s} className={`step ${i < currentIndex ? "done" : i === currentIndex ? "current" : ""}`}>
                  {s}
                </span>
              ))}
            </div>
            {nextState && !blockedByChecks && (
              <div className="row">
                <button className="btn btn-primary" disabled={busy || !can("APPROVE")} title={can("APPROVE") ? undefined : "승인은 승인자·관리자만 할 수 있습니다"} onClick={() => onAdvance(nextState)}>
                  승인
                </button>
              </div>
            )}
            {nextState && blockedByChecks && controlLevel === "FLEXIBLE" && (
              <div className="stack gap-1">
                <span className="hint text-warning">
                  점검 오류 {checks?.summary.errors}건이 있습니다. 유연 프로젝트이므로 내용을 확인한 뒤 승인할 수 있습니다(승인 기록에 남습니다).
                </span>
                <div className="row">
                  <button
                    className="btn btn-primary"
                    disabled={busy || !can("APPROVE")}
                    title={can("APPROVE") ? undefined : "승인은 승인자·관리자만 할 수 있습니다"}
                    onClick={() => onAdvance(nextState, undefined, true)}
                  >
                    오류 확인 후 승인
                  </button>
                </div>
              </div>
            )}
            {nextState && blockedByChecks && controlLevel !== "FLEXIBLE" && (
              <div className="stack gap-1">
                <span className="hint text-danger">
                  점검 오류 {checks?.summary.errors}건이 있어 승인할 수 없습니다. 오류를 해결하세요.
                  {isAdmin ? " 사업관리부서와 협의된 경우에 한해 관리자는 사유를 남기고 예외 승인할 수 있습니다." : ""}
                </span>
                {isAdmin && (
                  <div className="row gap-1">
                    <input
                      className="input flex-1"
                      aria-label="예외 승인 사유 (필수)"
                      placeholder="예외 승인 사유 (필수)"
                      value={overrideReason}
                      onChange={(e) => onOverrideReasonChange(e.target.value)}
                    />
                    <button className="btn btn-danger" disabled={busy || !overrideReason.trim()} onClick={() => onAdvance(nextState, overrideReason.trim())}>
                      예외 승인
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
