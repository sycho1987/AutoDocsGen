import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { api } from "../api/client";
import type { ManagedUser, UserRole } from "../api/types";
import { useAuth } from "../auth/useAuth";
import { ChangePasswordModal, MIN_PASSWORD_LENGTH } from "../components/ChangePasswordModal";
import { KrdsPasswordField } from "../components/KrdsField";
import { Modal } from "../components/Modal";
import { usersHelp } from "../help/content";
import { useHelp } from "../help/useHelp";
import { RolePermissionTable } from "../components/RolePermissionTable";
import { ROLE_LABELS, ROLES } from "../lib/roles";
import { usePageActions } from "../lib/usePageActions";


// 사용자 관리(관리자 전용): 추가, 이름·이메일·역할 수정, 비활성화/활성화, 비밀번호 초기화.
// 삭제 대신 비활성화를 쓴다 — 작성 이력과 감사 기록의 사용자를 지키기 위해서다.
export function UsersPage() {
  const { user: me } = useAuth();
  useHelp(usersHelp);
  const { busy, notice, setNotice, run } = usePageActions();
  const [users, setUsers] = useState<ManagedUser[] | null>(null);
  const [editing, setEditing] = useState<{ id: string; name: string; email: string; affiliation: string; department: string; jobTitle: string } | null>(null);
  const [selfEditing, setSelfEditing] = useState(false);
  // 비밀번호 초기화 창: 관리자가 임시 비밀번호를 정하거나(8자 이상) 비워 두면 서버가 만든다.
  const [resetting, setResetting] = useState<{ user: ManagedUser; password: string; touched: boolean } | null>(null);
  const [draft, setDraft] = useState({ name: "", email: "", role: "AUTHOR" as UserRole, password: "", affiliation: "", department: "", jobTitle: "" });

  async function reload() {
    setUsers(await api.get<ManagedUser[]>("/users"));
  }
  useEffect(() => {
    if (me?.role === "ADMIN") void reload().catch(() => setNotice("사용자 목록을 불러오지 못했습니다."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.role]);

  if (me && me.role !== "ADMIN") return <Navigate to="/" replace />;

  const draftProblem = draft.password && draft.password.length < MIN_PASSWORD_LENGTH ? `비밀번호는 ${MIN_PASSWORD_LENGTH}자 이상이어야 합니다.` : null;

  function addUser() {
    return run(async () => {
      await api.post("/users", { ...draft, name: draft.name.trim(), email: draft.email.trim() });
      setDraft({ name: "", email: "", role: "AUTHOR", password: "", affiliation: "", department: "", jobTitle: "" });
      await reload();
      setNotice("사용자를 추가했습니다. 첫 로그인 뒤 비밀번호를 바꾸도록 안내됩니다.");
    });
  }

  function patchUser(id: string, patch: Partial<Pick<ManagedUser, "name" | "email" | "role" | "active" | "affiliation" | "department" | "jobTitle">> & { unlock?: boolean }, message: string) {
    return run(async () => {
      await api.patch(`/users/${id}`, patch);
      await reload();
      setNotice(message);
    });
  }

  const resetTooShort = !!resetting && resetting.password.length > 0 && resetting.password.length < MIN_PASSWORD_LENGTH;

  function resetPassword() {
    if (!resetting) return;
    if (resetTooShort) return setResetting({ ...resetting, touched: true });
    const { user: u, password } = resetting;
    return run(async () => {
      const { temporaryPassword } = await api.post<{ temporaryPassword: string }>(`/users/${u.id}/reset-password`, password ? { password } : {});
      setResetting(null);
      // 임시 비밀번호는 다시 볼 수 없으므로 목록 새로고침이 실패해도 보이게 둔다.
      await reload().catch(() => undefined);
      setNotice(
        password
          ? `${u.name}의 비밀번호를 정한 임시 비밀번호로 초기화했습니다. ${u.name}에게 전달하세요. 로그인 후 바꾸도록 안내됩니다.`
          : `임시 비밀번호: ${temporaryPassword}  (지금 한 번만 보입니다. ${u.name}에게 전달하세요. 로그인 후 바꾸도록 안내됩니다.)`
      );
    });
  }

  function toggleActive(u: ManagedUser) {
    if (u.active && !window.confirm(`'${u.name}'을(를) 비활성화할까요?\n로그인할 수 없게 되고, 이미 로그인한 상태도 바로 끊깁니다. 작성 이력은 그대로 남습니다.`)) return;
    return patchUser(u.id, { active: !u.active }, u.active ? "비활성화했습니다." : "다시 활성화했습니다.");
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>사용자 관리</h1>
          <p>계정을 추가하고 역할을 정합니다. 계정은 삭제하지 않고 비활성화합니다.</p>
        </div>
      </div>

      {notice && (
        <div role="status" className="banner banner-info mb-4">
          {notice}
          <button className="btn btn-ghost ml-auto" onClick={() => setNotice(null)}>
            닫기
          </button>
        </div>
      )}

      <div className="card stack">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">이름</th>
                <th scope="col">이메일</th>
                <th scope="col">소속 · 부서 · 직책/직급</th>
                <th scope="col">역할</th>
                <th scope="col">상태</th>
                <th scope="col"></th>
              </tr>
            </thead>
            <tbody>
              {users?.map((u) => (
                <tr key={u.id} className={u.active ? undefined : "text-muted"}>
                  {editing?.id === u.id ? (
                    <>
                      <td>
                        <input className="input" aria-label={`${u.email} 이름 수정`} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
                      </td>
                      <td>
                        <input className="input" aria-label={`${u.email} 이메일 수정`} value={editing.email} onChange={(e) => setEditing({ ...editing, email: e.target.value })} />
                      </td>
                      <td>
                        <div className="stack gap-1">
                          <input className="input" aria-label={`${u.email} 소속 수정`} placeholder="소속" value={editing.affiliation} onChange={(e) => setEditing({ ...editing, affiliation: e.target.value })} />
                          <input className="input" aria-label={`${u.email} 부서 수정`} placeholder="부서" value={editing.department} onChange={(e) => setEditing({ ...editing, department: e.target.value })} />
                          <input className="input" aria-label={`${u.email} 직책/직급 수정`} placeholder="직책/직급" value={editing.jobTitle} onChange={(e) => setEditing({ ...editing, jobTitle: e.target.value })} />
                        </div>
                      </td>
                    </>
                  ) : (
                    <>
                      <td>{u.name}</td>
                      <td>{u.email}</td>
                      <td>{[u.affiliation, u.department, u.jobTitle].filter(Boolean).join(" · ") || <span className="hint">미입력</span>}</td>
                    </>
                  )}
                  <td>
                    <select
                      className="select"
                      aria-label={`${u.email} 역할`}
                      value={u.role}
                      disabled={busy}
                      onChange={(e) => patchUser(u.id, { role: e.target.value as UserRole }, "역할을 바꿨습니다.")}
                    >
                      {ROLES.map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABELS[r]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    {u.active ? <span className="badge badge-success">사용 중</span> : <span className="badge">비활성</span>}
                    {u.locked && <span className="badge badge-warning ml-1">로그인 잠김</span>}
                    {u.mustChangePassword && u.active && <span className="hint"> 비밀번호 변경 대기</span>}
                  </td>
                  <td>
                    {editing?.id === u.id ? (
                      <>
                        <button
                          className="btn btn-primary"
                          disabled={busy || !editing.name.trim() || !editing.email.trim()}
                          onClick={() => {
                            const patch: { name?: string; email?: string; affiliation?: string; department?: string; jobTitle?: string } = {};
                            if (editing.name.trim() !== u.name) patch.name = editing.name.trim();
                            if (editing.email.trim() !== u.email) patch.email = editing.email.trim();
                            if (editing.affiliation.trim() !== (u.affiliation ?? "")) patch.affiliation = editing.affiliation.trim();
                            if (editing.department.trim() !== (u.department ?? "")) patch.department = editing.department.trim();
                            if (editing.jobTitle.trim() !== (u.jobTitle ?? "")) patch.jobTitle = editing.jobTitle.trim();
                            setEditing(null);
                            if (Object.keys(patch).length) void patchUser(u.id, patch, "수정했습니다.");
                          }}
                        >
                          저장
                        </button>
                        <button className="btn btn-ghost" onClick={() => setEditing(null)}>
                          취소
                        </button>
                      </>
                    ) : (
                      <button className="btn btn-ghost" disabled={busy} aria-label={`${u.email} 수정`} onClick={() => setEditing({ id: u.id, name: u.name, email: u.email, affiliation: u.affiliation ?? "", department: u.department ?? "", jobTitle: u.jobTitle ?? "" })}>
                        수정
                      </button>
                    )}
                    {u.locked && (
                      <button className="btn btn-ghost" disabled={busy} aria-label={`${u.email} 잠금 해제`} onClick={() => patchUser(u.id, { unlock: true }, "잠금을 풀었습니다.")}>
                        잠금 해제
                      </button>
                    )}
                    {/* 자기 계정은 초기화하지 않는다(로그인이 끊겨 임시 비밀번호를 잃는다). 내 정보 수정 창에서 바꾼다. */}
                    {u.id === me?.id ? (
                      <button className="btn btn-secondary" disabled={busy} onClick={() => setSelfEditing(true)}>
                        내 정보 수정
                      </button>
                    ) : (
                      <button className="btn btn-ghost" disabled={busy} aria-label={`${u.email} 비밀번호 초기화`} onClick={() => setResetting({ user: u, password: "", touched: false })}>
                        비밀번호 초기화
                      </button>
                    )}
                    <button className={`btn btn-ghost${u.active ? " text-danger" : ""}`} disabled={busy} aria-label={`${u.email} ${u.active ? "비활성화" : "활성화"}`} onClick={() => toggleActive(u)}>
                      {u.active ? "비활성화" : "활성화"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {users === null && <div className="empty-state">불러오는 중...</div>}
        </div>

        <h2>사용자 추가</h2>
        <div className="row">
          <input className="input" placeholder="이름" aria-label="새 사용자 이름" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          <input className="input" placeholder="이메일" aria-label="새 사용자 이메일" value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} />
          <select className="select" aria-label="새 사용자 역할" value={draft.role} onChange={(e) => setDraft({ ...draft, role: e.target.value as UserRole })}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r]}
              </option>
            ))}
          </select>
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            placeholder={`초기 비밀번호(${MIN_PASSWORD_LENGTH}자 이상)`}
            aria-label="새 사용자 초기 비밀번호"
            value={draft.password}
            onChange={(e) => setDraft({ ...draft, password: e.target.value })}
          />
          <button className="btn btn-primary" disabled={busy || !draft.name.trim() || !draft.email.trim() || !draft.password || Boolean(draftProblem)} onClick={addUser}>
            + 추가
          </button>
        </div>
        <div className="row">
          <input className="input flex-1" placeholder="소속 (예: 방위사업청, (주)OO전자)" aria-label="새 사용자 소속" value={draft.affiliation} onChange={(e) => setDraft({ ...draft, affiliation: e.target.value })} />
          <input className="input flex-1" placeholder="부서 (예: 사업관리팀)" aria-label="새 사용자 부서" value={draft.department} onChange={(e) => setDraft({ ...draft, department: e.target.value })} />
          <input className="input flex-1" placeholder="직책/직급 (예: 책임연구원)" aria-label="새 사용자 직책/직급" value={draft.jobTitle} onChange={(e) => setDraft({ ...draft, jobTitle: e.target.value })} />
        </div>
        <span className="hint">소속·부서·직책/직급은 문서 서명란(작성자·검토자·승인자)에 쓰입니다. 나중에 사용자 본인도 오른쪽 위 "내 정보 수정"에서 고칠 수 있습니다.</span>
        {draftProblem && <span className="hint text-danger">{draftProblem}</span>}
        <span className="hint">
          연속 5회 로그인에 실패하면 15분간 잠깁니다(관리자가 바로 풀 수 있고, 비밀번호 초기화도 잠금을 풉니다). 비밀번호를 바꾸거나 초기화하면 기존 로그인이 모두 끊깁니다.
        </span>
        <RolePermissionTable />
      </div>

      {selfEditing && (
        <ChangePasswordModal
          onClose={() => {
            setSelfEditing(false);
            void reload().catch(() => undefined); // 바꾼 이름·소속을 목록에 반영
          }}
        />
      )}

      {resetting && (
        <Modal title="비밀번호 초기화" onClose={() => setResetting(null)} panelStyle={{ width: "min(48rem, 92vw)", height: "auto" }}>
          <form
            className="krds-scope stack"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void resetPassword();
            }}
          >
            <p>
              <strong>{resetting.user.name}</strong>({resetting.user.email})의 현재 비밀번호는 쓸 수 없게 되고, 기존 로그인은 모두 끊깁니다. 로그인 잠금도 함께 풀립니다.
            </p>
            <KrdsPasswordField
              label="임시 비밀번호"
              requiredMark={false}
              autoComplete="new-password"
              hint={`비워 두면 자동으로 만들어 한 번만 보여 줍니다. 직접 정하면 ${MIN_PASSWORD_LENGTH}자 이상.`}
              value={resetting.password}
              onChange={(e) => setResetting({ ...resetting, password: e.target.value })}
              error={resetting.touched && resetTooShort ? `${MIN_PASSWORD_LENGTH}자 이상 입력하거나 비워 두세요.` : undefined}
            />
            <div className="row">
              <button type="submit" className="btn btn-primary" disabled={busy}>
                초기화
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setResetting(null)}>
                취소
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
