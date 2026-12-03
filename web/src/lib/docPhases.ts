// 프로젝트 홈의 문서 목록을 묶는 개발 단계(별첨1-2 기술문서, 2024-6호 22종·2022-6호 24종). 목록에 없는 코드는 "기타"로 묶는다.
export interface DocPhase {
  id: string;
  label: string;
  codes: string[];
}

export const DOC_PHASES: DocPhase[] = [
  { id: "plan", label: "계획·체계", codes: ["SSRS", "SDP", "SSDD"] },
  { id: "design", label: "요구·설계", codes: ["SRS", "SDD", "IDD", "DBDD", "ICD"] },
  { id: "test", label: "시험", codes: ["STP", "STD", "STR", "OTESP", "OTESR"] },
  { id: "deliver", label: "설치·인도", codes: ["SIP", "SIG", "SIR", "SVD", "SPS", "SCS", "STrP"] },
  { id: "manual", label: "지침·매뉴얼", codes: ["SUM", "SCOM", "COM", "CPM"] },
];

export function phaseOf(code: string): DocPhase {
  return DOC_PHASES.find((p) => p.codes.includes(code)) ?? { id: "etc", label: "기타", codes: [] };
}
