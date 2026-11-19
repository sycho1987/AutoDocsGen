import { FunctionCode } from "./identifiers";

// 요구사항의 "세부 구분": 기능구분(SFR 등)에 딸린 구분으로, 그 요구사항이 SRS 2장·SSRS 3장의 어느 절에 들어가는지를 정한다.
// 절 번호는 양식(별첨1-2의 SRS·SSRS)에서 온 것이라 여기 한곳에만 둔다. 설계 결정사항(SDD 2.7.x)의 절은 기능구분만으로 정한다.

export interface Subcategory {
  code: string;
  category: FunctionCode;
  label: string;
  /** SRS 2장의 절. 체계 요구사항에만 쓰는 구분은 없음 */
  srs?: string;
  /** SSRS 3장의 절 */
  ssrs: string;
  /** 체계 수준(담당 CSCI 없음) 요구사항에만 쓴다 */
  systemOnly?: boolean;
}

/** 기능구분마다 첫 항목이 기본값이다(세부 구분을 비우면 이 절에 들어간다). */
export const SUBCATEGORIES: readonly Subcategory[] = [
  { code: "FUNCTION", category: "SFR", label: "기능", srs: "2.2", ssrs: "3.2" },
  { code: "STATE_MODE", category: "SFR", label: "상태와 모드", srs: "2.1", ssrs: "3.1" },
  { code: "EXTERNAL_IF", category: "IEIR", label: "외부 인터페이스", srs: "2.3", ssrs: "3.3" },
  { code: "INTERNAL_IF", category: "IEIR", label: "내부 인터페이스", srs: "2.4", ssrs: "3.4" },
  { code: "USER_IF", category: "IEIR", label: "사용자 인터페이스", srs: "2.5", ssrs: "3.3" },
  { code: "INTERNAL_DATA", category: "IDR", label: "내부 자료", srs: "2.6", ssrs: "3.5" },
  { code: "SAFETY", category: "SSR", label: "안전", srs: "2.7", ssrs: "3.7" },
  { code: "SECURITY", category: "SSR", label: "보안", srs: "2.8", ssrs: "3.8" },
  { code: "ENVIRONMENT", category: "ECRR", label: "운용환경", srs: "2.9", ssrs: "3.9" },
  { code: "HARDWARE", category: "ECRR", label: "컴퓨터 하드웨어", srs: "2.10.1", ssrs: "3.10.1" },
  { code: "HW_RESOURCE", category: "ECRR", label: "하드웨어 자원활용도", srs: "2.10.2", ssrs: "3.10.2" },
  { code: "SOFTWARE", category: "ECRR", label: "컴퓨터 소프트웨어", srs: "2.10.3", ssrs: "3.10.3" },
  { code: "COMMUNICATION", category: "ECRR", label: "컴퓨터 통신", srs: "2.10.4", ssrs: "3.10.4" },
  { code: "QUALITY", category: "SQR", label: "품질요소", srs: "2.11", ssrs: "3.11" },
  { code: "DESIGN_CONSTRAINT", category: "ETR", label: "설계와 구현 제한사항", srs: "2.12", ssrs: "3.12" },
  { code: "INSTALLATION", category: "ETR", label: "설치 적응", ssrs: "3.6", systemOnly: true },
  { code: "SUPPORT", category: "ETR", label: "전력화 지원요소", ssrs: "3.13", systemOnly: true },
  { code: "PRIORITY", category: "ETR", label: "우선순위 및 중요성", ssrs: "3.14", systemOnly: true },
  { code: "PACKAGING", category: "ETR", label: "패키징", ssrs: "3.15", systemOnly: true },
  { code: "OTHER", category: "ETR", label: "기타", ssrs: "3.16", systemOnly: true },
];

const BY_CODE = new Map(SUBCATEGORIES.map((s) => [s.code, s]));

export const defaultSubcategory = (category: string): Subcategory => SUBCATEGORIES.find((s) => s.category === category)!;

/** 세부 구분(비었거나 기능구분과 맞지 않으면 그 기능구분의 기본값). */
export function subcategoryOf(category: string, code: string | null | undefined): Subcategory {
  const s = code ? BY_CODE.get(code) : undefined;
  return s && s.category === category ? s : defaultSubcategory(category);
}

/** 저장해도 되는 조합인지: 기능구분에 딸린 구분이고, 체계 전용 구분은 담당 CSCI가 없을 때만. 문제가 있으면 그 이유. */
export function subcategoryProblem(category: string, code: string | null | undefined, hasDevice: boolean): string | null {
  if (!code) return null;
  const s = BY_CODE.get(code);
  if (!s) return "알 수 없는 세부 구분입니다.";
  if (s.category !== category) return `세부 구분 '${s.label}'은(는) 기능구분 ${s.category}에 딸린 것입니다.`;
  if (s.systemOnly && hasDevice) return `세부 구분 '${s.label}'은(는) 체계 요구사항(담당 CSCI 없음)에만 쓸 수 있습니다.`;
  return null;
}

/** 설계 결정사항이 들어가는 SDD 절. 품질(SQR)·기타(ETR)는 양식에 칸이 없다. */
export const DECISION_SECTIONS: Partial<Record<FunctionCode, string>> = { SFR: "2.7.1", IEIR: "2.7.2", IDR: "2.7.3", SSR: "2.7.4", ECRR: "2.7.5" };
