import { useEffect, useId, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";

// 관리자 전용 "관리" 메뉴(KRDS 주 메뉴의 하위 메뉴): 사용자 관리·감사 로그를 한 곳에 모은다.
// 버튼은 aria-expanded로 열림 상태를 알리고, Esc나 바깥 클릭·이동하면 닫힌다(Esc는 버튼으로 포커스를 돌려준다).
const ITEMS = [
  { to: "/admin/users", label: "사용자 관리" },
  { to: "/admin/audit", label: "감사 로그" },
] as const;

export function AdminMenu() {
  const { pathname } = useLocation();
  // 열린 화면의 주소를 기억해 두면, 다른 화면으로 이동했을 때 자동으로 닫힌 상태가 된다(이동 감지용 effect가 필요 없다).
  const [openAt, setOpenAt] = useState<string | null>(null);
  const open = openAt === pathname;
  const setOpen = (next: boolean) => setOpenAt(next ? pathname : null);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const active = pathname.startsWith("/admin");

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpenAt(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenAt(null);
        buttonRef.current?.focus();
      }
    };
    const onFocusOut = (e: FocusEvent) => {
      if (e.relatedTarget && !rootRef.current?.contains(e.relatedTarget as Node)) setOpenAt(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    const root = rootRef.current;
    root?.addEventListener("focusout", onFocusOut);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      root?.removeEventListener("focusout", onFocusOut);
    };
  }, [open]);

  return (
    <div className="app-menu" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className={`app-nav-link app-menu-button${active ? " active" : ""}`}
        aria-expanded={open}
        aria-controls={menuId}
        aria-current={active ? "page" : undefined}
        onClick={() => setOpen(!open)}
      >
        관리
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" className={open ? "flip" : undefined}>
          <path d="M3.5 6l4.5 4.5L12.5 6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <ul id={menuId} className="app-menu-list" aria-label="관리 메뉴">
          {ITEMS.map((i) => (
            <li key={i.to}>
              <Link to={i.to} aria-current={pathname === i.to ? "page" : undefined} className={pathname === i.to ? "active" : undefined}>
                {i.label}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
