import { useEffect, useState } from "react";
import { api } from "../../api/client";
import type { SoftwareUnit } from "../../api/types";

/** CSCI의 CSC/CSU 목록(CSCI가 없으면 빈 목록). */
export function useUnits(projectId: string, deviceId: string) {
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
