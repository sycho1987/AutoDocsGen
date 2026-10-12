import { useEffect, useState } from "react";
import { api } from "../../api/client";
import type { ProjectAccess, ProjectMember, UserRole } from "../../api/types";
import { EditCard, EditFooter } from "../../components/EditCard";
import { RolePermissionTable } from "../../components/RolePermissionTable";
import { usePageActions } from "../../lib/usePageActions";
import { PROJECT_ROLES, ROLE_LABELS } from "../../lib/roles";

interface Candidate {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

// 프로젝트 참여자: 참여자만 이 프로젝트를 볼 수 있다. 소유자(또는 전체 관리자)만 추가·변경·제거한다.
export function MembersCard({ projectId, access }: { projectId: string; access: ProjectAccess | null }) {
  const { busy, notice, setNotice, run } = usePageActions();
  const [members, setMembers] = useState<ProjectMember[] | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [pick, setPick] = useState({ userId: "", role: "", isOwner: false });
  const isOwner = Boolean(access?.isOwner);
  const [editing, setEditing] = useState(false);
  const manage = isOwner; // 불러오기 권한
  const canManage = isOwner && editing; // 편집 중일 때만 바꿀 수 있다

  async function reload() {
    setMembers(await api.get<ProjectMember[]>(`/projects/${projectId}/members`));
    if (manage) setCandidates(await api.get<Candidate[]>(`/projects/${projectId}/member-candidates`));
  }
  useEffect(() => {
    void reload().catch(() => setNotice("참여자 목록을 불러오지 못했습니다."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, manage]);

  const base = `/projects/${projectId}/members`;
  return (
    <EditCard
      anchorId="card-members"
      title="프로젝트 참여자"
      hint="참여자로 등록된 사람만 이 프로젝트를 볼 수 있습니다(전체 관리자 제외). 역할을 따로 주면 이 프로젝트 안에서는 그 역할로 동작합니다."
      editing={editing}
      canEdit={isOwner}
      editTitle="프로젝트 소유자 또는 관리자만 참여자를 바꿀 수 있습니다"
      onEdit={() => setEditing(true)}
      headerExtra={access && <span className="hint">내 역할: {ROLE_LABELS[access.role]}{access.isOwner ? " · 소유자" : ""}</span>}
    >
      <div className="stack">
      {notice && (
        <div role="status" className="banner banner-info">
          {notice}
          <button className="btn btn-ghost ml-auto" onClick={() => setNotice(null)}>
            닫기
          </button>
        </div>
      )}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">이름</th>
              <th scope="col">이메일</th>
              <th scope="col">이 프로젝트에서의 역할</th>
              <th scope="col">소유자</th>
              <th scope="col"></th>
            </tr>
          </thead>
          <tbody>
            {members?.map((m) => (
              <tr key={m.userId} className={m.active ? undefined : "text-muted"}>
                <td>{m.name}</td>
                <td>{m.email}</td>
                <td>
                  {!canManage ? (
                    m.role ? ROLE_LABELS[m.role] : `기본 역할 (${ROLE_LABELS[m.defaultRole]})`
                  ) : (
                  <select
                    className="select"
                    aria-label={`${m.email} 프로젝트 역할`}
                    value={m.role ?? ""}
                    disabled={busy || !manage}
                    onChange={(e) => run(async () => { await api.patch(`${base}/${m.userId}`, { role: e.target.value || null }); await reload(); })}
                  >
                    <option value="">기본 역할 ({ROLE_LABELS[m.defaultRole]})</option>
                    {PROJECT_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABELS[r]}
                      </option>
                    ))}
                  </select>
                  )}
                </td>
                <td>
                  {!canManage ? (
                    m.isOwner ? "소유자" : ""
                  ) : (
                  <input
                    type="checkbox"
                    aria-label={`${m.email} 소유자`}
                    checked={m.isOwner}
                    disabled={busy || !manage}
                    onChange={(e) => run(async () => { await api.patch(`${base}/${m.userId}`, { isOwner: e.target.checked }); await reload(); })}
                  />
                  )}
                </td>
                <td>
                  {canManage && (
                    <button
                      className="btn btn-ghost text-danger"
                      disabled={busy}
                      aria-label={`${m.email} 제거`}
                      onClick={() => {
                        if (!window.confirm(`'${m.name}'을(를) 이 프로젝트에서 제거할까요?\\n이 프로젝트를 더 이상 볼 수 없게 됩니다.`)) return;
                        void run(async () => { await api.delete(`${base}/${m.userId}`); await reload(); });
                      }}
                    >
                      제거
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canManage && (
        <div className="row">
          <select className="select flex-1" aria-label="추가할 사용자" value={pick.userId} onChange={(e) => setPick({ ...pick, userId: e.target.value })}>
            <option value="">추가할 사용자 선택</option>
            {candidates.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.email}) · {ROLE_LABELS[c.role]}
              </option>
            ))}
          </select>
          <select className="select" aria-label="추가할 사용자의 프로젝트 역할" value={pick.role} onChange={(e) => setPick({ ...pick, role: e.target.value })}>
            <option value="">기본 역할</option>
            {PROJECT_ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r]}
              </option>
            ))}
          </select>
          <label className="row gap-1">
            <input type="checkbox" checked={pick.isOwner} onChange={(e) => setPick({ ...pick, isOwner: e.target.checked })} /> 소유자
          </label>
          <button
            className="btn btn-primary"
            disabled={busy || !pick.userId}
            onClick={() =>
              run(async () => {
                await api.post(base, { userId: pick.userId, role: pick.role || null, isOwner: pick.isOwner });
                setPick({ userId: "", role: "", isOwner: false });
                await reload();
              })
            }
          >
            + 추가
          </button>
        </div>
      )}
      {editing && <EditFooter onCancel={() => setEditing(false)} />}
      <RolePermissionTable />
      </div>
    </EditCard>
  );
}
