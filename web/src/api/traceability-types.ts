export interface RequirementItem {
  id: string;
  projectId: string;
  category: string;
  /** 요구사항 본문. 제목(title)이 없는 예전 항목은 여기에 요구사항명이 들어 있다 */
  description: string | null;
  parentRequirementId: string | null;
  /** 요구사항 제목(SRS 표의 [제목]) */
  title: string | null;
  source: string | null;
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
export interface TestCase {
  id: string;
  projectId: string;
  category: string | null;
  description: string | null;
  deviceId: string | null;
  softwareUnitId: string | null;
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
