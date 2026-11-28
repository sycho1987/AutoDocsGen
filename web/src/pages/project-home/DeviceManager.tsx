import { useState } from "react";
import type { Device, SoftwareUnit, SoftwareUnitLevel } from "../../api/types";
import { MermaidDiagram } from "../../components/MermaidDiagram";
import { buildWbsMermaidSource } from "../../lib/wbs";
import { EditFooter } from "../../components/EditCard";
import { deviceCode } from "../../lib/identifiers";
import { SoftwareUnitTree } from "./SoftwareUnitTree";
import { useUnsavedChanges } from "../../lib/unsavedChanges";

export function DeviceManager({
  devices,
  busy,
  expandedDeviceId,
  unitsByDevice,
  onAdd,
  onSetParent,
  onDelete,
  onUpdate,
  onToggleExpand,
  onAddUnit,
  onDeleteUnit,
  onUpdateUnit,
  editing: editMode,
  onClose,
}: {
  editing: boolean;
  onClose: () => void;
  devices: Device[];
  busy: boolean;
  expandedDeviceId: string | null;
  unitsByDevice: Record<string, SoftwareUnit[]>;
  onAdd: (id: string, name: string, parentDeviceId?: string, idCode?: string) => void;
  onSetParent: (deviceId: string, parentDeviceId: string | null) => void;
  onDelete: (deviceId: string, name: string) => void;
  onUpdate: (deviceId: string, patch: { id?: string; name?: string; idCode?: string | null }) => void;
  onToggleExpand: (deviceId: string) => void;
  onAddUnit: (deviceId: string, level: SoftwareUnitLevel, name: string, designIdentifier: string, parentUnitId?: string) => void;
  onDeleteUnit: (unitId: string) => void;
  onUpdateUnit: (unitId: string, patch: { name?: string; designIdentifier?: string }) => void;
}) {
  const [editing, setEditing] = useState<{ id: string; newId: string; name: string; idCode: string } | null>(null);
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [parentId, setParentId] = useState("");
  const [idCode, setIdCode] = useState("");
  const editedDevice = editing ? devices.find((d) => d.id === editing.id) : undefined;
  useUnsavedChanges(
    (!!editing && !!editedDevice && (editing.newId !== editedDevice.id || editing.name !== editedDevice.name || editing.idCode !== (editedDevice.idCode ?? ""))) ||
      !!id.trim() ||
      !!name.trim() ||
      !!idCode.trim() ||
      !!parentId
  );

  function submit() {
    if (!id || !name) return;
    onAdd(id, name, parentId || undefined, idCode.trim().toUpperCase() || undefined);
    setIdCode("");
    setId("");
    setName("");
    setParentId("");
  }

  return (
    <div className="stack">
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">식별자</th>
              <th scope="col">이름</th>
              <th scope="col">식별자 약어</th>
              <th scope="col">상위 장비</th>
              <th scope="col"></th>
            </tr>
          </thead>
          <tbody>
            {devices.map((d) => (
              <>
                <tr key={d.id}>
                  {editing?.id === d.id ? (
                    <>
                      <td>
                        <input className="input" aria-label={`${d.id} 식별자 수정`} value={editing.newId} onChange={(e) => setEditing({ ...editing, newId: e.target.value })} />
                      </td>
                      <td>
                        <input className="input" aria-label={`${d.id} 이름 수정`} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
                      </td>
                      <td>
                        <input className="input" aria-label={`${d.id} 식별자 약어 수정`} placeholder={deviceCode({ id: d.id, idCode: null })} value={editing.idCode} maxLength={10} onChange={(e) => setEditing({ ...editing, idCode: e.target.value.toUpperCase() })} />
                      </td>
                    </>
                  ) : (
                    <>
                      <td>{d.id}</td>
                      <td>{d.name}</td>
                      <td>{d.idCode ?? <span className="hint">{deviceCode(d)}(자동)</span>}</td>
                    </>
                  )}
                  <td>
                    {!editMode ? (
                      devices.find((o) => o.id === d.parentDeviceId)?.name ?? "(최상위)"
                    ) : (
                    <select
                      className="select"
                      aria-label={`${d.id} 상위 장비`}
                      value={d.parentDeviceId ?? ""}
                      disabled={busy}
                      onChange={(e) => onSetParent(d.id, e.target.value || null)}
                    >
                      <option value="">(최상위)</option>
                      {devices
                        .filter((o) => o.id !== d.id)
                        .map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.id} {o.name}
                          </option>
                        ))}
                    </select>
                    )}
                  </td>
                  <td>
                    <button className="btn btn-ghost" onClick={() => onToggleExpand(d.id)}>
                      {expandedDeviceId === d.id ? "CSC/CSU 접기" : "CSC/CSU 구성"}
                    </button>
                    {!editMode ? null : editing?.id === d.id ? (
                      <>
                        <button
                          className="btn btn-primary"
                          disabled={busy || !editing.newId.trim() || !editing.name.trim()}
                          onClick={() => {
                            const patch: { id?: string; name?: string; idCode?: string | null } = {};
                            if (editing.newId.trim() !== d.id) patch.id = editing.newId.trim();
                            if (editing.name.trim() !== d.name) patch.name = editing.name.trim();
                            if ((editing.idCode.trim() || null) !== (d.idCode ?? null)) patch.idCode = editing.idCode.trim() || null;
                            if (Object.keys(patch).length) onUpdate(d.id, patch);
                            setEditing(null);
                          }}
                        >
                          저장
                        </button>
                        <button className="btn btn-ghost" onClick={() => setEditing(null)}>
                          취소
                        </button>
                      </>
                    ) : (
                      <button className="btn btn-ghost" disabled={busy} aria-label={`${d.id} 수정`} onClick={() => setEditing({ id: d.id, newId: d.id, name: d.name, idCode: d.idCode ?? "" })}>
                        수정
                      </button>
                    )}
                    {editMode && (
                    <button className="btn btn-ghost text-danger" disabled={busy} aria-label={`${d.id} 삭제`} onClick={() => onDelete(d.id, d.name)}>
                      삭제
                    </button>
                    )}
                  </td>
                </tr>
                {expandedDeviceId === d.id && (
                  <tr key={`${d.id}-tree`}>
                    <td colSpan={5}>
                      <div className="stack gap-2">
                        <MermaidDiagram source={buildWbsMermaidSource(d.id, d.name, unitsByDevice[d.id] ?? [])} />
                        <SoftwareUnitTree
                          deviceId={d.id}
                          units={unitsByDevice[d.id] ?? []}
                          busy={busy}
                          onAddUnit={onAddUnit}
                          onDeleteUnit={onDeleteUnit}
                          onUpdateUnit={onUpdateUnit}
                          readOnly={!editMode}
                        />
                      </div>
                    </td>
                  </tr>
                )}
              </>
            ))}
          </tbody>
        </table>
        {devices.length === 0 && <div className="empty-state">등록된 CSCI/장비가 없습니다.{editMode ? "" : " 오른쪽 위 [편집]에서 추가하세요."}</div>}
      </div>
      {editMode && (
      <>
      <div className="row">
        <input className="input" aria-label="식별자 (예: HDEV-001)" placeholder="식별자 (예: HDEV-001)" value={id} onChange={(e) => setId(e.target.value)} />
        <input className="input flex-1" aria-label="이름" placeholder="이름" value={name} onChange={(e) => setName(e.target.value)} />
        <input className="input" aria-label="식별자 약어 (예: SRV)" placeholder="식별자 약어 (예: SRV)" value={idCode} maxLength={10} onChange={(e) => setIdCode(e.target.value.toUpperCase())} />
        <select className="select" aria-label="새 장비의 상위 장비" value={parentId} onChange={(e) => setParentId(e.target.value)}>
          <option value="">상위 장비 없음</option>
          {devices.map((o) => (
            <option key={o.id} value={o.id}>
              {o.id} {o.name}
            </option>
          ))}
        </select>
        <button className="btn btn-primary" disabled={busy || !id || !name} onClick={submit}>
          + 추가
        </button>
      </div>
      <EditFooter onCancel={() => { setEditing(null); onClose(); }} />
      </>
      )}
    </div>
  );
}
