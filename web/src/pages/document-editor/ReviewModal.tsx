import type { CheckResult, DocumentVersion } from "../../api/types";
import { Modal } from "../../components/Modal";
import { ChecksPanel } from "./ChecksPanel";
import { VersionPanel } from "./VersionPanel";

// "제개정 관리" 창: 버전 확정(개정이력)과 작성 규칙 점검. 승인 절차는 없다(확정한 버전이 곧 개정본, 2026-11-26 결정).
export function ReviewModal({
  documentId,
  versions,
  checks,
  busy,
  canConfirm,
  onConfirmVersion,
  onSelectChapter,
  onClose,
}: {
  documentId: string;
  versions: DocumentVersion[] | null;
  checks: CheckResult | null;
  busy: boolean;
  canConfirm: boolean;
  onConfirmVersion: (changeSummary: string) => void;
  onSelectChapter: (chapterNo: string) => void;
  onClose: () => void;
}) {
  return (
    <Modal title="제개정 관리" onClose={onClose} panelStyle={{ width: "min(60rem, 100%)", height: "auto", maxHeight: "90vh", overflowY: "auto" }}>
      <div className="stack">
        <VersionPanel documentId={documentId} versions={versions} onConfirm={onConfirmVersion} busy={busy} canConfirm={canConfirm} />

        <div className="card">
          <h2>작성 규칙 점검</h2>
          <p className="hint">오류는 고쳐야 할 것, 경고는 확인할 것입니다. 점검 결과가 확정을 막지는 않습니다.</p>
          <ChecksPanel result={checks} onSelectChapter={onSelectChapter} />
        </div>
      </div>
    </Modal>
  );
}
