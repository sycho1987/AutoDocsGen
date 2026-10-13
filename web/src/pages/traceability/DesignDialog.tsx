import { useState } from "react";
import { api } from "../../api/client";
import type { DesignItem } from "../../api/traceability-types";
import { DESIGN_TYPES } from "./constants";
import { type Common, Dialog, RowActions, SaveCancel } from "./dialogParts";
import { deleteWithConfirm } from "./deleteWithConfirm";

// ───────────────────────── 설계 식별자 ─────────────────────────
export function DesignDialog({ projectId, busy, run, onClose, items }: Common & { items: DesignItem[] }) {
  const [add, setAdd] = useState({ id: "", type: "STRUCTURE" });
  const [edit, setEdit] = useState<{ id: string; newId: string; type: string } | null>(null);
  const base = `/projects/${projectId}/design-items`;
  const typeOptions = Object.entries(DESIGN_TYPES).map(([v, l]) => (
    <option key={v} value={v}>
      {l}
    </option>
  ));

  return (
    <Dialog title="설계 식별자 관리" onClose={onClose}>
      <p className="hint">설계 식별자와 종류(구조·인터페이스·데이터베이스)를 등록합니다. 식별자를 바꾸면 추적 연결이 따라갑니다.</p>
      <div className="row">
        <input className="input flex-1" aria-label="새 설계 식별자" placeholder="식별자 (필수)" value={add.id} onChange={(e) => setAdd({ ...add, id: e.target.value })} />
        <select className="select" aria-label="새 설계 종류" value={add.type} onChange={(e) => setAdd({ ...add, type: e.target.value })}>
          {typeOptions}
        </select>
        <button
          className="btn btn-primary"
          disabled={busy || !add.id.trim()}
          onClick={() =>
            run(async () => {
              await api.post(base, { id: add.id.trim(), type: add.type });
              setAdd({ id: "", type: add.type });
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
                    <SaveCancel
                      busy={busy}
                      disabled={!edit.newId.trim()}
                      label={d.id}
                      onCancel={() => setEdit(null)}
                      onSave={() =>
                        run(async () => {
                          await api.patch(`${base}/${encodeURIComponent(d.id)}`, { id: edit.newId.trim() !== d.id ? edit.newId.trim() : undefined, type: edit.type });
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
                  <td>
                    <RowActions
                      busy={busy}
                      label={d.id}
                      onEdit={() => setEdit({ id: d.id, newId: d.id, type: d.type })}
                      onDelete={() => run(async () => void (await deleteWithConfirm(`${base}/${encodeURIComponent(d.id)}`, `설계 식별자 '${d.id}'`)))}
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
