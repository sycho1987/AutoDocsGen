import type { ProjectDocument } from "../../api/types";
import { docLabel, type useRequirementSync } from "../../lib/useRequirementSync";

/** 문서 탭 위의 안내: 반영하지 못한 문서와 [다시 반영] */
export function RequirementSyncNotice({ sync, documents, canEdit }: { sync: ReturnType<typeof useRequirementSync>; documents: ProjectDocument[] | null; canEdit: boolean }) {
  const { failures, busy, message, retry } = sync;
  if (failures.length === 0 && !message) return null;
  return (
    <div className="mb-3">
      {failures.length > 0 && (
        <div role="alert" className="banner banner-warning">
          <p className="mb-2">
            <strong>자료 반영 실패</strong> — 요구사항·설계·시험 자료를 이 문서에 반영하지 못했습니다: {failures.map((f) => docLabel(f, documents)).join(", ")}.
            이 문서들은 반영 전 내용 그대로입니다.
          </p>
          {canEdit ? (
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void retry()}>
              {busy ? "다시 반영하는 중..." : "다시 반영"}
            </button>
          ) : (
            <p className="hint mb-0">편집 권한이 있는 참여자가 다시 반영할 수 있습니다.</p>
          )}
        </div>
      )}
      {message && (
        <p role="status" className={message.ok ? "hint mt-2" : "text-danger mt-2"}>
          {message.text}
        </p>
      )}
    </div>
  );
}
