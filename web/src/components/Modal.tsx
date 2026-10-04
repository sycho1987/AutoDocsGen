import { useEffect, useId, useRef, type CSSProperties, type ReactNode } from "react";

// 오버레이 클릭 또는 Esc로 닫히는 공통 모달. panelStyle로 크기를 지정하고, 지정하지 않으면 .modal-panel 기본 크기를 쓴다.
// 접근성(KRDS 모달): role=dialog + aria-modal + 제목 연결, 열릴 때 안으로 포커스를 옮기고 Tab이 안에서만 돌며, 닫으면 열기 전 위치로 포커스를 돌려준다.
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// 열려 있는 모달들(겹쳐 열릴 수 있다). 맨 위의 모달만 Esc·Tab을 처리한다.
const openModals: symbol[] = [];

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
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const me = Symbol("modal");
    openModals.push(me);
    const opener = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    // 처음 포커스: 입력 칸이 있으면 첫 입력, 없으면 패널 자체
    (panel?.querySelector<HTMLElement>("input, select, textarea") ?? panel)?.focus();
    function onKeyDown(e: KeyboardEvent) {
      if (openModals[openModals.length - 1] !== me) return;
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key !== "Tab" || !panel) return;
      const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      openModals.splice(openModals.indexOf(me), 1);
      opener?.focus?.();
    };
    // 모달은 열려 있는 동안 한 번만 설정한다(onClose 변경으로 포커스가 다시 이동하지 않게).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-panel" style={panelStyle} ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <div className="row between" style={{ marginBottom: headerGap }}>
          <strong className="modal-title" id={titleId}>
            {title}
          </strong>
          <button className="btn btn-secondary" onClick={onClose}>
            닫기
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
