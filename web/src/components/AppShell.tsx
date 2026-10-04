import { Link, NavLink, Outlet, Navigate } from "react-router-dom";
import { useAuth } from "../auth/useAuth";

export function AppShell() {
  const { user, loading, logout } = useAuth();

  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="row gap-3">
          <Link to="/" className="row no-underline gap-3">
            <img src="/dapa-logo-horizontal.png" alt="방위사업청" className="h-2-8rem" />
            <span className="brand-divider" />
            <img src="/add-logo-horizontal.png" alt="국방과학연구소" className="h-2-8rem" />
            <span className="brand-divider" />
            <span className="brand">
              <small>무기체계 소프트웨어 개발 기술문서 자동생성/버전관리 시스템</small>
            </span>
          </Link>
        </div>
        <nav className="app-nav" aria-label="주 메뉴">
          <NavLink to="/" end className={({ isActive }) => `app-nav-link${isActive ? " active" : ""}`}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                fillRule="evenodd"
                clipRule="evenodd"
                d="M3 10.5L12 3L21 10.5V19.5C21 20.3284 20.3284 21 19.5 21H14.25V16.5C14.25 15.6716 13.5784 15 12.75 15H11.25C10.4216 15 9.75 15.6716 9.75 16.5V21H4.5C3.67157 21 3 20.3284 3 19.5V10.5Z"
                fill="currentColor"
              />
            </svg>
            프로젝트 목록
          </NavLink>
        </nav>
        <div className="row">
          <span className="text-muted font-body-sm">{user.email}</span>
          <button className="btn btn-secondary" onClick={logout}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M6.5 2H3.8A1.3 1.3 0 0 0 2.5 3.3v9.4A1.3 1.3 0 0 0 3.8 14H6.5"
                stroke="currentColor"
                strokeWidth="1.3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M9.8 11 13 8l-3.2-3M13 8H6"
                stroke="currentColor"
                strokeWidth="1.3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            로그아웃
          </button>
        </div>
      </header>
      <main className="app-main">
        <Outlet />
      </main>
    </div>
  );
}
