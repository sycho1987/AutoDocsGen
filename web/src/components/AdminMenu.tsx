import { Link } from "react-router-dom";
import { useDropdown } from "../lib/useDropdown";

// 관리자 전용 "관리" 메뉴(KRDS 주 메뉴의 대메뉴 + 공식 드롭다운): 사용자 관리·감사 로그를 한 곳에 모은다.
const ITEMS = [
  { to: "/admin/users", label: "사용자 관리" },
  { to: "/admin/audit", label: "감사 로그" },
] as const;

export function AdminMenu() {
  const { open, setOpen, rootRef, buttonRef, menuId, pathname } = useDropdown();
  const active = pathname.startsWith("/admin");

  return (
    <div className="krds-drop-wrap drop-left" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className={`gnb-main-trigger${active ? " selected" : ""}${open ? " active" : ""}`}
        aria-expanded={open}
        aria-controls={menuId}
        aria-current={active ? "page" : undefined}
        onClick={() => setOpen(!open)}
      >
        관리
      </button>
      {open && (
        <div className="drop-menu">
          <ul id={menuId} className="drop-list" aria-label="관리 메뉴">
            {ITEMS.map((i) => (
              <li key={i.to}>
                <Link to={i.to} aria-current={pathname === i.to ? "page" : undefined} className={`item-link${pathname === i.to ? " active" : ""}`}>
                  {i.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
