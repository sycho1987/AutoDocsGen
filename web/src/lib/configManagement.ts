import type { BaselineType, CrControlClass, CrStatus } from "../api/types";

// 형상관리 화면의 이름표. 규칙은 서버(services/configBaselines.ts, services/changeRequests.ts)에 있다.

export const BASELINE_LABEL: Record<BaselineType, { name: string; docs: string; when: string }> = {
  FUNCTIONAL: { name: "기능 기준선", docs: "SSRS·SSDD", when: "SFR" },
  DEVELOPMENT: { name: "개발 기준선", docs: "SRS·SDD·IDD", when: "CDR" },
  PRODUCT: { name: "제품 기준선", docs: "SPS·SVD", when: "개발시험평가 뒤" },
};

export const CR_STATUS: Record<CrStatus, { label: string; badge: string }> = {
  REQUESTED: { label: "요청", badge: "" },
  UNDER_REVIEW: { label: "사전검토", badge: "badge-primary" },
  APPROVED: { label: "승인", badge: "badge-success" },
  CONDITIONAL: { label: "조건부 승인", badge: "badge-warning" },
  REJECTED: { label: "기각", badge: "badge-danger" },
  REFLECTED: { label: "반영", badge: "badge-success" },
};

// 매뉴얼 3장 Ⅰ.3.다 <형상통제의 분류>, 부록 9 별지1 ⑥
export const CONTROL_CLASS_LABEL: Record<CrControlClass, string> = {
  CLASS1_TECHNICAL: "Ⅰ급 기술변경",
  CLASS2_TECHNICAL: "Ⅱ급 기술변경",
  SPEC_RELAXATION: "규격완화",
  EXEMPTION: "면제",
};

export const PRIORITY_LABEL = { URGENT: "긴급", NORMAL: "보통" } as const;

// 부록 9 별지1 ⑬ 영향성 분석 항목
export const IMPACT_FIELDS = [
  ["performanceImpact", "체계성능"],
  ["costImpact", "사업비용"],
  ["scheduleImpact", "사업일정"],
  ["logisticsImpact", "전력화지원"],
  ["otherImpact", "기타"],
  ["overallOpinion", "종합평가"],
  ["conclusion", "결론/건의"],
] as const;
