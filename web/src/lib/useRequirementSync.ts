import { useCallback, useEffect, useState } from "react";
import { api } from "../api/client";
import type { ProjectDocument, RequirementSyncFailure } from "../api/types";

/** 요구사항 자료를 문서에 반영하지 못한 문서와 다시 반영(서버 메모리 기록, 서버를 다시 켜면 사라진다). */
export function useRequirementSync(projectId: string, refreshKey: unknown) {
  const [failures, setFailures] = useState<RequirementSyncFailure[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    let alive = true;
    api
      .get<{ failures: RequirementSyncFailure[] }>(`/projects/${projectId}/requirement-sync`)
      .then((r) => alive && setFailures(r.failures))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [projectId, refreshKey]);
  const retry = useCallback(async () => {
    setBusy(true);
    setMessage(null);
    try {
      const r = await api.post<{ failures: RequirementSyncFailure[] }>(`/projects/${projectId}/requirement-sync`, {});
      setFailures(r.failures);
      setMessage(r.failures.length === 0 ? { ok: true, text: "모든 문서에 다시 반영했습니다." } : { ok: false, text: `아직 ${r.failures.length}개 문서에 반영하지 못했습니다. 계속되면 관리자에게 서버 기록을 확인해 달라고 하세요.` });
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : "다시 반영하지 못했습니다." });
    } finally {
      setBusy(false);
    }
  }, [projectId]);
  return { failures, busy, message, retry };
}

export const docLabel = (f: RequirementSyncFailure, documents: ProjectDocument[] | null) => {
  const d = documents?.find((x) => x.id === f.documentId);
  return d?.deviceName ? `${f.documentTypeCode}(${d.deviceName})` : f.documentTypeCode;
};
