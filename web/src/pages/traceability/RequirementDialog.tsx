import { useState } from "react";
import { api } from "../../api/client";
import type { RequirementItem } from "../../api/traceability-types";
import { REQUIREMENT_CATEGORIES } from "./constants";
import { type Common, Dialog, RowActions, SaveCancel } from "./dialogParts";
import { deleteWithConfirm } from "./deleteWithConfirm";

// ───────────────────────── 요구사항 ─────────────────────────
export function RequirementDialog({ projectId, busy, run, onClose, items }: Common & { items: RequirementItem[] }) {
  const [add, setAdd] = useState({ id: "", category: REQUIREMENT_CATEGORIES[0], name: "", parent: "" });
  const [edit, setEdit] = useState<{ id: string; newId: string; category: string; name: string; parent: string } | null>(null);
  const base = `/projects/${projectId}/requirements`;

  return (
    <Dialog title="요구사항 식별자 관리" onClose={onClose}>
      <p className="hint">요구사항 식별자·종류·요구사항명을 등록합니다. 식별자를 바꾸면 추적 연결이 새 식별자로 따라갑니다.</p>
      <div className="row">
        <input className="input" aria-label="새 요구사항 식별자" placeholder="식별자 (필수)" value={add.id} onChange={(e) => setAdd({ ...add, id: e.target.value })} />
        <select className="select" aria-label="새 요구사항 종류" value={add.category} onChange={(e) => setAdd({ ...add, category: e.target.value })}>
          {REQUIREMENT_CATEGORIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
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
          disabled={busy || !add.id.trim()}
          onClick={() =>
            run(async () => {
              await api.post(base, { id: add.id.trim(), category: add.category, description: add.name.trim() || undefined, parentRequirementId: add.parent || undefined });
              setAdd({ id: "", category: add.category, name: "", parent: "" });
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
              <th scope="col">종류</th>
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
                    <select className="select" aria-label={`${r.id} 종류 수정`} value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })}>
                      {REQUIREMENT_CATEGORIES.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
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
                            category: edit.category,
                            description: edit.name.trim() || null,
                            parentRequirementId: edit.parent || null,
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
                  <td>{r.category}</td>
                  <td>{r.description ?? "-"}</td>
                  <td>{r.parentRequirementId ?? "-"}</td>
                  <td>
                    <RowActions
                      busy={busy}
                      label={r.id}
                      onEdit={() => setEdit({ id: r.id, newId: r.id, category: r.category, name: r.description ?? "", parent: r.parentRequirementId ?? "" })}
                      onDelete={() => run(async () => void (await deleteWithConfirm(`${base}/${encodeURIComponent(r.id)}`, `요구사항 '${r.id}'`)))}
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
