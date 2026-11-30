import { useEffect, useRef, useState } from "react";
import { Link, Outlet, Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../auth/useAuth";
import { ChangePasswordModal } from "./ChangePasswordModal";
import { HelpPanel } from "../help/HelpPanel";
import { APP_NAME, pageTitle } from "../lib/appName";
import { AdminMenu } from "./AdminMenu";
import { ContrastToggle } from "./ContrastToggle";
import { setFindTerm, useFindHighlight } from "../lib/findHighlight";

// 화면(주소)별 문서 제목 — 스크린리더와 브라우저 탭에서 어디인지 알 수 있게 한다(KRDS: 페이지마다 고유한 제목).
const TITLES: [RegExp, string][] = [
  [/^\/projects\/new$/, "새 프로젝트"],
  [/^\/projects\/[^/]+\/requirements$/, "요구사항"],
  [/^\/projects\/[^/]+\/documents\/[^/]+$/, "문서 편집기"],
  [/^\/projects\/[^/]+$/, "프로젝트"],
  [/^\/admin\/users$/, "사용자 관리"],
  [/^\/admin\/audit$/, "감사 로그"],
  [/^\/$/, "프로젝트 목록"],
];

export function AppShell() {
  const { user, loading, logout } = useAuth();
  const [accountOpen, setAccountOpen] = useState(false);
  const { pathname, search } = useLocation();
  // 프로젝트 목록·새 프로젝트·프로젝트 안의 모든 화면은 "프로젝트 목록" 메뉴에 속한다.
  const inProjects = pathname === "/" || pathname.startsWith("/projects") || pathname === "/new";
  const displayName = user?.name?.trim() || user?.email || "";
  const mainRef = useRef<HTMLElement>(null);
  const first = useRef(true);

  // 화면이 바뀔 때: 제목을 갱신하고, 키보드·스크린리더 사용자가 새 내용을 바로 읽을 수 있게 본문으로 포커스를 옮긴다.
  useEffect(() => {
    const title = TITLES.find(([re]) => re.test(pathname))?.[1];
    document.title = pageTitle(title);
    if (first.current) {
      first.current = false;
      return;
    }
    mainRef.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [pathname]);

  // 찾은 글자 강조(lib/findHighlight.ts): 주소의 ?find=가 정하고(찾기 결과로 온 경우), 화면을 옮기면 그 주소 기준으로 다시 정한다.
  useEffect(() => {
    setFindTerm(new URLSearchParams(search).get("find") ?? "");
  }, [pathname, search]);
  useFindHighlight(mainRef, !loading && !!user);

  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;

  return (
    <div className="app-shell">
      <a className="krds-skip-link" href="#main-content">
        본문 바로가기
      </a>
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
          <Link to="/" className={`app-nav-link${inProjects ? " active" : ""}`} aria-current={inProjects ? "page" : undefined}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                fillRule="evenodd"
                clipRule="evenodd"
                d="M3 10.5L12 3L21 10.5V19.5C21 20.3284 20.3284 21 19.5 21H14.25V16.5C14.25 15.6716 13.5784 15 12.75 15H11.25C10.4216 15 9.75 15.6716 9.75 16.5V21H4.5C3.67157 21 3 20.3284 3 19.5V10.5Z"
                fill="currentColor"
              />
            </svg>
            프로젝트 목록
          </Link>
          {user.role === "ADMIN" && <AdminMenu />}
        </nav>
        <div className="row">
          <ContrastToggle />
          <span title={user.email}>{displayName}</span>
          <button
            className="btn btn-tertiary"
            onClick={() => setAccountOpen(true)}
            title={user.mustChangePassword ? "비밀번호를 바꿔 주세요" : "이름·소속·부서·직책과 비밀번호를 고칩니다"}
            aria-label={`내 정보 수정${user.mustChangePassword ? " (비밀번호 변경 필요)" : ""}`}
          >
            내 정보 수정
            {user.mustChangePassword && <span className="text-danger" aria-hidden="true"> ●</span>}
          </button>
          <button className="btn btn-tertiary" onClick={logout}>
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
      <main className="app-main" id="main-content" tabIndex={-1} ref={mainRef}>
        <Outlet />
      </main>
      <footer className="app-footer">
        <div className="row">
          <span>방위사업청 · 국방과학연구소 — 무기체계 소프트웨어 개발 기술문서 자동생성/버전관리 시스템</span>
          <span>{APP_NAME}</span>
        </div>
      </footer>
      <HelpPanel />
      {accountOpen && <ChangePasswordModal onClose={() => setAccountOpen(false)} />}
    </div>
  );
}
