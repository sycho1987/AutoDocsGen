import { useEffect, useState } from "react";
import { api } from "../api/client";
import type { Capability, ProjectAccess } from "../api/types";

// 이 프로젝트에서 내 역할과 권한. 화면이 버튼을 막는 데 쓴다(서버는 모든 요청을 따로 검사한다).
export function useProjectAccess(projectId: string | undefined) {
  const [loaded, setLoaded] = useState<{ projectId: string; access: ProjectAccess } | null>(null);
  useEffect(() => {
    if (!projectId) return;
    api.get<ProjectAccess>(`/projects/${projectId}/access`).then((access) => setLoaded({ projectId, access })).catch(() => setLoaded(null));
  }, [projectId]);
  const access = loaded && loaded.projectId === projectId ? loaded.access : null;
  return { access, loaded: access !== null, can: (c: Capability) => Boolean(access?.capabilities.includes(c)) };
}
