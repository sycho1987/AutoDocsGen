

/** 자동 생성 표시(payload.generator.kind)에 따른 안내 문구 */
export const GENERATOR_SOURCE: Record<string, string> = {
  "csci-structure": "CSCI/CSC/CSU 구성 기반",
  "csci-structure-table": "CSCI/CSC/CSU 구성 기반",
  "hw-family": "장비 계층 기반",
  "hw-sw-link": "장비·CSC 구성 기반",
  "interface-diagram": "인터페이스 목록 표 기반",
  "organization-chart": "참가조직 표 기반",
  "schedule-gantt": "시험 세부 일정 표 기반",
};

export const sourceOf = (kind: string) => GENERATOR_SOURCE[kind] ?? "다른 데이터 기반";
