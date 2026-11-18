import { useState } from "react";
import { api } from "../../api/client";
import type { DesignItem } from "../../api/traceability-types";
import { DESIGN_TYPES } from "./constants";
import { AssignFields, IdInput } from "./AssignFields";
import { type Assign, EMPTY_ASSIGN } from "./assign";
import { assignLabel } from "./assignLabel";
import { type Common, Dialog, RowActions, SaveCancel } from "./dialogParts";
import { deleteWithConfirm } from "../../lib/deleteWithConfirm";

// ───────────────────────── 설계 식별자 ─────────────────────────
export function DesignDialog({ projectId, devices, busy, run, onClose, items }: Common & { items: DesignItem[] }) {
  const [assign, setAssign] = useState<Assign>({ ...EMPTY_ASSIGN, category: "" });
  const [manualId, setManualId] = useState<string | null>(null);
  const [type, setType] = useState("STRUCTURE");
  const [edit, setEdit] = useState<{ id: string; newId: string; type: string; assign: Assign } | null>(null);
  const base = `/projects/${projectId}/design-items`;
  const typeOptions = Object.entries(DESIGN_TYPES).map(([v, l]) => (
    <option key={v} value={v}>
      {l}
    </option>
  ));

  return (
    <Dialog title="설계 식별자 관리" onClose={onClose}>
      <p className="hint">설계 종류(구조·인터페이스·데이터베이스), 기능구분, 담당 CSCI·CSC/CSU(선택)를 고르면 식별자 규칙대로 붙습니다. CSC/CSU를 등록하면 구조 설계 식별자(CSC = 100·200…, CSU = 101·102…)가 자동으로 만들어집니다.</p>
      <div className="row">
        <select className="select" aria-label="새 설계 종류" value={type} onChange={(e) => setType(e.target.value)}>
          {typeOptions}
        </select>
        <AssignFields projectId={projectId} devices={devices} value={assign} onChange={setAssign} name="새 설계" categoryOptional />
        <IdInput projectId={projectId} kind="design" assign={assign} refreshKey={items.length} manualId={manualId} onManualId={setManualId} name="새 설계" />
        <button
          className="btn btn-primary"
          disabled={busy || manualId === ""}
          onClick={() =>
            run(async () => {
              await api.post(base, { id: manualId?.trim() || undefined, type, category: assign.category || undefined, deviceId: assign.deviceId || undefined, softwareUnitId: assign.unitId || undefined });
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
              <th scope="col">종류</th>
              <th scope="col">기능구분 · 담당</th>
              <th scope="col"></th>
            </tr>
          </thead>
          <tbody>
            {items.map((d) =>
              edit?.id === d.id ? (
                <tr key={d.id}>
                  <td>
                    <input className="input" aria-label={`${d.id} 식별자 수정`} value={edit.newId} onChange={(e) => setEdit({ ...edit, newId: e.target.value })} />
                  </td>
                  <td>
                    <select className="select" aria-label={`${d.id} 종류 수정`} value={edit.type} onChange={(e) => setEdit({ ...edit, type: e.target.value })}>
                      {typeOptions}
                    </select>
                  </td>
                  <td>
                    <div className="stack gap-1">
                      <AssignFields projectId={projectId} devices={devices} value={edit.assign} onChange={(a) => setEdit({ ...edit, assign: a })} name={d.id} categoryOptional />
                    </div>
                  </td>
                  <td>
                    <SaveCancel
                      busy={busy}
                      disabled={!edit.newId.trim()}
                      label={d.id}
                      onCancel={() => setEdit(null)}
                      onSave={() =>
                        run(async () => {
                          await api.patch(`${base}/${encodeURIComponent(d.id)}`, { id: edit.newId.trim() !== d.id ? edit.newId.trim() : undefined, type: edit.type, category: edit.assign.category || null, deviceId: edit.assign.deviceId || null, softwareUnitId: edit.assign.unitId || null });
                          setEdit(null);
                        })
                      }
                    />
                  </td>
                </tr>
              ) : (
                <tr key={d.id}>
                  <td>{d.id}</td>
                  <td>{DESIGN_TYPES[d.type] ?? d.type}</td>
                  <td>{d.category ?? "-"} · {assignLabel(d, devices)}</td>
                  <td>
                    <RowActions
                      busy={busy}
                      label={d.id}
                      onEdit={() => setEdit({ id: d.id, newId: d.id, type: d.type, assign: { category: d.category ?? "", deviceId: d.deviceId ?? "", unitId: d.softwareUnitId ?? "" } })}
                      onDelete={() => run(async () => void (await deleteWithConfirm(`${base}/${encodeURIComponent(d.id)}`, `설계 식별자 '${d.id}'을(를) 삭제할까요?`)))}
                    />
                  </td>
                </tr>
              )
            )}
          </tbody>
        </table>
        {items.length === 0 && <div className="empty-state">등록된 설계 식별자가 없습니다.</div>}
      </div>
    </Dialog>
  );
}
