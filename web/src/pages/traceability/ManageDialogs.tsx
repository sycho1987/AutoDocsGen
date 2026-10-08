import { useState, type ReactNode } from "react";
import { api, ApiError } from "../../api/client";
import type { DesignItem, RequirementItem, TestCase, TraceLink } from "../../api/traceability-types";
import type { Device, SoftwareUnit } from "../../api/types";
import { Modal } from "../../components/Modal";

// 요구사항·설계·시험 식별자와 추적 연결을 한 창에서 목록으로 보며 추가·수정·삭제한다.
// 창의 공통 모양: 위쪽 추가 줄 → 목록(행마다 수정/삭제, 수정은 그 행이 입력 칸으로 바뀌고 저장/취소). 창은 오른쪽 위 [닫기]·Esc로 닫는다.

export const REQUIREMENT_CATEGORIES = ["SFR", "IEIR", "IDR", "SSR", "ECRR", "SQR", "ETR"];
export const DESIGN_TYPES: Record<string, string> = { STRUCTURE: "구조", INTERFACE: "인터페이스", DATABASE: "데이터베이스" };

interface Common {
  projectId: string;
  busy: boolean;
  /** 요청을 실행하고 끝나면 목록·표를 다시 불러온다(TraceabilityPage) */
  run: (action: () => Promise<void>) => Promise<void>;
  onClose: () => void;
}

/** 삭제: 확인 → 연결이 딸려 있으면(409) 영향을 알리고 한 번 더 확인 */
async function deleteWithConfirm(path: string, label: string): Promise<boolean> {
  try {
    if (!window.confirm(`${label}을(를) 삭제할까요?`)) return false;
    await api.delete(path);
  } catch (err) {
    if (!(err instanceof ApiError) || err.status !== 409) throw err;
    if (!window.confirm(`${err.detail ?? err.message}\n\n계속 삭제할까요?`)) return false;
    await api.delete(`${path}?confirm=true`);
  }
  return true;
}

const dialogStyle = { width: "min(96rem, 100%)", height: "auto", maxHeight: "90vh" } as const;

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <Modal title={title} onClose={onClose} panelStyle={dialogStyle}>
      <div className="stack">{children}</div>
    </Modal>
  );
}

function RowActions({ busy, label, onEdit, onDelete }: { busy: boolean; label: string; onEdit: () => void; onDelete: () => void }) {
  return (
    <div className="row gap-1">
      <button className="btn btn-ghost" disabled={busy} aria-label={`${label} 수정`} onClick={onEdit}>
        수정
      </button>
      <button className="btn btn-ghost text-danger" disabled={busy} aria-label={`${label} 삭제`} onClick={onDelete}>
        삭제
      </button>
    </div>
  );
}

function SaveCancel({ busy, disabled, label, onSave, onCancel }: { busy: boolean; disabled?: boolean; label: string; onSave: () => void; onCancel: () => void }) {
  return (
    <div className="row gap-1">
      <button className="btn btn-primary" disabled={busy || disabled} aria-label={`${label} 저장`} onClick={onSave}>
        저장
      </button>
      <button className="btn btn-ghost" onClick={onCancel}>
        취소
      </button>
    </div>
  );
}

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

// ───────────────────────── 추적 연결 ─────────────────────────
interface LinkDraft {
  requirementId: string;
  designId: string;
  testId: string;
  deviceId: string;
  softwareUnitId: string;
}
const EMPTY_LINK: LinkDraft = { requirementId: "", designId: "", testId: "", deviceId: "", softwareUnitId: "" };

export function LinkDialog({
  projectId,
  busy,
  run,
  onClose,
  links,
  requirements,
  designItems,
  testCases,
  devices,
}: Common & { links: TraceLink[]; requirements: RequirementItem[]; designItems: DesignItem[]; testCases: TestCase[]; devices: Device[] }) {
  const [add, setAdd] = useState<LinkDraft>(EMPTY_LINK);
  const [edit, setEdit] = useState<{ id: string; draft: LinkDraft } | null>(null);
  const [unitsByDevice, setUnitsByDevice] = useState<Record<string, SoftwareUnit[]>>({});

  async function ensureUnits(deviceId: string) {
    if (!deviceId || unitsByDevice[deviceId]) return;
    const units = await api.get<SoftwareUnit[]>(`/projects/${projectId}/devices/${deviceId}/units`);
    setUnitsByDevice((prev) => ({ ...prev, [deviceId]: units }));
  }

  function fields(draft: LinkDraft, set: (d: LinkDraft) => void, label: string) {
    const units = unitsByDevice[draft.deviceId] ?? [];
    return (
      <>
        <select className="select" aria-label={`${label} 요구사항`} value={draft.requirementId} onChange={(e) => set({ ...draft, requirementId: e.target.value })}>
          <option value="">요구사항 선택 (필수)</option>
          {requirements.map((r) => (
            <option key={r.id} value={r.id}>
              {r.id}
            </option>
          ))}
        </select>
        <select className="select" aria-label={`${label} 설계 식별자`} value={draft.designId} onChange={(e) => set({ ...draft, designId: e.target.value })}>
          <option value="">설계 없음</option>
          {designItems.map((d) => (
            <option key={d.id} value={d.id}>
              {d.id}
            </option>
          ))}
        </select>
        <select className="select" aria-label={`${label} 시험 식별자`} value={draft.testId} onChange={(e) => set({ ...draft, testId: e.target.value })}>
          <option value="">시험 없음</option>
          {testCases.map((t) => (
            <option key={t.id} value={t.id}>
              {t.id}
            </option>
          ))}
        </select>
        <select
          className="select"
          aria-label={`${label} CSCI/장비`}
          value={draft.deviceId}
          onChange={(e) => {
            void ensureUnits(e.target.value);
            set({ ...draft, deviceId: e.target.value, softwareUnitId: "" });
          }}
        >
          <option value="">CSCI(장비) 없음</option>
          {devices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.id} · {d.name}
            </option>
          ))}
        </select>
        <select className="select" aria-label={`${label} CSC/CSU`} value={draft.softwareUnitId} disabled={!draft.deviceId} onChange={(e) => set({ ...draft, softwareUnitId: e.target.value })}>
          <option value="">CSC/CSU 없음</option>
          {units.map((u) => (
            <option key={u.id} value={u.id}>
              {u.level} · {u.name}
            </option>
          ))}
        </select>
      </>
    );
  }

  const unitLabel = (l: TraceLink) => (l.softwareUnitName ? `${l.softwareUnitLevel} · ${l.softwareUnitName}` : "-");

  return (
    <Dialog title="추적 연결 관리" onClose={onClose}>
      <p className="hint">등록된 식별자 중에서 골라 요구사항에 설계·시험·CSCI·CSC/CSU를 연결합니다. 설계·시험·CSCI는 선택하지 않으면 "-"로 표시됩니다.</p>
      <div className="stack gap-1">
        <strong>새 연결</strong>
        <div className="row">
          {fields(add, setAdd, "새 연결")}
          <button
            className="btn btn-primary"
            disabled={busy || !add.requirementId}
            onClick={() =>
              run(async () => {
                await api.post("/traceability-links", {
                  requirementId: add.requirementId,
                  designId: add.designId || undefined,
                  testId: add.testId || undefined,
                  deviceId: add.deviceId || undefined,
                  softwareUnitId: add.softwareUnitId || undefined,
                });
                setAdd(EMPTY_LINK);
              })
            }
          >
            + 연결 추가
          </button>
        </div>
      </div>
      <div className="table-wrap scroll-y-30rem dialog-table">
        <table>
          <thead>
            <tr>
              <th scope="col">요구사항</th>
              <th scope="col">설계</th>
              <th scope="col">시험</th>
              <th scope="col">CSCI/장비</th>
              <th scope="col">CSC/CSU</th>
              <th scope="col"></th>
            </tr>
          </thead>
          <tbody>
            {links.map((l) => {
              const label = `${l.requirementId}→${l.designId ?? "-"}→${l.testId ?? "-"}`;
              return edit?.id === l.id ? (
                <tr key={l.id}>
                  <td colSpan={5}>
                    <div className="row gap-1">{fields(edit.draft, (draft) => setEdit({ id: l.id, draft }), `${label} 수정`)}</div>
                  </td>
                  <td>
                    <SaveCancel
                      busy={busy}
                      disabled={!edit.draft.requirementId}
                      label={label}
                      onCancel={() => setEdit(null)}
                      onSave={() =>
                        run(async () => {
                          await api.patch(`/traceability-links/${l.id}`, {
                            requirementId: edit.draft.requirementId,
                            designId: edit.draft.designId || null,
                            testId: edit.draft.testId || null,
                            deviceId: edit.draft.deviceId || null,
                            softwareUnitId: edit.draft.softwareUnitId || null,
                          });
                          setEdit(null);
                        })
                      }
                    />
                  </td>
                </tr>
              ) : (
                <tr key={l.id}>
                  <td>{l.requirementId}</td>
                  <td>{l.designId ?? "-"}</td>
                  <td>{l.testId ?? "-"}</td>
                  <td>{l.deviceId ? `${l.deviceId}${l.deviceName ? ` · ${l.deviceName}` : ""}` : "-"}</td>
                  <td>{unitLabel(l)}</td>
                  <td>
                    <RowActions
                      busy={busy}
                      label={label}
                      onEdit={() => {
                        void ensureUnits(l.deviceId ?? "");
                        setEdit({ id: l.id, draft: { requirementId: l.requirementId, designId: l.designId ?? "", testId: l.testId ?? "", deviceId: l.deviceId ?? "", softwareUnitId: l.softwareUnitId ?? "" } });
                      }}
                      onDelete={() =>
                        run(async () => {
                          if (!window.confirm(`연결 '${label}'을(를) 삭제할까요?`)) return;
                          await api.delete(`/traceability-links/${l.id}`);
                        })
                      }
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {links.length === 0 && <div className="empty-state">등록된 추적 연결이 없습니다.</div>}
      </div>
    </Dialog>
  );
}
