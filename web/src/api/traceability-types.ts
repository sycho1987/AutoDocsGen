export interface RequirementItem {
  id: string;
  projectId: string;
  category: string;
  /** 요구사항 본문. 제목(title)이 없는 예전 항목은 여기에 요구사항명이 들어 있다 */
  description: string | null;
  /** 첫 상위 요구사항(예전 칸). 목록은 parentRequirementIds */
  parentRequirementId: string | null;
  /** 상위 요구사항(체계 요구사항) 여러 개 */
  parentRequirementIds?: string[];
  /** 관련 Use Case(id) */
  useCaseIds?: string[];
  /** 이 요구사항을 상위로 둔 요구사항(체계 요구사항이 할당된 곳). 추적표 조회에만 있다 */
  allocatedTo?: string[];
  /** 요구사항 제목(SRS 표의 [제목]) */
  title: string | null;
  /** 출처(근거 문서)와 그 항목 번호 */
  source: string | null;
  sourceRef?: string | null;
  /** 검증 방법(만족여부 판단 방법) 코드: DEMO·TEST·ANALYSIS·INSPECTION. SSRS 4장 표에 들어간다 */
  verificationMethods?: string[];
  /** 설계 할당(CSC/CSU id). 추적 연결(요구사항 → 그 CSC/CSU의 설계 식별자)로 저장된다 */
  allocatedUnitIds?: string[];
  /** 세부 구분(SRS·SSRS의 절을 정한다). 비면 기능구분의 기본 절 */
  subcategory: string | null;
  /** 설계 결정사항(SDD 2.7.x): 구현 개요와 결정사항(한 줄에 한 항목) */
  designOverview: string | null;
  designDecisions: string | null;
  /** 담당 CSCI·CSC/CSU(선택). 없으면 체계 수준 */
  deviceId: string | null;
  softwareUnitId: string | null;
  deviceName?: string | null;
  softwareUnitName?: string | null;
}
export interface DesignItem {
  id: string;
  projectId: string;
  type: string;
  category: string | null;
  description: string | null;
  deviceId: string | null;
  softwareUnitId: string | null;
}
export type StepResult = "" | "PASS" | "FAIL";
export interface SpecPair {
  condition: string;
  content: string;
}
export interface SpecStep {
  /** 가지 단계(앞 단계의 다른 경우, 순번 "4-1") */
  branch: boolean;
  procedure: string;
  expected: string;
  /** 비어 있으면 시험 전 */
  result: StepResult;
  note: string;
}
/** 시험 명세(STD 7장)의 고정 표와 절차. 표의 행 이름은 RequirementMeta.testSpecRows */
export interface TestSpec {
  preconditions: SpecPair[];
  inputs: SpecPair[];
  expected: string[];
  criteria: string[];
  steps: SpecStep[];
  haltActions: string;
}
export type TestStatus = "NOT_STARTED" | "PASS" | "FAIL" | "BLOCKED";
export interface TestCase {
  id: string;
  projectId: string;
  category: string | null;
  /** 시험명 */
  description: string | null;
  deviceId: string | null;
  softwareUnitId: string | null;
  status: TestStatus;
  purpose: string | null;
  assumptions: string | null;
  problems: string | null;
  testDate: string | null;
  testPlace: string | null;
  tester: string | null;
  witness: string | null;
  resultSummary: string | null;
  spec: TestSpec;
}
/** 절차의 순번: 본 단계 1, 2, 3…, 가지 단계는 앞 본 단계 번호에 -1, -2…(서버 services/testSpec.ts와 같은 규칙) */
export function stepNumbers(steps: { branch: boolean }[]): string[] {
  let main = 0;
  let sub = 0;
  return steps.map((s) => {
    if (s.branch && main > 0) return `${main}-${++sub}`;
    main += 1;
    sub = 0;
    return String(main);
  });
}
export const TEST_STATUS_LABEL: Record<TestStatus, string> = { NOT_STARTED: "시험 전", PASS: "양호", FAIL: "불량", BLOCKED: "보류" };
export interface UseCase {
  id: string;
  projectId: string;
  /** 식별자(UC-AAA-SFR-001). 프로젝트 안에서만 유일하다 */
  code: string;
  name: string | null;
  category: string | null;
  deviceId: string | null;
  requirementIds: string[];
}
/** 화면이 쓰는 고정 목록(GET /projects/:id/requirement-meta) */
export interface Subcategory {
  code: string;
  category: string;
  label: string;
  srs?: string;
  ssrs: string;
  systemOnly?: boolean;
}
export interface RequirementMeta {
  subcategories: Subcategory[];
  decisionSections: Record<string, string>;
  /** 검증 방법(원문 순서: 데모·시험·분석·검사) */
  verificationMethods: { code: string; label: string }[];
  testSpecRows: { preconditions: string[]; inputs: string[]; expected: string[]; criteria: string[] };
}
/** 요구사항의 이름: 제목, 없으면(예전 항목) 본문의 첫 줄 */
export const requirementName = (r: { title: string | null; description: string | null }) => r.title || (r.description ?? "").split("\n")[0] || "";

export interface TraceLink {
  id: string;
  requirementId: string;
  designId: string | null;
  testId: string | null;
  deviceId: string | null;
  softwareUnitId: string | null;
  deviceName: string | null;
  softwareUnitName: string | null;
  softwareUnitLevel: "CSC" | "CSU" | null;
}
export interface TraceabilityMatrixRow {
  requirement: RequirementItem;
  designs: DesignItem[];
  tests: TestCase[];
  hasCoverageGap: boolean;
}

/** 마일스톤(검토회의)별 준비도(GET /projects/:id/milestone-readiness) */
export interface MilestoneReadiness {
  code: "SRR" | "SFR" | "SSR" | "PDR" | "CDR" | "TRR";
  name: string;
  docs: string[];
  date: string | null;
  status: "ready" | "warnings" | "blocked";
  findings: { code: string; severity: "error" | "warning"; message: string; basis: string; items: string[]; count: number }[];
}

/** 요구사항 기준선(검토회의 시점의 요구사항·시험·연결). 문서 버전을 묶는 형상 기준선과는 다르다 */
export interface RequirementBaseline {
  id: string;
  milestone: string;
  name: string;
  note: string | null;
  createdAt: string;
  createdByName: string | null;
  requirements: number;
  tests: number;
}
export interface BaselineChange {
  id: string;
  kind: "added" | "removed" | "changed";
  name: string;
  changes: { field: string; label: string; before: string; after: string }[];
}
export interface BaselineDiff {
  requirements: BaselineChange[];
  tests: BaselineChange[];
  summary: { added: number; removed: number; changed: number };
}
