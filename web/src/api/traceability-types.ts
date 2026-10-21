export interface RequirementItem {
  id: string;
  projectId: string;
  category: string;
  description: string | null;
  parentRequirementId: string | null;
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
