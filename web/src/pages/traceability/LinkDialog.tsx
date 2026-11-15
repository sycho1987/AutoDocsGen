import { useState } from "react";
import { api } from "../../api/client";
import type { DesignItem, RequirementItem, TestCase, TraceLink } from "../../api/traceability-types";
import type { Device, SoftwareUnit } from "../../api/types";
import { type Common, Dialog, RowActions, SaveCancel } from "./dialogParts";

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
    const units = await api.get<SoftwareUnit[]>(`/projects/${projectId}/devices/${encodeURIComponent(deviceId)}/units`);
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
