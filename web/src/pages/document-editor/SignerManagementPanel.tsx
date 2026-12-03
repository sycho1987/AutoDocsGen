import { useState } from "react";
import type { DocumentVersionSigner, ProjectMember, SignerRole } from "../../api/types";

const SIGNER_ROLES: SignerRole[] = ["AUTHOR", "REVIEWER", "APPROVER"];
const SIGNER_ROLE_LABELS: Record<SignerRole, string> = {
  AUTHOR: "작성자",
  REVIEWER: "검토자",
  APPROVER: "승인자",
};

export type SignerDraft = { org: string; dept: string; title: string; name: string };
const EMPTY_SIGNER: SignerDraft = { org: "", dept: "", title: "", name: "" };

// 문서의 작성자·검토자·승인자 명단(문서마다 다르다). 버전을 확정하면 그때 명단이 그 버전에 고정된다.
// 승인·서명 절차는 없다: 표지·경고 쪽 서명란에 이름이 들어가고, 일자는 인쇄본에 직접 적는다.
export function SignerManagementPanel({
  signers,
  busy,
  onAdd,
  onDelete,
  canManage = true,
  members = [],
}: {
  signers: DocumentVersionSigner[];
  busy: boolean;
  onAdd: (role: SignerRole, draft: SignerDraft) => void;
  onDelete: (signerId: string) => void;
  /** 명단을 관리(추가·삭제)할 수 있는 역할인지(작성 권한) */
  canManage?: boolean;
  /** 프로젝트 참여자 — 고르면 이름·소속·부서·직책/직급이 입력 칸에 채워진다(서명자 명단과 계정을 연결하지는 않는다) */
  members?: ProjectMember[];
}) {
  const [drafts, setDrafts] = useState<Record<SignerRole, SignerDraft>>({
    AUTHOR: EMPTY_SIGNER,
    REVIEWER: EMPTY_SIGNER,
    APPROVER: EMPTY_SIGNER,
  });

  function updateDraft(role: SignerRole, field: keyof SignerDraft, value: string) {
    setDrafts((prev) => ({ ...prev, [role]: { ...prev[role], [field]: value } }));
  }

  return (
    <div className="signer-columns">
      {SIGNER_ROLES.map((role) => {
        const group = signers.filter((s) => s.role === role);
        const draft = drafts[role];
        return (
          <div key={role} className="card signer-column">
            <h2>{SIGNER_ROLE_LABELS[role]}</h2>

            <div className="stack signer-column-list">
              {group.length === 0 && <span className="hint">아직 등록된 {SIGNER_ROLE_LABELS[role]}가 없습니다.</span>}
              {group.map((signer, idx) => (
                <div key={signer.id} className="stack signer-row gap-1">
                  <span>
                    {group.length > 1 ? `${SIGNER_ROLE_LABELS[role]}${idx + 1}: ` : ""}
                    {signer.name}
                    {signer.title ? ` ${signer.title}` : ""}
                    {signer.org ? ` (${signer.org}${signer.dept ? ` ${signer.dept}` : ""})` : ""}
                  </span>
                  <div className="row gap-1">
                    <button className="btn btn-ghost" disabled={busy || !canManage} aria-label={`${signer.name} 삭제`} onClick={() => onDelete(signer.id)}>
                      삭제
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <fieldset disabled={!canManage} className="fieldset-plain stack signer-column-form gap-1">
              {members.length > 0 && (
                <select
                  className="select"
                  aria-label={`${SIGNER_ROLE_LABELS[role]} 참여자에서 불러오기`}
                  value=""
                  onChange={(e) => {
                    const m = members.find((x) => x.userId === e.target.value);
                    if (m) setDrafts((prev) => ({ ...prev, [role]: { org: m.affiliation ?? "", dept: m.department ?? "", title: m.jobTitle ?? "", name: m.name } }));
                  }}
                >
                  <option value="">참여자에서 불러오기</option>
                  {members.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.name}
                      {m.jobTitle ? ` ${m.jobTitle}` : ""}
                      {m.affiliation ? ` (${m.affiliation})` : ""}
                    </option>
                  ))}
                </select>
              )}
              <input
                className="input"
                aria-label="소속" placeholder="소속"
                value={draft.org}
                onChange={(e) => updateDraft(role, "org", e.target.value)}
              />
              <input
                className="input"
                aria-label="부서" placeholder="부서"
                value={draft.dept}
                onChange={(e) => updateDraft(role, "dept", e.target.value)}
              />
              <input
                className="input"
                aria-label="직책/직급" placeholder="직책/직급"
                value={draft.title}
                onChange={(e) => updateDraft(role, "title", e.target.value)}
              />
              <input
                className="input"
                aria-label="성명" placeholder="성명"
                value={draft.name}
                onChange={(e) => updateDraft(role, "name", e.target.value)}
              />
              <button
                className="btn btn-tertiary"
                disabled={busy || !draft.name}
                onClick={() => {
                  onAdd(role, draft);
                  setDrafts((prev) => ({ ...prev, [role]: EMPTY_SIGNER }));
                }}
              >
                + 추가
              </button>
            </fieldset>
          </div>
        );
      })}
    </div>
  );
}
