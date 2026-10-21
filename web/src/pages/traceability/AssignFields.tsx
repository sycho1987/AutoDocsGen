import { useEffect, useState } from "react";
import { api } from "../../api/client";
import type { Device, SoftwareUnit } from "../../api/types";
import { deviceCode, FUNCTION_CODES } from "../../lib/identifiers";

// 요구사항·설계·시험 입력의 공통 부품: 기능구분, 담당 CSCI, 담당 CSC/CSU(둘 다 선택 — 지정하지 않으면 체계 수준)와
// 다음 식별자 추천(식별자 규칙대로 서버가 번호를 붙인다. 직접 입력도 가능).
import { type Assign } from "./assign";

function useUnits(projectId: string, deviceId: string) {
  const [loaded, setLoaded] = useState<{ deviceId: string; units: SoftwareUnit[] } | null>(null);
  useEffect(() => {
    if (!deviceId) return;
    let live = true;
    api.get<SoftwareUnit[]>(`/projects/${projectId}/devices/${encodeURIComponent(deviceId)}/units`).then((units) => live && setLoaded({ deviceId, units })).catch(() => live && setLoaded({ deviceId, units: [] }));
    return () => {
      live = false;
    };
  }, [projectId, deviceId]);
  return deviceId && loaded?.deviceId === deviceId ? loaded.units : [];
}

export function AssignFields({
  projectId,
  devices,
  value,
  onChange,
  name,
  categoryOptional,
}: {
  projectId: string;
  devices: Device[];
  value: Assign;
  onChange: (next: Assign) => void;
  /** 접근성 이름에 붙일 대상(예: "새 요구사항", "R-SRV-SFR-101") */
  name: string;
  /** 설계·시험은 기능구분을 비워 둘 수 있다(식별자는 SFR로 부여) */
  categoryOptional?: boolean;
}) {
  const units = useUnits(projectId, value.deviceId);
  return (
    <>
      <select className="select" aria-label={`${name} 기능구분`} value={value.category} onChange={(e) => onChange({ ...value, category: e.target.value })}>
        {categoryOptional && <option value="">기능구분 없음(SFR)</option>}
        {FUNCTION_CODES.map((f) => (
          <option key={f.code} value={f.code}>
            {f.code} {f.label}
          </option>
        ))}
      </select>
      <select className="select" aria-label={`${name} 담당 CSCI`} value={value.deviceId} onChange={(e) => onChange({ ...value, deviceId: e.target.value, unitId: "" })}>
        <option value="">담당 CSCI 없음(체계)</option>
        {devices.map((d) => (
          <option key={d.id} value={d.id}>
            {deviceCode(d)} · {d.name}
          </option>
        ))}
      </select>
      <select className="select" aria-label={`${name} 담당 CSC/CSU`} value={value.unitId} disabled={!value.deviceId} onChange={(e) => onChange({ ...value, unitId: e.target.value })}>
        <option value="">담당 CSC/CSU 없음</option>
        {units.map((u) => (
          <option key={u.id} value={u.id}>
            {u.level} · {u.name}
          </option>
        ))}
      </select>
    </>
  );
}

/** 새 항목의 식별자: 규칙대로 부여될 다음 식별자를 보여 주고, [직접 입력]을 고르면 입력 칸으로 바꾼다. */
export function IdInput({
  projectId,
  kind,
  assign,
  refreshKey,
  manualId,
  onManualId,
  name,
}: {
  projectId: string;
  kind: "requirement" | "design" | "test";
  assign: Assign;
  refreshKey: unknown;
  manualId: string | null;
  onManualId: (v: string | null) => void;
  name: string;
}) {
  const [next, setNext] = useState<string>("…");
  useEffect(() => {
    let live = true;
    const q = new URLSearchParams({ kind, category: assign.category || "SFR" });
    if (assign.deviceId) q.set("deviceId", assign.deviceId);
    if (assign.unitId) q.set("unitId", assign.unitId);
    api.get<{ id: string }>(`/projects/${projectId}/identifiers/next?${q}`).then((r) => live && setNext(r.id)).catch(() => live && setNext("(번호를 모두 사용 중)"));
    return () => {
      live = false;
    };
  }, [projectId, kind, assign.category, assign.deviceId, assign.unitId, refreshKey]);
  return manualId === null ? (
    <span className="row gap-1">
      <span className="badge badge-neutral" aria-label={`${name} 다음 식별자`}>
        {next}
      </span>
      <button type="button" className="btn btn-ghost" onClick={() => onManualId(next.startsWith("(") || next === "…" ? "" : next)}>
        직접 입력
      </button>
    </span>
  ) : (
    <span className="row gap-1">
      <input className="input" aria-label={`${name} 식별자`} placeholder="식별자 직접 입력" value={manualId} onChange={(e) => onManualId(e.target.value)} />
      <button type="button" className="btn btn-ghost" onClick={() => onManualId(null)}>
        자동 부여
      </button>
    </span>
  );
}
