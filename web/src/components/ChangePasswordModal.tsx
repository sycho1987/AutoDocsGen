import { useState, type FormEvent } from "react";
import { api, ApiError, setToken } from "../api/client";
import { useAuth } from "../auth/useAuth";
import { KrdsField, KrdsPasswordField } from "./KrdsField";
import { Modal } from "./Modal";

export const MIN_PASSWORD_LENGTH = 8;

// 내 정보: 이름·소속·부서·직책/직급. 문서 서명란(작성자·검토자·승인자)에 이 값이 쓰인다. 이메일·역할은 관리자가 바꾼다.
function ProfileForm() {
  const { user, refreshUser } = useAuth();
  const [form, setForm] = useState({ name: user?.name ?? "", affiliation: user?.affiliation ?? "", department: user?.department ?? "", jobTitle: user?.jobTitle ?? "" });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const changed = form.name !== (user?.name ?? "") || form.affiliation !== (user?.affiliation ?? "") || form.department !== (user?.department ?? "") || form.jobTitle !== (user?.jobTitle ?? "");

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) {
      setMessage({ ok: false, text: "이름을 입력해 주세요." });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      await api.patch("/auth/me", form);
      await refreshUser();
      setMessage({ ok: true, text: "내 정보를 저장했습니다." });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof ApiError ? err.detail ?? err.message : "저장하지 못했습니다." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} noValidate aria-label="내 정보" style={{ display: "flex", flexDirection: "column", gap: "2rem" }}>
      <h3 style={{ font: "var(--font-heading-xsmall)", margin: 0 }}>내 정보</h3>
      <KrdsField label="이름" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} error={message && !message.ok && !form.name.trim() ? message.text : undefined} autoComplete="name" />
      <KrdsField label="소속" value={form.affiliation} onChange={(e) => setForm({ ...form, affiliation: e.target.value })} hint="기관 또는 업체 이름. 예: 방위사업청, (주)OO전자" autoComplete="organization" />
      <KrdsField label="부서" value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} hint="예: 사업관리팀" autoComplete="organization-title" />
      <KrdsField label="직책/직급" value={form.jobTitle} onChange={(e) => setForm({ ...form, jobTitle: e.target.value })} hint="예: 책임연구원, 사무관" />
      {message && (
        <div className={`krds-alert${message.ok ? " info" : ""}`} role={message.ok ? "status" : "alert"}>
          <div>
            <p className="krds-alert-title">{message.text}</p>
          </div>
        </div>
      )}
      <button className="krds-btn secondary" type="submit" disabled={busy || !changed} aria-busy={busy}>
        {busy ? "저장 중..." : "내 정보 저장"}
      </button>
    </form>
  );
}

// 본인 비밀번호 변경(KRDS 입력 필드·버튼·오류 안내). 현재 비밀번호를 다시 확인하고 새 비밀번호는 8자 이상.
export function ChangePasswordModal({ onClose }: { onClose: () => void }) {
  const { user, refreshUser } = useAuth();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [done, setDone] = useState(false);

  const errors = {
    current: touched && !current ? "현재 비밀번호를 입력해 주세요." : (serverError && /현재 비밀번호/.test(serverError) ? serverError : undefined),
    next: touched && next.length < MIN_PASSWORD_LENGTH ? `새 비밀번호는 ${MIN_PASSWORD_LENGTH}자 이상 입력해 주세요.` : touched && next && next === current ? "새 비밀번호는 현재 비밀번호와 달라야 합니다." : undefined,
    confirm: touched && confirm !== next ? "새 비밀번호와 같게 입력해 주세요." : undefined,
  };
  const hasError = Boolean(errors.current || errors.next || errors.confirm);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    setServerError(null);
    if (!current || next.length < MIN_PASSWORD_LENGTH || next === current || confirm !== next) return;
    setBusy(true);
    try {
      // 비밀번호를 바꾸면 이전 로그인이 모두 끊기므로, 응답의 새 토큰으로 이어서 쓴다.
      const res = await api.post<{ accessToken: string }>("/auth/change-password", { currentPassword: current, newPassword: next });
      setToken(res.accessToken);
      await refreshUser();
      setDone(true);
    } catch (err) {
      setServerError(err instanceof ApiError ? err.detail ?? err.message : "비밀번호를 바꾸지 못했습니다. 잠시 뒤에 다시 시도해 주세요.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="내 정보 수정" onClose={onClose} panelStyle={{ width: "min(64rem, 100%)", height: "auto", maxHeight: "92vh", overflowY: "auto" }}>
      <div className="krds-scope" style={{ display: "flex", flexDirection: "column", gap: "2rem" }}>
        <p className="krds-hint">
          {user?.name ? `${user.name} · ` : ""}
          {user?.email}
        </p>
        {user?.mustChangePassword && !done && (
          <div className="krds-alert info" role="status">
            <div>
              <p className="krds-alert-title">비밀번호를 바꿔 주세요.</p>
              <p className="krds-alert-text">관리자가 정해 준 비밀번호이거나 개발용 기본 비밀번호를 쓰고 있습니다.</p>
            </div>
          </div>
        )}
        <ProfileForm />
        <hr style={{ border: 0, borderTop: ".1rem solid var(--color-divider)", margin: 0, width: "100%" }} />
        <h3 style={{ font: "var(--font-heading-xsmall)", margin: 0 }}>비밀번호 변경</h3>
        {done ? (
          <div className="krds-alert info" role="status">
            <div>
              <p className="krds-alert-title">비밀번호를 바꿨습니다.</p>
              <p className="krds-alert-text">다른 기기에서 로그인한 상태는 모두 해제되었습니다.</p>
            </div>
          </div>
        ) : (
          <form onSubmit={submit} noValidate aria-label="비밀번호 변경" style={{ display: "flex", flexDirection: "column", gap: "2rem" }}>
            {serverError && !errors.current && (
              <div className="krds-alert" role="alert">
                <div>
                  <p className="krds-alert-title">비밀번호를 바꾸지 못했습니다.</p>
                  <p className="krds-alert-text">{serverError}</p>
                </div>
              </div>
            )}
            <KrdsPasswordField label="현재 비밀번호" name="current-password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} error={errors.current} />
            <KrdsPasswordField
              label="새 비밀번호"
              name="new-password"
              autoComplete="new-password"
              required
              value={next}
              onChange={(e) => setNext(e.target.value)}
              hint={`${MIN_PASSWORD_LENGTH}자 이상 입력해 주세요. 현재 비밀번호와 달라야 합니다.`}
              error={errors.next}
            />
            <KrdsPasswordField label="새 비밀번호 확인" name="confirm-password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} error={errors.confirm} />
            <button className="krds-btn primary" type="submit" disabled={busy} aria-busy={busy}>
              {busy ? "변경 중..." : "비밀번호 변경"}
            </button>
            {touched && hasError && <p className="sr-only" role="status">입력한 내용에 확인이 필요한 항목이 있습니다.</p>}
          </form>
        )}
      </div>
    </Modal>
  );
}
