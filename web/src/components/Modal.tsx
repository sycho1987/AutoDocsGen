import type { CSSProperties, ReactNode } from "react";

// 오버레이 클릭으로 닫히는 공통 모달. panelStyle로 크기를 지정하고, 지정하지 않으면 .modal-panel 기본 크기를 쓴다.
export function Modal({
  title,
  onClose,
  panelStyle,
  headerGap = "var(--space-3)",
  children,
}: {
  title: string;
  onClose: () => void;
  panelStyle?: CSSProperties;
  headerGap?: string;
  children: ReactNode;
}) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-panel" style={panelStyle} onClick={(e) => e.stopPropagation()}>
        <div className="row between" style={{ marginBottom: headerGap }}>
          <strong className="modal-title">{title}</strong>
          <button className="btn btn-secondary" onClick={onClose}>
            닫기
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
