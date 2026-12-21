// API 응답 타입은 api/openapi.yaml에서 만든 schema.gen.ts를 그대로 쓴다(고칠 때는 명세를 고치고 `npm run gen:api`).
export type {
  BaselineChange,
  BaselineDiff,
  DesignItem,
  FunctionCode,
  MilestoneReadiness,
  RequirementBaseline,
  RequirementItem,
  RequirementMeta,
  SpecPair,
  SpecStep,
  StepResult,
  Subcategory,
  TestCase,
  TestSpec,
  TestStatus,
  TraceabilityMatrixRow,
  UseCase,
} from "./schema.gen";
import type { TraceabilityLink } from "./schema.gen";
export type TraceLink = TraceabilityLink;
import type { TestStatus } from "./schema.gen";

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
/** 요구사항의 이름: 제목, 없으면(예전 항목) 본문의 첫 줄 */
export const requirementName = (r: { title: string | null; description: string | null }) => r.title || (r.description ?? "").split("\n")[0] || "";
