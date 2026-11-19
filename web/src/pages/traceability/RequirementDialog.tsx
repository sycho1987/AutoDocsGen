import { useState } from "react";
import { api } from "../../api/client";
import { type RequirementItem, requirementName } from "../../api/traceability-types";
import { AssignFields, IdInput } from "./AssignFields";
import { type Assign, EMPTY_ASSIGN } from "./assign";
import { type Common, Dialog, RowActions, SaveCancel } from "./dialogParts";
import { deleteWithConfirm } from "../../lib/deleteWithConfirm";
import { assignLabel } from "./assignLabel";

// ───────────────────────── 요구사항 ─────────────────────────
export function RequirementDialog({ projectId, devices, busy, run, onClose, items }: Common & { items: RequirementItem[] }) {
  const [assign, setAssign] = useState<Assign>(EMPTY_ASSIGN);
  const [manualId, setManualId] = useState<string | null>(null);
  const [add, setAdd] = useState({ name: "", parent: "" });
  const [edit, setEdit] = useState<{ id: string; newId: string; assign: Assign; name: string; parent: string } | null>(null);
  const base = `/projects/${projectId}/requirements`;

  return (
    <Dialog title="요구사항 식별자 관리" onClose={onClose}>
      <p className="hint">기능구분과 담당 CSCI·CSC/CSU(선택)를 고르면 식별자 규칙대로 식별자가 붙습니다(<strong>{`{R}-{CSCI 약어}-{기능구분}-{백자리=CSC, 십·일자리=일련}`}</strong>). 식별자를 바꾸면 추적 연결이 새 식별자로 따라갑니다.</p>
      <div className="row">
        <AssignFields projectId={projectId} devices={devices} value={assign} onChange={setAssign} name="새 요구사항" />
        <IdInput projectId={projectId} kind="requirement" assign={assign} refreshKey={items.length} manualId={manualId} onManualId={setManualId} name="새 요구사항" />
        <input className="input flex-1" aria-label="새 요구사항명" placeholder="요구사항명" value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} />
        <select className="select" aria-label="새 요구사항의 상위 요구사항" value={add.parent} onChange={(e) => setAdd({ ...add, parent: e.target.value })}>
          <option value="">상위 없음</option>
          {items.map((r) => (
            <option key={r.id} value={r.id}>
              {r.id}
            </option>
          ))}
        </select>
        <button
          className="btn btn-primary"
          disabled={busy || manualId === ""}
          onClick={() =>
            run(async () => {
              await api.post(base, { id: manualId?.trim() || undefined, category: assign.category, title: add.name.trim() || undefined, parentRequirementId: add.parent || undefined, deviceId: assign.deviceId || undefined, softwareUnitId: assign.unitId || undefined });
              setAdd({ name: "", parent: "" });
              setManualId(null);
            })
          }
        >
          + 추가
        </button>
      </div>
      <div className="table-wrap scroll-y-30rem dialog-table">
        <table>
          <thead>
            <tr>
              <th scope="col">식별자</th>
              <th scope="col">기능구분 · 담당</th>
              <th scope="col">요구사항명</th>
              <th scope="col">상위 요구사항</th>
              <th scope="col"></th>
            </tr>
          </thead>
          <tbody>
            {items.map((r) =>
              edit?.id === r.id ? (
                <tr key={r.id}>
                  <td>
                    <input className="input" aria-label={`${r.id} 식별자 수정`} value={edit.newId} onChange={(e) => setEdit({ ...edit, newId: e.target.value })} />
                  </td>
                  <td>
                    <div className="stack gap-1">
                      <AssignFields projectId={projectId} devices={devices} value={edit.assign} onChange={(a) => setEdit({ ...edit, assign: a })} name={r.id} />
                    </div>
                  </td>
                  <td>
                    <input className="input" aria-label={`${r.id} 요구사항명 수정`} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
                  </td>
                  <td>
                    <select className="select" aria-label={`${r.id} 상위 요구사항 수정`} value={edit.parent} onChange={(e) => setEdit({ ...edit, parent: e.target.value })}>
                      <option value="">상위 없음</option>
                      {items
                        .filter((o) => o.id !== r.id)
                        .map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.id}
                          </option>
                        ))}
                    </select>
                  </td>
                  <td>
                    <SaveCancel
                      busy={busy}
                      disabled={!edit.newId.trim()}
                      label={r.id}
                      onCancel={() => setEdit(null)}
                      onSave={() =>
                        run(async () => {
                          await api.patch(`${base}/${encodeURIComponent(r.id)}`, {
                            id: edit.newId.trim() !== r.id ? edit.newId.trim() : undefined,
                            category: edit.assign.category,
                            title: edit.name.trim() || null,
                            // 제목이 없던 예전 항목은 본문 칸에 요구사항명이 들어 있었다. 제목으로 옮기면서 겹치는 본문은 비운다.
                            ...(!r.title && r.description === requirementName(r) ? { description: null } : {}),
                            // 상위 요구사항이 여러 개면(명세 창에서 지정) 여기서 바꾸지 않았을 때 그대로 둔다.
                            ...(edit.parent !== (r.parentRequirementId ?? "") ? { parentRequirementId: edit.parent || null } : {}),
                            deviceId: edit.assign.deviceId || null,
                            softwareUnitId: edit.assign.unitId || null,
                          });
                          setEdit(null);
                        })
                      }
                    />
                  </td>
                </tr>
              ) : (
                <tr key={r.id}>
                  <td>{r.id}</td>
                  <td>{r.category} · {assignLabel(r, devices)}</td>
                  <td>{requirementName(r) || "-"}</td>
                  <td>{(r.parentRequirementIds ?? []).join(", ") || "-"}</td>
                  <td>
                    <RowActions
                      busy={busy}
                      label={r.id}
                      onEdit={() => setEdit({ id: r.id, newId: r.id, assign: { category: r.category, deviceId: r.deviceId ?? "", unitId: r.softwareUnitId ?? "" }, name: requirementName(r), parent: r.parentRequirementId ?? "" })}
                      onDelete={() => run(async () => void (await deleteWithConfirm(`${base}/${encodeURIComponent(r.id)}`, `요구사항 '${r.id}'을(를) 삭제할까요?`)))}
                    />
                  </td>
                </tr>
              )
            )}
          </tbody>
        </table>
        {items.length === 0 && <div className="empty-state">등록된 요구사항이 없습니다.</div>}
      </div>
    </Dialog>
  );
}
