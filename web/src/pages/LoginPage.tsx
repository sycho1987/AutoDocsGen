import { useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { useAuth } from "../auth/useAuth";
import { ApiError } from "../api/client";

export function LoginPage() {
  const { user, loading, login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("dev@autodocsgen.local");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!loading && user) return <Navigate to="/" replace />;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(email, password);
      navigate("/");
    } catch (err) {
      setError(err instanceof ApiError ? err.detail ?? err.message : "로그인에 실패했습니다.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="login-page">
      <form onSubmit={onSubmit} className="card stack w-36rem">
        <div className="stack items-center text-center">
          <div className="row justify-center gap-3">
            <img src="/dapa-logo-horizontal.png" alt="방위사업청" className="h-3-6rem" />
            <span className="brand-divider h-3-6rem" />
            <img src="/add-logo-horizontal.png" alt="국방과학연구소" className="h-3-6rem" />
          </div>
          <div>
            <p className="font-heading-xs text-default">
              무기체계 소프트웨어 개발 기술문서 자동생성/버전관리 시스템
            </p>
          </div>
        </div>
        {error && <div className="banner banner-danger">{error}</div>}
        <div className="field">
          <label htmlFor="email">이메일</label>
          <input
            id="email"
            className="input"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </div>
        <div className="field">
          <label htmlFor="password">비밀번호</label>
          <input
            id="password"
            className="input"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          <span className="hint">개발용 시드 계정: dev@autodocsgen.local / dev1234</span>
        </div>
        <button className="btn btn-primary" type="submit" disabled={submitting}>
          {submitting ? "로그인 중..." : "로그인"}
        </button>
      </form>
    </div>
  );
}
