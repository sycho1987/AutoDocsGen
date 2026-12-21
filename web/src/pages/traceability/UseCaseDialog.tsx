import { useEffect, useState } from "react";
import { api } from "../../api/client";
import type { UseCase } from "../../api/traceability-types";
import { useFunctionCodes } from "../../lib/identifiers";
import { deleteWithConfirm } from "../../lib/deleteWithConfirm";
import { type Common, Dialog, RowActions, SaveCancel } from "./dialogParts";

// ───────────────────────── Use Case ─────────────────────────
// 등록(식별자·이름·기능구분·담당 CSCI)과 목록. 요구사항과의 연결은 요구사항의 [명세] 창에서 한다.
export function UseCaseDialog({ projectId, devices, busy, run, onClose, items }: Common & { items: UseCase[] }) {
  const [add, setAdd] = useState({ category: "SFR", deviceId: "", name: "" });
  const functionCodes = useFunctionCodes(projectId);
  const [manualCode, setManualCode] = useState<string | null>(null);
  const [nextCode, setNextCode] = useState("");
  const [edit, setEdit] = useState<{ id: string; code: string; name: string } | null>(null);
  const base = `/projects/${projectId}/use-cases`;

  useEffect(() => {
    let live = true;
    const q = new URLSearchParams({ category: add.category });
    if (add.deviceId) q.set("deviceId", add.deviceId);
    api.get<{ code: string }>(`${base}/next-code?${q}`).then((r) => live && setNextCode(r.code)).catch(() => live && setNextCode(""));
    return () => {
      live = false;
    };
  }, [base, add.category, add.deviceId, items.length]);

  const deviceLabel = (id: string | null) => {
    const d = devices.find((x) => x.id === id);
    return d ? d.code : "체계";
  };

  return (
    <Dialog title="Use Case 관리" onClose={onClose}>
      <p className="hint">Use Case를 등록하면 SRS의 요구사항 표에 "관련 Use Case" 칸이 생기고 부록A에 Use Case 목록이 들어갑니다. 요구사항과의 연결은 추적표에서 요구사항의 <strong>명세</strong> 창에서 합니다. Use Case 명세와 다이어그램은 문서에서 직접 작성합니다.</p>
      <div className="row">
        <select className="select" aria-label="새 Use Case 기능구분" value={add.category} onChange={(e) => setAdd({ ...add, category: e.target.value })}>
          {functionCodes.map((f) => (
            <option key={f.code} value={f.code}>
              {f.code} {f.label}
            </option>
          ))}
        </select>
        <select className="select" aria-label="새 Use Case 담당 CSCI" value={add.deviceId} onChange={(e) => setAdd({ ...add, deviceId: e.target.value })}>
          <option value="">담당 CSCI 없음(체계)</option>
          {devices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.code} · {d.name}
            </option>
          ))}
        </select>
        {manualCode === null ? (
          <span className="row gap-1">
            <strong aria-label="새 Use Case 다음 식별자">{nextCode || "…"}</strong>
            <button className="btn btn-ghost" onClick={() => setManualCode(nextCode)}>
              직접 입력
            </button>
          </span>
        ) : (
          <span className="row gap-1">
            <input className="input" aria-label="새 Use Case 식별자" value={manualCode} onChange={(e) => setManualCode(e.target.value)} />
            <button className="btn btn-ghost" onClick={() => setManualCode(null)}>
              자동
            </button>
          </span>
        )}
        <input className="input flex-1" aria-label="새 Use Case명" placeholder="Use Case명" value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} />
        <button
          className="btn btn-primary"
          disabled={busy || manualCode === ""}
          onClick={() =>
            run(async () => {
              await api.post(base, { code: manualCode?.trim() || undefined, name: add.name.trim() || undefined, category: add.category, deviceId: add.deviceId || undefined });
              setAdd({ ...add, name: "" });
              setManualCode(null);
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
              <th scope="col">Use Case명</th>
              <th scope="col">관련 요구사항</th>
              <th scope="col"></th>
            </tr>
          </thead>
          <tbody>
            {items.map((u) =>
              edit?.id === u.id ? (
                <tr key={u.id}>
                  <td>
                    <input className="input" aria-label={`${u.code} 식별자 수정`} value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value })} />
                  </td>
                  <td>
                    {u.category ?? "-"} · {deviceLabel(u.deviceId)}
                  </td>
                  <td>
                    <input className="input" aria-label={`${u.code} Use Case명 수정`} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
                  </td>
                  <td>{u.requirementIds.join(", ") || "-"}</td>
                  <td>
                    <SaveCancel
                      busy={busy}
                      disabled={!edit.code.trim()}
                      label={u.code}
                      onCancel={() => setEdit(null)}
                      onSave={() =>
                        run(async () => {
                          await api.patch(`${base}/${u.id}`, { code: edit.code.trim() !== u.code ? edit.code.trim() : undefined, name: edit.name.trim() || null });
                          setEdit(null);
                        })
                      }
                    />
                  </td>
                </tr>
              ) : (
                <tr key={u.id}>
                  <td>{u.code}</td>
                  <td>
                    {u.category ?? "-"} · {deviceLabel(u.deviceId)}
                  </td>
                  <td>{u.name || "-"}</td>
                  <td>{u.requirementIds.join(", ") || <span className="badge badge-warning">미연결</span>}</td>
                  <td>
                    <RowActions
                      busy={busy}
                      label={u.code}
                      onEdit={() => setEdit({ id: u.id, code: u.code, name: u.name ?? "" })}
                      onDelete={() => run(async () => void (await deleteWithConfirm(`${base}/${u.id}`, `Use Case '${u.code}'을(를) 삭제할까요?${u.requirementIds.length ? ` 요구사항 ${u.requirementIds.length}건과의 연결도 함께 지워집니다.` : ""}`)))}
                    />
                  </td>
                </tr>
              )
            )}
          </tbody>
        </table>
        {items.length === 0 && <div className="empty-state">등록된 Use Case가 없습니다.</div>}
      </div>
    </Dialog>
  );
}
