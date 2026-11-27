import { useEffect, useState } from "react";
import { api } from "../api/client";
import type { ControlLevel, ProgramTypeInfo } from "../api/types";

// 사업 유형과 절차 적용 수준(엄격/유연). 규칙은 서버 services/programType.ts가 정하고 화면은 목록을 읽어 쓴다.

export const LEVEL_LABEL: Record<ControlLevel, string> = { STRICT: "엄격", FLEXIBLE: "유연" };
export const LEVEL_HINT: Record<ControlLevel, string> = {
  STRICT: "매뉴얼 테일러링 규칙을 그대로 적용합니다(필수 규격화 대상은 작성, 기본 작성 대상을 빼려면 사유).",
  FLEXIBLE: "SRS·SDD·STD만 필수이고 나머지 문서는 사유 없이 고르며, 검토회의 준비도의 미비는 경고로 표시됩니다.",
};

export interface ProgramTypeCatalog {
  programTypes: ProgramTypeInfo[];
  flexibleRequiredDocs: string[];
}

let cache: Promise<ProgramTypeCatalog> | null = null;

/** 사업 유형 목록(한 번만 읽는다). 불러오기 전에는 null. */
export function useProgramTypes(): ProgramTypeCatalog | null {
  const [catalog, setCatalog] = useState<ProgramTypeCatalog | null>(null);
  useEffect(() => {
    let alive = true;
    cache ??= api.get<ProgramTypeCatalog>("/document-types/program-types");
    cache
      .then((c) => alive && setCatalog(c))
      .catch(() => {
        cache = null;
      });
    return () => {
      alive = false;
    };
  }, []);
  return catalog;
}

export interface ProgramControl {
  programType: string;
  controlLevel: ControlLevel;
  controlLevelReason: string;
}

export const defaultLevelOf = (types: ProgramTypeInfo[], code: string): ControlLevel => types.find((t) => t.code === code)?.defaultLevel ?? "STRICT";
export const programTypeName = (types: ProgramTypeInfo[] | undefined, code: string) => types?.find((t) => t.code === code)?.name ?? code;

/** 유형의 기본 수준과 다른데 사유가 없으면 안내 문구, 아니면 null(서버도 같은 규칙으로 422). */
export function controlError(types: ProgramTypeInfo[], c: ProgramControl): string | null {
  return c.controlLevel !== defaultLevelOf(types, c.programType) && !c.controlLevelReason.trim() ? "유형의 기본 수준과 다르게 정하려면 사유를 입력하세요." : null;
}

/** 요청 본문: 기본 수준과 같으면 사유를 보내지 않는다. */
export function controlPayload(types: ProgramTypeInfo[], c: ProgramControl) {
  const differs = c.controlLevel !== defaultLevelOf(types, c.programType);
  return { programType: c.programType, controlLevel: c.controlLevel, controlLevelReason: differs ? c.controlLevelReason.trim() : undefined };
}
