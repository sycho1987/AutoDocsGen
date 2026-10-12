import { useId, type ReactNode } from "react";
import { Link } from "react-router-dom";

// 프로젝트 홈·편집기·추적표가 함께 쓰는 "보기 → 편집" 카드 규칙.
//  1) 카드는 처음에 읽기 화면이다. 편집은 카드 제목줄 오른쪽의 [편집] 버튼으로 시작한다.
//  2) 편집 상태에서는 그 카드만 입력 칸이 되고, 카드 아래쪽 [저장]/[취소](또는 [닫기])로 끝낸다.
//  3) 다른 화면으로 가는 버튼은 이름 끝에 → 가 붙은 [… 열기 →]로 편집 버튼과 구분한다.
export function EditCard({
  title,
  hint,
  editing,
  canEdit = true,
  editLabel = "편집",
  editTitle,
  onEdit,
  headerExtra,
  className,
  anchorId,
  children,
}: {
  title: ReactNode;
  hint?: ReactNode;
  editing: boolean;
  canEdit?: boolean;
  editLabel?: string;
  /** 편집 버튼이 막혀 있을 때 마우스를 올리면 보이는 이유 */
  editTitle?: string;
  onEdit?: () => void;
  /** 제목줄의 편집 버튼 앞에 놓는 보조 요소(도움말 버튼 등) */
  headerExtra?: ReactNode;
  className?: string;
  /** 프로젝트 홈의 왼쪽 목록에서 이 카드로 바로 가기 위한 id */
  anchorId?: string;
  children: ReactNode;
}) {
  const id = useId();
  const plain = typeof title === "string" ? title : "";
  return (
    <section id={anchorId} className={`card mb-5 edit-card${editing ? " is-editing" : ""}${className ? ` ${className}` : ""}`} aria-labelledby={id}>
      <div className="row between items-start edit-card-head">
        <h2 id={id} className="mb-0">
          {title}
        </h2>
        <div className="row">
          {headerExtra}
          {editing ? (
            <span className="badge badge-info">편집 중</span>
          ) : (
            onEdit && (
              <button type="button" className="btn btn-secondary" disabled={!canEdit} title={canEdit ? undefined : editTitle} aria-label={plain ? `${plain} ${editLabel}` : undefined} onClick={onEdit}>
                {editLabel}
              </button>
            )
          )}
        </div>
      </div>
      {hint && <p className="hint mt-1 mb-3">{hint}</p>}
      {children}
    </section>
  );
}

/** 편집 상태 카드의 아래쪽 버튼 줄. onSave가 없으면(바로 적용되는 카드) [닫기]만 둔다. */
export function EditFooter({
  onSave,
  onCancel,
  busy,
  saveDisabled,
  saveLabel = "저장",
  cancelLabel,
}: {
  onSave?: () => void;
  onCancel: () => void;
  busy?: boolean;
  saveDisabled?: boolean;
  saveLabel?: string;
  cancelLabel?: string;
}) {
  return (
    <div className="row edit-footer">
      {onSave && (
        <button type="button" className="btn btn-primary" disabled={busy || saveDisabled} onClick={onSave}>
          {saveLabel}
        </button>
      )}
      <button type="button" className="btn btn-ghost" disabled={busy && !!onSave} onClick={onCancel}>
        {cancelLabel ?? (onSave ? "취소" : "닫기")}
      </button>
    </div>
  );
}

/** 다른 화면을 여는 버튼(편집 버튼과 구분하려고 이름 뒤에 →) */
export function OpenLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link className="btn btn-secondary" to={to}>
      {children}
      <span aria-hidden="true"> →</span>
    </Link>
  );
}
