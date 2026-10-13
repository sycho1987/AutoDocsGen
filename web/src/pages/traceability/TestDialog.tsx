import { useState } from "react";
import { api } from "../../api/client";
import type { TestCase } from "../../api/traceability-types";
import { type Common, Dialog, RowActions, SaveCancel } from "./dialogParts";
import { deleteWithConfirm } from "./deleteWithConfirm";

// ───────────────────────── 시험 식별자 ─────────────────────────
export function TestDialog({ projectId, busy, run, onClose, items }: Common & { items: TestCase[] }) {
  const [id, setId] = useState("");
  const [edit, setEdit] = useState<{ id: string; newId: string } | null>(null);
  const base = `/projects/${projectId}/test-cases`;

  return (
    <Dialog title="시험 식별자 관리" onClose={onClose}>
      <p className="hint">시험 식별자를 등록합니다. 식별자를 바꾸면 추적 연결이 따라갑니다.</p>
      <div className="row">
        <input className="input flex-1" aria-label="새 시험 식별자" placeholder="식별자 (필수)" value={id} onChange={(e) => setId(e.target.value)} />
        <button
          className="btn btn-primary"
          disabled={busy || !id.trim()}
          onClick={() =>
            run(async () => {
              await api.post(base, { id: id.trim() });
              setId("");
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
                    <SaveCancel
                      busy={busy}
                      disabled={!edit.newId.trim()}
                      label={t.id}
                      onCancel={() => setEdit(null)}
                      onSave={() =>
                        run(async () => {
                          if (edit.newId.trim() !== t.id) await api.patch(`${base}/${encodeURIComponent(t.id)}`, { id: edit.newId.trim() });
                          setEdit(null);
                        })
                      }
                    />
                  </td>
                </tr>
              ) : (
                <tr key={t.id}>
                  <td>{t.id}</td>
                  <td>
                    <RowActions
                      busy={busy}
                      label={t.id}
                      onEdit={() => setEdit({ id: t.id, newId: t.id })}
                      onDelete={() => run(async () => void (await deleteWithConfirm(`${base}/${encodeURIComponent(t.id)}`, `시험 식별자 '${t.id}'`)))}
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
