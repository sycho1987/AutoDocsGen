import { useEffect, useState } from "react";
import { api } from "../api/client";
import type { FunctionCode, RequirementMeta } from "../api/traceability-types";

// 식별자 규칙은 서버(services/identifiers.ts) 하나다: CSCI 약어는 장비 응답의 code·autoCode, 기능구분은 requirement-meta의 functionCodes.

// 기능구분 목록은 서버 전체에서 같으므로 한 번만 받는다.
let cached: Promise<FunctionCode[]> | null = null;

/** 기능구분(SFR·IEIR …) 목록. 받기 전에는 빈 목록이다. */
export function useFunctionCodes(projectId: string): FunctionCode[] {
  const [codes, setCodes] = useState<FunctionCode[]>([]);
  useEffect(() => {
    let live = true;
    cached ??= api.get<RequirementMeta>(`/projects/${encodeURIComponent(projectId)}/requirement-meta`).then((m) => m.functionCodes);
    cached
      .then((c) => live && setCodes(c))
      .catch(() => {
        cached = null;
      });
    return () => {
      live = false;
    };
  }, [projectId]);
  return codes;
}
