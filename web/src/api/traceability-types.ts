export interface RequirementItem {
  id: string;
  projectId: string;
  category: string;
  description: string | null;
  parentRequirementId: string | null;
}
export interface DesignItem {
  id: string;
  projectId: string;
  type: string;
  description: string | null;
}
export interface TestCase {
  id: string;
  projectId: string;
  status: string;
  description: string | null;
}
export interface TraceabilityMatrixRow {
  requirement: RequirementItem;
  designs: DesignItem[];
  tests: TestCase[];
  hasCoverageGap: boolean;
}
