import { useEffect, useState } from "react";
import { api } from "../api/client";
import type { ControlLevel } from "../api/types";

export interface ProjectSummary {
  name: string;
  controlLevel: ControlLevel;
  /** 적용 규정(매뉴얼 판). 불러오기 전에는 undefined */
  manualVersion?: string;
}

/** 프로젝트 이름(홈 링크용)과 절차 적용 수준·적용 규정. 불러오는 동안·실패하면 "프로젝트"·엄격. */
export function useProjectSummary(projectId: string | undefined): ProjectSummary {
  const [summary, setSummary] = useState<ProjectSummary>({ name: "프로젝트", controlLevel: "STRICT" });
  useEffect(() => {
    if (!projectId) return;
    let alive = true;
    api
      .get<{ name: string; controlLevel?: ControlLevel; manualVersion?: string }>(`/projects/${projectId}`)
      .then((p) => alive && setSummary({ name: p.name, controlLevel: p.controlLevel ?? "STRICT", manualVersion: p.manualVersion }))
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
