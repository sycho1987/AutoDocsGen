import { useState } from "react";
import { api } from "../../api/client";
import type { TestCase } from "../../api/traceability-types";
import { AssignFields, IdInput } from "./AssignFields";
import { type Assign, EMPTY_ASSIGN } from "./assign";
import { assignLabel } from "./assignLabel";
import { type Common, Dialog, RowActions, SaveCancel } from "./dialogParts";
import { deleteWithConfirm } from "../../lib/deleteWithConfirm";

// ───────────────────────── 시험 식별자 ─────────────────────────
export function TestDialog({ projectId, devices, busy, run, onClose, items }: Common & { items: TestCase[] }) {
  const [assign, setAssign] = useState<Assign>({ ...EMPTY_ASSIGN, category: "" });
  const [manualId, setManualId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [edit, setEdit] = useState<{ id: string; newId: string; assign: Assign } | null>(null);
  const base = `/projects/${projectId}/test-cases`;

  return (
    <Dialog title="시험 식별자 관리" onClose={onClose}>
      <p className="hint">기능구분과 담당 CSCI·CSC/CSU(선택)를 고르면 식별자 규칙대로 시험 식별자가 붙습니다. 식별자를 바꾸면 추적 연결이 따라갑니다.</p>
      <div className="row">
        <AssignFields projectId={projectId} devices={devices} value={assign} onChange={setAssign} name="새 시험" categoryOptional />
        <IdInput projectId={projectId} kind="test" assign={assign} refreshKey={items.length} manualId={manualId} onManualId={setManualId} name="새 시험" />
        <input className="input flex-1" aria-label="새 시험명" placeholder="시험명" value={name} onChange={(e) => setName(e.target.value)} />
        <button
          className="btn btn-primary"
          disabled={busy || manualId === ""}
          onClick={() =>
            run(async () => {
              await api.post(base, { id: manualId?.trim() || undefined, description: name.trim() || undefined, category: assign.category || undefined, deviceId: assign.deviceId || undefined, softwareUnitId: assign.unitId || undefined });
              setManualId(null);
              setName("");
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
              <th scope="col">시험명</th>
              <th scope="col"></th>
            </tr>
          </thead>
          <tbody>
            {items.map((t) =>
              edit?.id === t.id ? (
                <tr key={t.id}>
                  <td>
                    <input className="input" aria-label={`${t.id} 식별자 수정`} value={edit.newId} onChange={(e) => setEdit({ ...edit, newId: e.target.value })} />
                  </td>
                  <td>
                    <div className="stack gap-1">
                      <AssignFields projectId={projectId} devices={devices} value={edit.assign} onChange={(a) => setEdit({ ...edit, assign: a })} name={t.id} categoryOptional />
                    </div>
                  </td>
                  <td>{t.description || "-"}</td>
                  <td>
                    <SaveCancel
                      busy={busy}
                      disabled={!edit.newId.trim()}
                      label={t.id}
                      onCancel={() => setEdit(null)}
                      onSave={() =>
                        run(async () => {
                          await api.patch(`${base}/${encodeURIComponent(t.id)}`, { id: edit.newId.trim() !== t.id ? edit.newId.trim() : undefined, category: edit.assign.category || null, deviceId: edit.assign.deviceId || null, softwareUnitId: edit.assign.unitId || null });
                          setEdit(null);
                        })
                      }
                    />
                  </td>
                </tr>
              ) : (
                <tr key={t.id}>
                  <td>{t.id}</td>
                  <td>{t.category ?? "-"} · {assignLabel(t, devices)}</td>
                  <td>{t.description || "-"}</td>
                  <td>
                    <RowActions
                      busy={busy}
                      label={t.id}
                      onEdit={() => setEdit({ id: t.id, newId: t.id, assign: { category: t.category ?? "", deviceId: t.deviceId ?? "", unitId: t.softwareUnitId ?? "" } })}
                      onDelete={() => run(async () => void (await deleteWithConfirm(`${base}/${encodeURIComponent(t.id)}`, `시험 식별자 '${t.id}'을(를) 삭제할까요?`)))}
                    />
                  </td>
                </tr>
              )
            )}
          </tbody>
        </table>
        {items.length === 0 && <div className="empty-state">등록된 시험 식별자가 없습니다.</div>}
      </div>
    </Dialog>
  );
}
