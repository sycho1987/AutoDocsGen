import { useEffect, useRef, useState } from "react";
import { Link, Outlet, Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../auth/useAuth";
import { ChangePasswordModal } from "./ChangePasswordModal";
import { HelpPanel } from "../help/HelpPanel";
import { APP_NAME, pageTitle } from "../lib/appName";
import { AdminMenu } from "./AdminMenu";
import { ContrastToggle } from "./ContrastToggle";
import { AccountMenu } from "./AccountMenu";
import { setFindTerm, useFindHighlight } from "../lib/findHighlight";

// 화면(주소)별 문서 제목 — 스크린리더와 브라우저 탭에서 어디인지 알 수 있게 한다(KRDS: 페이지마다 고유한 제목).
const TITLES: [RegExp, string][] = [
  [/^\/projects\/new$/, "새 프로젝트"],
  [/^\/projects\/[^/]+\/requirements$/, "요구사항"],
  [/^\/projects\/[^/]+\/documents\/[^/]+$/, "문서 편집기"],
  [/^\/projects\/[^/]+$/, "프로젝트"],
  [/^\/admin\/users$/, "사용자 관리"],
  [/^\/admin\/audit$/, "감사 로그"],
  [/^\/admin\/llm$/, "LLM 설정"],
  [/^\/$/, "프로젝트 목록"],
];

export function AppShell() {
  const { user, loading, logout } = useAuth();
  const [accountOpen, setAccountOpen] = useState(false);
  const { pathname, search } = useLocation();
  // 프로젝트 목록·새 프로젝트·프로젝트 안의 모든 화면은 "프로젝트" 메뉴에 속한다.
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
      {/* KRDS 헤더(_header.scss)의 로고·서비스 이름과 동작 버튼(btn-navi) 사이에 주 메뉴(_main_menu.scss)를 둔 한 줄 구성(공식은 주 메뉴가 아래 줄) */}
      <header className="app-header">
        <div className="header-container">
          <Link to="/" className="header-branding no-underline">
            <img src="/dapa-logo-horizontal.png" alt="방위사업청" className="h-2-8rem" />
            <span className="brand-divider" />
            <img src="/add-logo-horizontal.png" alt="국방과학연구소" className="h-2-8rem" />
            <span className="brand-divider" />
            <span className="brand">
              <small>무기체계 소프트웨어 개발 기술문서 자동생성/버전관리 시스템</small>
            </span>
          </Link>
          <div className="header-menus">
            <nav className="main-menu" aria-label="주 메뉴">
              <ul className="gnb-menu">
                <li>
                  <Link to="/" className={`btn-navi project${inProjects ? " selected" : ""}`} aria-current={inProjects ? "page" : undefined}>
                    프로젝트
                  </Link>
                </li>
                {user.role === "ADMIN" && (
                  <li>
                    <AdminMenu />
                  </li>
                )}
              </ul>
            </nav>
            <div className="header-actions">
              <ContrastToggle />
              <AccountMenu name={displayName} email={user.email} mustChangePassword={!!user.mustChangePassword} onEdit={() => setAccountOpen(true)} onLogout={logout} />
            </div>
          </div>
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
