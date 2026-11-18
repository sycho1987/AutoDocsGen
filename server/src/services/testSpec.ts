import { z } from "zod";

// 시험 명세(STD 7장 "세부 시험절차 및 결과")의 고정 표와 시험 절차.
// 표의 행(구분)은 양식(별첨1-2 STD 표 18~21)에 정해져 있어 여기 한곳에 두고, 사람은 칸의 값만 채운다.
// test_cases.test_spec(JSON)에 이 모양으로 저장한다. 프로젝트 이전 파일로 들어온 값도 normalizeSpec을 거친다.

/** 7.n.2.2 시험 수행을 위한 선행조건 (구분 / 조건 / 내용) */
export const PRECONDITION_ROWS = ["통제 인자, 또는 초기자료", "시험 케이스용 하드웨어 조건", "타이밍 측정 시 초기 조건", "실험 환경 조건", "기타 특수 조건"] as const;
/** 7.n.3 시험 입력자료 (구분 / 조건 / 내용) */
export const INPUT_ROWS = [
  "시험입력 명칭",
  "시험입력 목적, 설명",
  "시험입력 사용방법",
  "시험 입력 값 실제자료 여부",
  "시험입력 순서",
  "입력자료 통제 방식: 자료종류 및 최소/적정 자료 수",
  "입력자료 통제 방식: 과부하, 최악 경우 자료 종류 및 값",
  "입력자료 통제 방식: 비규칙적인 입력 자료 종류 및 값",
  "재시험 기준",
] as const;
/** 7.n.4 시험 예상 결과 (구분 / 예상 결과) */
export const EXPECTED_ROWS = ["정상적인 자료 입력 시", "과부하, 최악의 자료 입력 시", "비 규칙적인 자료 입력 시", "기타 예상결과"] as const;
/** 7.n.5 결과 평가를 위한 기준 (구분 / 기준내용) */
export const CRITERIA_ROWS = [
  "출력의 승인 가능한 범위나 정확도",
  "승인 가능한 입출력 조건의 최소 조합 수",
  "시간이나 사건 수에 따른 최대/최소 시험 기간",
  "인터럽트, 정지, 타 시스템 정지의 최대 수",
  "처리 에러의 정보",
  "재시험이 수행될 조건",
  "시험자료, 데이터베이스, 시험절차에서 출력이 비 규칙적임을 나타내는 조건",
  "시험 통제, 상태 및 결과의 허용 가능한 정도",
  "그 외 추가 기준",
] as const;

export const MAX_CELL = 2000;
export const MAX_STEPS = 300;
export const STEP_RESULTS = ["", "PASS", "FAIL"] as const;
export type StepResult = (typeof STEP_RESULTS)[number];

export interface SpecPair {
  condition: string;
  content: string;
}
export interface SpecStep {
  /** 가지 단계(앞 단계의 다른 경우, 번호 "4-1") */
  branch: boolean;
  procedure: string;
  expected: string;
  /** 시험 결과. 비어 있으면 "시험 전" */
  result: StepResult;
  /** 실제 결과·비고 */
  note: string;
}
export interface TestSpec {
  preconditions: SpecPair[];
  inputs: SpecPair[];
  expected: string[];
  criteria: string[];
  steps: SpecStep[];
  /** 프로그램 정지나 결함발생 시 취해야 할 행동(한 줄에 한 항목) */
  haltActions: string;
}

const cell = z.string().max(MAX_CELL);
const pair = z.object({ condition: cell.optional(), content: cell.optional() });
/** 요청 본문 검증. 표는 행 수보다 짧게 보내도 되고(나머지는 빈칸) 길면 거절한다. */
export const TestSpecInput = z.object({
  preconditions: z.array(pair).max(PRECONDITION_ROWS.length).optional(),
  inputs: z.array(pair).max(INPUT_ROWS.length).optional(),
  expected: z.array(cell).max(EXPECTED_ROWS.length).optional(),
  criteria: z.array(cell).max(CRITERIA_ROWS.length).optional(),
  steps: z
    .array(z.object({ branch: z.boolean().optional(), procedure: cell.optional(), expected: cell.optional(), result: z.enum(STEP_RESULTS).optional(), note: cell.optional() }))
    .max(MAX_STEPS)
    .optional(),
  haltActions: z.string().max(MAX_CELL * 2).optional(),
});

const str = (v: unknown, max = MAX_CELL): string => (typeof v === "string" ? v.slice(0, max) : "");
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** 어떤 값이든 정해진 모양으로 맞춘다(고정 표는 행 수를 맞추고, 글자가 아닌 값·넘치는 값은 버린다). */
export function normalizeSpec(raw: unknown): TestSpec {
  const r = obj(typeof raw === "string" ? safeJson(raw) : raw);
  const pairs = (v: unknown, n: number): SpecPair[] => Array.from({ length: n }, (_, i) => ({ condition: str(obj(list(v)[i]).condition), content: str(obj(list(v)[i]).content) }));
  const cells = (v: unknown, n: number): string[] => Array.from({ length: n }, (_, i) => str(list(v)[i]));
  return {
    preconditions: pairs(r.preconditions, PRECONDITION_ROWS.length),
    inputs: pairs(r.inputs, INPUT_ROWS.length),
    expected: cells(r.expected, EXPECTED_ROWS.length),
    criteria: cells(r.criteria, CRITERIA_ROWS.length),
    steps: list(r.steps)
      .slice(0, MAX_STEPS)
      .map((s) => obj(s))
      .map((s) => ({ branch: s.branch === true, procedure: str(s.procedure), expected: str(s.expected), result: s.result === "PASS" || s.result === "FAIL" ? s.result : "", note: str(s.note) })),
    haltActions: str(r.haltActions, MAX_CELL * 2),
  };
}
const safeJson = (s: string): unknown => {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};

/** 아무것도 적지 않은 명세인지(저장할 때 NULL로 둔다). */
export function isEmptySpec(spec: TestSpec): boolean {
  return (
    spec.steps.length === 0 &&
    !spec.haltActions.trim() &&
    [...spec.preconditions, ...spec.inputs].every((p) => !p.condition.trim() && !p.content.trim()) &&
    [...spec.expected, ...spec.criteria].every((c) => !c.trim())
  );
}

/** 절차의 순번: 본 단계는 1, 2, 3…, 가지 단계는 앞 본 단계 번호에 -1, -2…("4-1"). 맨 앞의 가지 단계는 본 단계로 센다. */
export function stepNumbers(steps: Pick<SpecStep, "branch">[]): string[] {
  let main = 0;
  let sub = 0;
  return steps.map((s) => {
    if (s.branch && main > 0) return `${main}-${++sub}`;
    main += 1;
    sub = 0;
    return String(main);
  });
}

export type TestStatus = "NOT_STARTED" | "PASS" | "FAIL" | "BLOCKED";

/** 절차별 결과로 본 시험 상태: 하나라도 불량이면 FAIL, 절차가 모두 양호면 PASS, 그 밖에는 시험 전. */
export function statusFromSteps(steps: Pick<SpecStep, "result">[]): TestStatus {
  if (steps.some((s) => s.result === "FAIL")) return "FAIL";
  if (steps.length > 0 && steps.every((s) => s.result === "PASS")) return "PASS";
  return "NOT_STARTED";
}
