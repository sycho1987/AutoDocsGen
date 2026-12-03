import { useState } from "react";
import type { SoftwareUnit, SoftwareUnitLevel } from "../../api/types";
import { useUnsavedChanges } from "../../lib/unsavedChanges";

export function SoftwareUnitTree({
  deviceId,
  units,
  busy,
  onAddUnit,
  onDeleteUnit,
  onUpdateUnit,
  readOnly = false,
}: {
  readOnly?: boolean;
  deviceId: string;
  units: SoftwareUnit[];
  busy: boolean;
  onAddUnit: (deviceId: string, level: SoftwareUnitLevel, name: string, designIdentifier: string, parentUnitId?: string) => void;
  onDeleteUnit: (unitId: string) => void;
  onUpdateUnit: (unitId: string, patch: { name?: string; designIdentifier?: string }) => void;
}) {
  const [editing, setEditing] = useState<{ id: string; name: string; identifier: string } | null>(null);
  const [cscName, setCscName] = useState("");
  const [cscIdentifier, setCscIdentifier] = useState("");
  const [csuDrafts, setCsuDrafts] = useState<Record<string, { name: string; identifier: string }>>({});

  const cscs = units.filter((u) => u.level === "CSC");
  const editedUnit = editing ? units.find((u) => u.id === editing.id) : undefined;
  useUnsavedChanges(
    (!!editing && !!editedUnit && (editing.name !== editedUnit.name || editing.identifier !== (editedUnit.designIdentifier ?? ""))) ||
      !!cscName.trim() ||
      !!cscIdentifier.trim() ||
      Object.values(csuDrafts).some((d) => d.name.trim() || d.identifier.trim())
  );

  function csuDraft(cscId: string) {
    return csuDrafts[cscId] ?? { name: "", identifier: "" };
  }

  // CSC/CSU 한 줄: 보기 ↔ 수정(이름·설계식별자) 전환, 삭제
  function unitLine(u: SoftwareUnit, label: "CSC" | "CSU") {
    if (editing?.id === u.id) {
      const unchanged = editing.name.trim() === u.name && editing.identifier.trim() === (u.designIdentifier ?? "");
      return (
        <div className="row">
          <input className="input" aria-label={`${u.name} 이름 수정`} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
          <input className="input" aria-label={`${u.name} 설계식별자 수정`} placeholder="설계식별자(비우면 자동 부여)" value={editing.identifier} onChange={(e) => setEditing({ ...editing, identifier: e.target.value })} />
          <button
            className="btn btn-primary"
            disabled={busy || !editing.name.trim() || unchanged}
            onClick={() => {
              onUpdateUnit(u.id, { name: editing.name.trim(), designIdentifier: editing.identifier.trim() });
              setEditing(null);
            }}
          >
            저장
          </button>
          <button className="btn btn-ghost" onClick={() => setEditing(null)}>
            취소
          </button>
        </div>
      );
    }
    return (
      <div className="row between">
        {label === "CSC" ? (
          <strong>
            CSC · {u.name} {u.designIdentifier && <span className="hint">({u.designIdentifier})</span>}
          </strong>
        ) : (
          <span>
            CSU · {u.name} {u.designIdentifier && <span className="hint">({u.designIdentifier})</span>}
          </span>
        )}
        {!readOnly && (
        <span className="row gap-1">
          <button className="btn btn-ghost" disabled={busy} aria-label={`${u.name} 수정`} onClick={() => setEditing({ id: u.id, name: u.name, identifier: u.designIdentifier ?? "" })}>
            수정
          </button>
          <button className="btn btn-ghost" disabled={busy} aria-label={`${u.name} 삭제`} onClick={() => onDeleteUnit(u.id)}>
            삭제
          </button>
        </span>
        )}
      </div>
    );
  }

  return (
    <div className="stack p-3 sunken">
      {cscs.length === 0 && <p className="hint">등록된 CSC(소프트웨어 구성품)가 없습니다.{readOnly ? "" : ""}</p>}
      {cscs.map((csc) => (
        <div key={csc.id} className="stack gap-1">
          {unitLine(csc, "CSC")}
          <div className="stack gap-1 pl-5">
            {units
              .filter((u) => u.level === "CSU" && u.parentUnitId === csc.id)
              .map((csu) => (
                <div key={csu.id}>{unitLine(csu, "CSU")}</div>
              ))}
            {!readOnly && (
            <div className="row">
              <input
                className="input"
                placeholder="CSU 이름"
                value={csuDraft(csc.id).name}
                onChange={(e) => setCsuDrafts((prev) => ({ ...prev, [csc.id]: { ...csuDraft(csc.id), name: e.target.value } }))}
              />
              <input
                className="input"
                placeholder="설계식별자(비우면 자동 부여)"
                value={csuDraft(csc.id).identifier}
                onChange={(e) =>
                  setCsuDrafts((prev) => ({ ...prev, [csc.id]: { ...csuDraft(csc.id), identifier: e.target.value } }))
                }
              />
              <button
                className="btn btn-tertiary"
                disabled={busy || !csuDraft(csc.id).name}
                onClick={() => {
                  const draft = csuDraft(csc.id);
                  onAddUnit(deviceId, "CSU", draft.name, draft.identifier, csc.id);
                  setCsuDrafts((prev) => ({ ...prev, [csc.id]: { name: "", identifier: "" } }));
                }}
              >
                + CSU 추가
              </button>
            </div>
            )}
          </div>
        </div>
      ))}
      {!readOnly && (
      <div className="row">
        <input className="input" aria-label="CSC 이름" placeholder="CSC 이름" value={cscName} onChange={(e) => setCscName(e.target.value)} />
        <input
          className="input"
          aria-label="설계식별자(비우면 자동 부여)" placeholder="설계식별자(비우면 자동 부여)"
          value={cscIdentifier}
          onChange={(e) => setCscIdentifier(e.target.value)}
        />
        <button
          className="btn btn-tertiary"
          disabled={busy || !cscName}
          onClick={() => {
            onAddUnit(deviceId, "CSC", cscName, cscIdentifier);
            setCscName("");
            setCscIdentifier("");
          }}
        >
          + CSC 추가
        </button>
      </div>
      )}
    </div>
  );
}
