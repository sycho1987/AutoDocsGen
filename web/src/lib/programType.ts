import { useEffect, useState } from "react";
import { api } from "../api/client";
import type { ControlLevel, ManualVersionInfo, ProgramTypeInfo } from "../api/types";

// 사업 유형과 절차 적용 수준(엄격/유연). 규칙은 서버 services/programType.ts가 정하고 화면은 목록을 읽어 쓴다.

export const LEVEL_LABEL: Record<ControlLevel, string> = { STRICT: "엄격", FLEXIBLE: "유연" };
/** 수준 안내. 유연 필수 문서는 적용 규정마다 다르다(2024: SRS·SDD·STD, 2022: SRS·SDD·STP·STD·STR). */
export function levelHint(level: ControlLevel, flexibleDocs: string[] = ["SRS", "SDD", "STD"]): string {
  return level === "STRICT"
    ? "매뉴얼 테일러링 규칙을 그대로 적용합니다(필수 규격화 대상은 작성, 기본 작성 대상을 빼려면 사유)."
    : `${flexibleDocs.join("·")}만 필수이고 나머지 문서는 사유 없이 고르며, 검토회의 준비도의 미비는 경고로 표시됩니다.`;
}

export interface ProgramTypeCatalog {
  programTypes: ProgramTypeInfo[];
  flexibleRequiredDocs: string[];
  /** 적용 규정 목록과 기본값 */
  manualVersions: ManualVersionInfo[];
  defaultManualVersion: string;
}

export const MANUAL_2022 = "2022-12-02";
/** 적용 규정 이름(예: "2024-6호(2024.12.26.)") */
export const manualName = (catalog: ProgramTypeCatalog | null | undefined, code: string | undefined) => catalog?.manualVersions.find((m) => m.code === code)?.name ?? code ?? "";
/** 적용 규정의 유연 필수 문서 */
export const flexibleDocsOf = (catalog: ProgramTypeCatalog | null | undefined, code: string | undefined) => catalog?.manualVersions.find((m) => m.code === code)?.flexibleRequiredDocs ?? catalog?.flexibleRequiredDocs ?? ["SRS", "SDD", "STD"];
/** 시험 자료가 들어가는 문서와 절(안내 문구용). 2022-6호는 계획서·절차서·결과서 3종이다. */
export const testDocsLabel = (manualVersion: string | undefined) =>
  manualVersion === MANUAL_2022
    ? "소프트웨어통합시험계획서(STP) 6.2·8장, 시험절차서(STD) 5장·6장, 시험결과서(STR) 6장·7장"
    : "소프트웨어통합시험서(STD) 4.2 시험 목록·7장·9장 추적성 표";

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
