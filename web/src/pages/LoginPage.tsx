import { useEffect, useRef, useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { ApiError } from "../api/client";
import { useAuth } from "../auth/useAuth";
import { ContrastToggle } from "../components/ContrastToggle";
import { KrdsField, KrdsPasswordField } from "../components/KrdsField";
import { loginHelp } from "../help/content";
import { HelpPanel } from "../help/HelpPanel";
import { pageTitle } from "../lib/appName";
import { useHelp } from "../help/useHelp";

// KRDS 서비스 패턴 "로그인"을 따른다.
//  - 레이블이 있는 입력, 필수 표시, 비밀번호 보기/가리기, autocomplete 지정(브라우저·비밀번호 관리자 지원)
//  - 오류는 (1) 폼 위 요약 알림(role=alert, 포커스 이동)과 (2) 해당 필드 아래 오류 hint 로 알린다. 무엇이 문제이고 어떻게 하면 되는지 적는다.
//  - 건너뛰기 링크, 제목 계층(h1), 키보드(Enter)로 제출, 제출 중 중복 클릭 방지
const GENERIC_ERROR = "이메일 또는 비밀번호가 올바르지 않습니다. 입력한 내용을 확인한 뒤 다시 시도해 주세요.";

export function LoginPage() {
  const { user, loading, login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [alert, setAlert] = useState<{ title: string; text: string } | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [submitting, setSubmitting] = useState(false);
  const alertRef = useRef<HTMLDivElement>(null);
  useHelp(loginHelp);
  useEffect(() => {
    document.title = pageTitle("로그인");
  }, []);

  if (!loading && user) return <Navigate to="/" replace />;

  function fail(title: string, text: string, fields: typeof fieldErrors = {}) {
    setAlert({ title, text });
    setFieldErrors(fields);
    // 스크린리더와 키보드 사용자가 오류를 바로 알 수 있게 요약 알림으로 포커스를 옮긴다.
    queueMicrotask(() => alertRef.current?.focus());
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setAlert(null);
    const missing: typeof fieldErrors = {};
    if (!email.trim()) missing.email = "이메일을 입력해 주세요.";
    else if (!/^\S+@\S+\.\S+$/.test(email.trim())) missing.email = "이메일 형식으로 입력해 주세요. 예: name@example.com";
    if (!password) missing.password = "비밀번호를 입력해 주세요.";
    if (Object.keys(missing).length) {
      fail("입력한 내용을 확인해 주세요.", "아래 표시된 항목을 고친 뒤 다시 로그인해 주세요.", missing);
      return;
    }
    setFieldErrors({});
    setSubmitting(true);
    try {
      await login(email.trim(), password);
      navigate("/");
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) fail("로그인할 수 없습니다.", err.detail ?? "로그인 실패가 반복되어 계정이 잠겼습니다. 잠시 뒤에 다시 시도하거나 관리자에게 문의하세요.");
      else if (err instanceof ApiError && err.status === 403) fail("로그인할 수 없습니다.", err.detail ?? "비활성화된 계정입니다. 관리자에게 문의하세요.");
      else if (err instanceof ApiError && err.status === 401) fail("로그인하지 못했습니다.", GENERIC_ERROR, { password: "비밀번호를 다시 확인해 주세요." });
      else fail("로그인하지 못했습니다.", "서버에 연결하지 못했습니다. 잠시 뒤에 다시 시도해 주세요. 문제가 계속되면 관리자에게 문의하세요.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="krds-scope krds-login-page">
      <a className="krds-skip-link" href="#login-main">
        본문 바로가기
      </a>
      <main id="login-main" className="krds-login-main" tabIndex={-1}>
        <div className="krds-login-card">
          <div className="krds-login-brand">
            <img src="/dapa-logo-horizontal.png" alt="방위사업청" />
            <span className="brand-divider" aria-hidden="true" />
            <img src="/add-logo-horizontal.png" alt="국방과학연구소" />
          </div>
          <div>
            <h1 className="krds-login-title">로그인</h1>
            <p className="krds-login-sub">무기체계 소프트웨어 개발 기술문서 자동생성/버전관리 시스템</p>
          </div>

          {alert && (
            <div className="krds-alert" role="alert" tabIndex={-1} ref={alertRef}>
              <div>
                <p className="krds-alert-title">{alert.title}</p>
                <p className="krds-alert-text">{alert.text}</p>
              </div>
            </div>
          )}

          <form onSubmit={onSubmit} noValidate aria-label="로그인" style={{ display: "flex", flexDirection: "column", gap: "2.4rem" }}>
            <KrdsField
              label="이메일"
              type="email"
              name="email"
              autoComplete="username"
              inputMode="email"
              autoCapitalize="none"
              spellCheck={false}
              required
              value={email}
              placeholder="name@example.com"
              onChange={(e) => setEmail(e.target.value)}
              error={fieldErrors.email}
            />
            <KrdsPasswordField
              label="비밀번호"
              name="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              error={fieldErrors.password}
            />
            <button className="krds-btn primary" type="submit" disabled={submitting} aria-busy={submitting}>
              {submitting ? "로그인 중..." : "로그인"}
            </button>
          </form>
          <p className="krds-hint" style={{ textAlign: "center" }}>
            계정이 없거나 비밀번호를 잊으셨다면 관리자에게 문의해 주세요.
          </p>
        </div>
      </main>
      <footer className="krds-login-footer">
        <ContrastToggle />
        <p style={{ marginTop: "1.2rem" }}>방위사업청 · 국방과학연구소</p>
      </footer>
      <HelpPanel />
    </div>
  );
}
