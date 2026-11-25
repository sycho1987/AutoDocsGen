import { useEffect, useState } from "react";
import { api } from "../api/client";
import type { ControlLevel } from "../api/types";

/** 프로젝트 이름(홈 링크용)과 절차 적용 수준. 불러오는 동안·실패하면 "프로젝트"·엄격. */
export function useProjectSummary(projectId: string | undefined): { name: string; controlLevel: ControlLevel } {
  const [summary, setSummary] = useState<{ name: string; controlLevel: ControlLevel }>({ name: "프로젝트", controlLevel: "STRICT" });
  useEffect(() => {
    if (!projectId) return;
    let alive = true;
    api
      .get<{ name: string; controlLevel?: ControlLevel }>(`/projects/${projectId}`)
      .then((p) => alive && setSummary({ name: p.name, controlLevel: p.controlLevel ?? "STRICT" }))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [projectId]);
  return summary;
}

/** 프로젝트 이름(홈 링크용). 불러오는 동안·실패하면 "프로젝트". */
export function useProjectName(projectId: string | undefined): string {
  return useProjectSummary(projectId).name;
}
