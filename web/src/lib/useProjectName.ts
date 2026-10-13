import { useEffect, useState } from "react";
import { api } from "../api/client";

/** 프로젝트 이름(브레드크럼용). 불러오는 동안·실패하면 "프로젝트". */
export function useProjectName(projectId: string | undefined): string {
  const [name, setName] = useState("프로젝트");
  useEffect(() => {
    if (!projectId) return;
    let alive = true;
    api
      .get<{ name: string }>(`/projects/${projectId}`)
      .then((p) => alive && setName(p.name))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [projectId]);
  return name;
}
