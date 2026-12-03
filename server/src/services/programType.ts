import { QueryableClient } from "../db";
import { DEFAULT_MANUAL_VERSION, flexibleRequiredDocs, ManualVersion } from "./manualVersions";

type Queryable = Pick<QueryableClient, "query">;

// 사업 유형과 절차 적용 수준(엄격/유연).
// 근거: 「무기체계 소프트웨어 개발 및 관리 매뉴얼」(개정안) 1장 3.나(적용 대상)와 5.라
// (핵심기술·핵심SW(시험개발), 부품국산화(핵심부품)는 관련부서 협의로 프로세스·기술문서를 테일러링할 수 있다).
// 체계개발·성능개량은 매뉴얼 절차를 그대로(엄격), 기술연구 성격의 사업은 느슨하게(유연) 적용하는 것이 기본값이다.
// "미래도전"은 매뉴얼에 나오지 않으며 사용자 결정으로 유연에 둔다.
// 유형과 수준은 프로젝트를 만들 때만 정한다(바꾸려면 복제). 기본값과 다른 수준은 사유를 남긴다.

export const CONTROL_LEVELS = ["STRICT", "FLEXIBLE"] as const;
export type ControlLevel = (typeof CONTROL_LEVELS)[number];

export const PROGRAM_TYPES = [
  { code: "SYSTEM_DEV", name: "체계개발", defaultLevel: "STRICT" },
  { code: "PERFORMANCE_UPGRADE", name: "성능개량", defaultLevel: "STRICT" },
  { code: "EXPLORATORY_DEV", name: "탐색개발", defaultLevel: "FLEXIBLE" },
  { code: "CORE_TECH", name: "핵심기술(시험개발)", defaultLevel: "FLEXIBLE" },
  { code: "CORE_SW", name: "핵심SW(시험개발)", defaultLevel: "FLEXIBLE" },
  { code: "PARTS_LOCALIZATION", name: "부품국산화(핵심부품)", defaultLevel: "FLEXIBLE" },
  { code: "BASIC_RESEARCH", name: "기초·응용연구", defaultLevel: "FLEXIBLE" },
  { code: "FUTURE_CHALLENGE", name: "미래도전", defaultLevel: "FLEXIBLE" },
] as const satisfies readonly { code: string; name: string; defaultLevel: ControlLevel }[];
export type ProgramType = (typeof PROGRAM_TYPES)[number]["code"];
export const PROGRAM_TYPE_CODES = PROGRAM_TYPES.map((t) => t.code) as [ProgramType, ...ProgramType[]];

/** 유연 프로젝트의 필수 문서(사용자 결정, 빼려면 사유): 2024-6호는 SRS·SDD·STD, 2022-6호는 SRS·SDD·STP·STD·STR(services/manualVersions.ts). 나머지 문서는 사유 없이 고르거나 뺄 수 있다. */
export const FLEXIBLE_REQUIRED_DOCS = flexibleRequiredDocs(DEFAULT_MANUAL_VERSION);

export function defaultLevelOf(programType: string): ControlLevel {
  return PROGRAM_TYPES.find((t) => t.code === programType)?.defaultLevel ?? "STRICT";
}

export const isControlLevel = (v: unknown): v is ControlLevel => CONTROL_LEVELS.includes(v as ControlLevel);
export const isProgramType = (v: unknown): v is ProgramType => PROGRAM_TYPE_CODES.includes(v as ProgramType);

/** 문서 종류 규칙을 프로젝트 수준에 맞게 바꾼다. 유연이면 그 규정의 유연 필수 문서만 필수·기본 작성이고 나머지는 선택이다. */
export function effectiveDocRule<T extends { code: string; defaultTarget: boolean; standardizationRequired: boolean }>(rule: T, level: ControlLevel, version: ManualVersion = DEFAULT_MANUAL_VERSION): T {
  if (level === "STRICT") return rule;
  const required = flexibleRequiredDocs(version).includes(rule.code);
  return { ...rule, defaultTarget: required, standardizationRequired: required };
}

/** 검토회의 코드 목록 문자열('SFR,TRR')을 배열로. */
export const parseMilestoneList = (v: string | null | undefined): string[] => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : []);

export interface ProjectControl {
  programType: ProgramType;
  controlLevel: ControlLevel;
  /** 유연 프로젝트에서 열지 않는 검토회의(엄격이면 항상 빈 목록) */
  skippedMilestones: string[];
}

export async function loadProjectControl(db: Queryable, projectId: string): Promise<ProjectControl> {
  const row = (await db.query(`SELECT program_type AS "programType", control_level AS "controlLevel", skipped_milestones AS "skipped" FROM projects WHERE id = $1`, [projectId])).rows[0];
  const controlLevel: ControlLevel = isControlLevel(row?.controlLevel) ? row.controlLevel : "STRICT";
  return {
    programType: isProgramType(row?.programType) ? row.programType : "SYSTEM_DEV",
    controlLevel,
    skippedMilestones: controlLevel === "FLEXIBLE" ? parseMilestoneList(row?.skipped) : [],
  };
}
