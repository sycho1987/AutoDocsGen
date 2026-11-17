import { pool } from "../db";
import { GeneratedDoc, GeneratorDef, Queryable, upsertGeneratedBlock } from "./generatedBlocks";
import { DesiredSection, keyOf, syncSections } from "./generatedSections";
import { DECISION_SECTIONS, subcategoryOf, SUBCATEGORIES } from "./requirementSections";
import { stubMermaidFor } from "./diagram";
import { loadParents } from "./requirementParents";
import { methodLabels } from "./verification";
import { CRITERIA_ROWS, EXPECTED_ROWS, INPUT_ROWS, normalizeSpec, PRECONDITION_ROWS, stepNumbers, TestSpec } from "./testSpec";

// 요구사항 자료(명세·설계 결정사항·시험·추적 연결)를 문서의 해당 장절에 반영한다.
//   SRS  2장 머리 "요구사항 목록", 2.1·2.3~2.12 절별 요구사항 표, 2.2.n 기능 요구사항마다 하위 절, 3장 추적성 표
//        Use Case를 등록한 프로젝트는 요구사항 표에 "관련 Use Case" 칸이 붙고 부록A에 "Use Case 목록"이 들어간다
//   SSRS 3.1~3.16 체계 요구사항(담당 CSCI가 없는 요구사항)의 절별 표, 4장 만족여부 판단 방법(검증 방법) 표, 5장 추적성 표(체계 요구사항 → 할당된 SW 요구사항)
//   STD  4.2 시험 목록, 7.n 시험 케이스마다 절(요구사항·선행 조건·입력자료·예상 결과·평가 기준·절차·가정·결과·문제점), 9장 추적성 표
//        신뢰성 시험(기능구분 SQR)은 구성이 달라 7장의 절을 만들지 않는다(목록과 추적성 표에는 들어간다).
//   SDD  2.7.1~2.7.5 요구사항에 대한 결정사항(기능구분별 표, 결정사항을 적은 요구사항만), 5장 추적성 표
// 표는 자동 생성 블록의 공통 규칙을 따른다(services/generatedBlocks.ts): 사람이 표를 직접 고치면 그 표는 더 이상 덮어쓰지 않는다.
// 절은 services/generatedSections.ts의 규칙을 따른다(확정본이 있으면 번호 고정, 사람이 쓴 절은 지우지 않음).

export const REQ_SECTION_KIND = "req-item";
const DOC_TYPES = ["SRS", "SDD", "STD", "SSRS"];
const NONE = "해당 사항 없음";
const TBD = "추후결정";

interface Req {
  id: string;
  category: string;
  subcategory: string | null;
  title: string | null;
  description: string | null;
  source: string | null;
  sourceRef: string | null;
  verificationMethods: string | null;
  deviceId: string | null;
  designOverview: string | null;
  designDecisions: string | null;
}

const REQ_COLUMNS = `id, category, subcategory, title, description, source, source_ref AS "sourceRef", verification_methods AS "verificationMethods", device_id AS "deviceId", design_overview AS "designOverview", design_decisions AS "designDecisions"`;
/** "출처" 칸: 근거 문서와 항목 번호 */
const sourceText = (r: Req) => [r.source?.trim(), r.sourceRef?.trim()].filter(Boolean).join(" ");
const nameOf = (r: Req) => (r.title || (r.description ?? "").split("\n")[0] || "").trim();
/** SRS 표의 "요구사항" 칸: [제목] 다음 줄에 본문 */
const specText = (r: Req) => [r.title ? `[${r.title.trim()}]` : "", (r.description ?? "").trim()].filter(Boolean).join("\n");
const srsChapterOf = (r: Req) => subcategoryOf(r.category, r.subcategory).srs ?? "2.12";

/**
 * 이 문서가 다루는 요구사항.
 *  - SSRS: 체계 요구사항(담당 CSCI가 없는 것)
 *  - 그 밖: CSCI 전용 문서는 그 CSCI의 것, 공통 문서는 CSCI가 정해진 것 전부(CSCI를 등록하지 않은 프로젝트는 전부)
 */
async function loadRequirements(db: Queryable, doc: GeneratedDoc): Promise<Req[]> {
  const columns = REQ_COLUMNS;
  if (doc.deviceId) return (await db.query(`SELECT ${columns} FROM requirement_items WHERE project_id = $1 AND device_id = $2 ORDER BY id`, [doc.projectId, doc.deviceId])).rows as Req[];
  const all = (await db.query(`SELECT ${columns} FROM requirement_items WHERE project_id = $1 ORDER BY id`, [doc.projectId])).rows as Req[];
  if (doc.documentTypeCode === "SSRS") return all.filter((r) => !r.deviceId);
  const hasDevices = Boolean((await db.query(`SELECT 1 AS x FROM devices WHERE project_id = $1 LIMIT 1`, [doc.projectId])).rows[0]);
  return hasDevices ? all.filter((r) => r.deviceId) : all;
}

/** 요구사항별 연결된 설계·시험 식별자 */
async function loadLinks(db: Queryable, projectId: string) {
  const rows = (
    await db.query(
      `SELECT tl.requirement_id AS r, tl.design_id AS d, tl.test_id AS t FROM traceability_links tl JOIN requirement_items ri ON ri.id = tl.requirement_id WHERE ri.project_id = $1 ORDER BY tl.design_id, tl.test_id`,
      [projectId]
    )
  ).rows as { r: string; d: string | null; t: string | null }[];
  const design = new Map<string, string[]>();
  const test = new Map<string, string[]>();
  const push = (m: Map<string, string[]>, k: string, v: string | null) => {
    if (!v) return;
    const list = m.get(k) ?? m.set(k, []).get(k)!;
    if (!list.includes(v)) list.push(v);
  };
  for (const l of rows) {
    push(design, l.r, l.d);
    push(test, l.r, l.t);
  }
  return { design, test };
}

interface Planned {
  def: GeneratorDef;
  /** 원천 자료가 없어 "해당 사항 없음"만 적는 표: 이미 자동 생성해 둔 표만 고친다(양식 예시는 그대로 둔다) */
  emptyOnly: boolean;
}

const textDef = (docType: string, chapterNo: string, kind: string, markdown: string): GeneratorDef => ({
  kind, docType, chapterNo, blockType: "TEXT", caption: "", trigger: "requirements",
  build: async () => ({ payload: { markdown } }),
});

const tableDef = (docType: string, chapterNo: string, kind: string, caption: string, columns: string[], rows: string[][]): GeneratorDef => ({
  kind, docType, chapterNo, blockType: "TABLE", caption, trigger: "requirements",
  build: async () => ({ payload: { columns, rows } }),
});

const SRS_SPEC_COLUMNS = ["식별자", "요구사항", "출처"];
/** SRS 2장에서 절마다 표 하나로 적는 절(2.2는 요구사항마다 하위 절을 만든다) */
const SRS_TABLE_SECTIONS = [...new Map(SUBCATEGORIES.filter((s) => s.srs && s.srs !== "2.2").map((s) => [s.srs!, s.label])).entries()];

interface UseCases {
  /** 프로젝트에 등록된 Use Case(식별자 순) */
  list: { id: string; code: string; name: string | null; deviceId: string | null }[];
  /** 요구사항 식별자 → 관련 Use Case 식별자 */
  ofRequirement: Map<string, string[]>;
  /** Use Case id → 관련 요구사항 식별자 */
  requirementsOf: Map<string, string[]>;
}
async function loadUseCases(db: Queryable, projectId: string): Promise<UseCases> {
  const list = (await db.query(`SELECT id, code, name, device_id AS "deviceId" FROM use_cases WHERE project_id = $1 ORDER BY code`, [projectId])).rows as UseCases["list"];
  const codeOf = new Map(list.map((u) => [u.id, u.code]));
  const rows = (await db.query(`SELECT ruc.requirement_id AS r, ruc.use_case_id AS u FROM requirement_use_cases ruc JOIN use_cases uc ON uc.id = ruc.use_case_id WHERE uc.project_id = $1 ORDER BY uc.code, ruc.requirement_id`, [projectId])).rows as { r: string; u: string }[];
  const ofRequirement = new Map<string, string[]>();
  const requirementsOf = new Map<string, string[]>();
  for (const { r, u } of rows) {
    (ofRequirement.get(r) ?? ofRequirement.set(r, []).get(r)!).push(codeOf.get(u)!);
    (requirementsOf.get(u) ?? requirementsOf.set(u, []).get(u)!).push(r);
  }
  return { list, ofRequirement, requirementsOf };
}

function srsPlan(reqs: Req[], links: Awaited<ReturnType<typeof loadLinks>>, parents: Map<string, string[]>, itemChapters: Map<string, string>, uc: UseCases, deviceId: string | null): Planned[] {
  // Use Case를 하나도 등록하지 않은 프로젝트는 "관련 Use Case" 칸을 두지 않는다.
  const withUc = uc.list.length > 0;
  const ucCell = (r: Req) => (withUc ? [uc.ofRequirement.get(r.id)?.join(", ") || "-"] : []);
  const plan: Planned[] = [];
  const add = (chapterNo: string, kind: string, caption: string, columns: string[], rows: string[][], emptyRow: string[]) =>
    plan.push({ def: tableDef("SRS", chapterNo, kind, caption, columns, rows.length ? rows : [emptyRow]), emptyOnly: rows.length === 0 });

  add("2", "req-list", "요구사항 목록", ["요구사항 식별자", "요구사항 식별자명"], reqs.map((r) => [r.id, nameOf(r)]), [NONE, ""]);
  for (const [chapterNo, label] of SRS_TABLE_SECTIONS) {
    const rows = reqs.filter((r) => srsChapterOf(r) === chapterNo).map((r) => [r.id, specText(r), sourceText(r), ...ucCell(r)]);
    add(chapterNo, `req-spec:${chapterNo}`, `${label} 요구사항`, withUc ? [...SRS_SPEC_COLUMNS, "관련 Use Case"] : SRS_SPEC_COLUMNS, rows, [NONE, "", "", ...(withUc ? [""] : [])]);
  }
  for (const r of reqs) {
    const chapterNo = itemChapters.get(r.id);
    if (!chapterNo) continue;
    plan.push({ def: tableDef("SRS", chapterNo, "req-item-spec", nameOf(r) || r.id, ["구분", "내용"], [["식별자", r.id], ["요구사항", specText(r)], ["출처", sourceText(r)], ...(withUc ? [["관련 Use Case", ucCell(r)[0]]] : [])]), emptyOnly: false });
  }
  const trace = reqs.map((r) => [r.id, parents.get(r.id)?.join(", ") || "-", links.design.get(r.id)?.join(", ") || TBD, links.test.get(r.id)?.join(", ") || TBD]);
  add("3", "req-trace", "요구사항 추적성", ["SW 요구사항 식별자", "체계 요구사항 식별자", "SW 설계 식별자", "SW 시험 식별자"], trace, [NONE, "", "", ""]);
  // 부록A: 이 문서의 CSCI에 딸린 Use Case(공통 문서는 전부). 관련 요구사항은 이 문서가 다루는 것만 적는다.
  const mine = new Set(reqs.map((r) => r.id));
  const listed = uc.list.filter((u) => !deviceId || u.deviceId === deviceId || (uc.requirementsOf.get(u.id) ?? []).some((r) => mine.has(r)));
  add("부록A", "usecase-list", "Use Case 목록", ["Use Case", "Use Case 명", "관련 요구사항 식별자"], listed.map((u) => [u.code, u.name ?? "", (uc.requirementsOf.get(u.id) ?? []).filter((r) => mine.has(r)).join(", ") || "-"]), [NONE, "", ""]);
  return plan;
}

// ───────────── SSRS: 체계 요구사항 ─────────────

/** SSRS 3장에서 표를 두는 절(세부 구분 → 절). 같은 절로 가는 구분이 여럿이면 첫 이름을 쓴다. */
const SSRS_TABLE_SECTIONS = [...new Map([...SUBCATEGORIES].reverse().map((s) => [s.ssrs, s.label])).entries()].reverse();

function ssrsPlan(reqs: Req[], children: Map<string, string[]>): Planned[] {
  const plan: Planned[] = [];
  const add = (chapterNo: string, kind: string, caption: string, columns: string[], rows: string[][], emptyRow: string[]) =>
    plan.push({ def: tableDef("SSRS", chapterNo, kind, caption, columns, rows.length ? rows : [emptyRow]), emptyOnly: rows.length === 0 });
  for (const [chapterNo, label] of SSRS_TABLE_SECTIONS) {
    const rows = reqs.filter((r) => subcategoryOf(r.category, r.subcategory).ssrs === chapterNo).map((r) => [r.id, specText(r), sourceText(r)]);
    add(chapterNo, `req-spec:${chapterNo}`, `${label} 요구사항`, SRS_SPEC_COLUMNS, rows, [NONE, "", ""]);
  }
  // 4장: 요구사항 만족여부 판단 방법(데모·시험·분석·검사). 정하지 않은 것은 "추후결정"(준비도 점검이 알린다).
  add("4", "req-verify", "요구사항 만족여부 판단 방법", ["체계 요구사항 식별자", "요구사항", "판단 방법"], reqs.map((r) => [r.id, nameOf(r), methodLabels(r.verificationMethods) || TBD]), [NONE, "", ""]);
  // 5장: 체계 요구사항이 어느 SW 요구사항에 할당되었는가. 할당되지 않은 것은 "추후결정"(작성 규칙 점검이 경고한다).
  add("5", "req-trace", "요구사항 추적성", ["체계 요구사항 식별자", "요구사항", "할당된 SW 요구사항 식별자"], reqs.map((r) => [r.id, nameOf(r), children.get(r.id)?.join(", ") || TBD]), [NONE, "", ""]);
  return plan;
}

const DECISION_CAPTIONS: Record<string, string> = { "2.7.1": "기능요구 결정사항", "2.7.2": "내·외부 인터페이스 요구 결정사항", "2.7.3": "데이터 처리 요구 결정사항", "2.7.4": "안전·보안 요구 결정사항", "2.7.5": "환경·컴퓨터자원 요구 결정사항" };

/** SDD 2.7.x 표의 "설계결정사항" 칸: [요구사항 : 제목] + 구현 개요, [설계결정사항] + ○ 항목들(양식의 모양). */
export function decisionText(r: Pick<Req, "title" | "description" | "designOverview" | "designDecisions">): string {
  const items = (r.designDecisions ?? "").split("\n").map((l) => l.trim().replace(/^[○◦\-•*]\s*/, "")).filter(Boolean);
  return [
    `[요구사항 : ${nameOf(r as Req) || "-"}]`,
    (r.designOverview ?? "").trim(),
    items.length ? "[설계결정사항]" : "",
    ...items.map((i) => `○ ${i}`),
  ].filter(Boolean).join("\n");
}
const hasDecision = (r: Req) => Boolean((r.designOverview ?? "").trim() || (r.designDecisions ?? "").trim());

function sddPlan(reqs: Req[], links: Awaited<ReturnType<typeof loadLinks>>): Planned[] {
  const plan: Planned[] = [];
  const add = (chapterNo: string, kind: string, caption: string, columns: string[], rows: string[][], emptyRow: string[]) =>
    plan.push({ def: tableDef("SDD", chapterNo, kind, caption, columns, rows.length ? rows : [emptyRow]), emptyOnly: rows.length === 0 });
  for (const [category, chapterNo] of Object.entries(DECISION_SECTIONS)) {
    const rows = reqs.filter((r) => r.category === category && hasDecision(r)).map((r) => [r.id, decisionText(r)]);
    add(chapterNo, `req-decision:${chapterNo}`, DECISION_CAPTIONS[chapterNo], ["요구사항 식별자", "설계결정사항"], rows, [NONE, ""]);
  }
  // 5장: 설계 식별자 기준. 설계가 아직 연결되지 않은 요구사항은 "추후결정"으로 맨 뒤에 둔다.
  const rows: string[][] = [];
  for (const r of reqs) for (const d of links.design.get(r.id) ?? []) rows.push([d, r.id, links.test.get(r.id)?.join(", ") || TBD]);
  rows.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
  for (const r of reqs) if (!links.design.get(r.id)?.length) rows.push([TBD, r.id, links.test.get(r.id)?.join(", ") || TBD]);
  add("5", "req-trace", "요구사항 추적성", ["SW 설계 식별자", "SW 요구사항 식별자", "SW 시험 식별자"], rows, [NONE, "", ""]);
  return plan;
}

// ───────────── STD: 시험 케이스 ─────────────

interface TestRow {
  id: string;
  category: string | null;
  name: string | null;
  deviceId: string | null;
  deviceName: string | null;
  unitName: string | null;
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

async function loadTests(db: Queryable, doc: GeneratedDoc): Promise<TestRow[]> {
  const rows = (
    await db.query(
      `SELECT t.id, t.category, t.description AS name, t.device_id AS "deviceId", d.name AS "deviceName", su.name AS "unitName", t.purpose, t.assumptions, t.problems,
              t.test_date AS "testDate", t.test_place AS "testPlace", t.tester, t.witness, t.result_summary AS "resultSummary", t.test_spec
       FROM test_cases t LEFT JOIN devices d ON d.id = t.device_id LEFT JOIN software_units su ON su.id = t.software_unit_id
       WHERE t.project_id = $1 ${doc.deviceId ? "AND t.device_id = $2" : ""} ORDER BY t.id`,
      doc.deviceId ? [doc.projectId, doc.deviceId] : [doc.projectId]
    )
  ).rows as (Omit<TestRow, "spec"> & { test_spec: unknown })[];
  return rows.map(({ test_spec, ...r }) => ({ ...r, spec: normalizeSpec(test_spec) }));
}

const TEST_KIND_PREFIX = "test-";
/** 시험 케이스 하나의 절 구성(STD 7.n의 아홉 단락). [종류, 상대 번호, 제목] — 상대 번호가 ""이면 시험 케이스의 절 자체. */
const TEST_PARTS: [string, string, string][] = [
  ["test-case", "", ""],
  ["test-req", "1", "요구사항"],
  ["test-pre", "2", "선행 조건"],
  ["test-pre-fig", "2.1", "하드웨어/소프트웨어 구성도"],
  ["test-pre-table", "2.2", "시험 수행을 위한 선행조건"],
  ["test-input", "3", "시험 입력자료"],
  ["test-expected", "4", "시험 예상 결과"],
  ["test-criteria", "5", "결과 평가를 위한 기준"],
  ["test-proc", "6", "시험 절차"],
  ["test-proc-steps", "6.1", "시험절차"],
  ["test-proc-halt", "6.2", "프로그램 정지나 결함발생 시 취해야 할 행동"],
  ["test-assume", "7", "가정 및 제약사항"],
  ["test-result", "8", "시험결과"],
  ["test-problem", "9", "직면한 문제점"],
];
const hasSections = (t: TestRow) => t.category !== "SQR";
const testTitle = (t: TestRow) => `${t.id}(${(t.name ?? "").trim() || "시험명"})`;
const RESULT_LABEL: Record<string, string> = { PASS: "양호", FAIL: "불량", "": "시험 전" };
const orTbd = (v: string | null | undefined) => (v ?? "").trim() || TBD;
const orNone = (v: string | null | undefined) => (v ?? "").trim() || NONE;

function desiredTestSections(tests: TestRow[]): DesiredSection[] {
  const out: DesiredSection[] = [];
  tests.filter(hasSections).forEach((t, i) => {
    const base = `7.${i + 1}`;
    for (const [kind, rel, title] of TEST_PARTS) {
      const chapterNo = rel ? `${base}.${rel}` : base;
      const parent = rel ? (rel.includes(".") ? `${base}.${rel.split(".")[0]}` : base) : "7";
      out.push({
        key: keyOf(kind, t.id), kind, unitId: null, itemKey: t.id, chapterNo, title: title || testTitle(t), parentChapterNo: parent,
        // 구성도는 사람이 그린다: 처음 만들 때 빈 도식을 하나 넣어 둔다.
        blocks: kind === "test-pre-fig" ? [{ blockType: "DIAGRAM", payload: { diagramType: "flowchart", mermaidSource: stubMermaidFor("flowchart", "시험 구성"), caption: `${(t.name ?? "").trim() || t.id} 시험 하드웨어/소프트웨어 구성도` } }] : [],
      });
    }
  });
  return out;
}

function stdPlan(tests: TestRow[], reqById: Map<string, Req>, testReqs: Map<string, string[]>, links: Awaited<ReturnType<typeof loadLinks>>, chapters: Map<string, string>): Planned[] {
  const plan: Planned[] = [];
  const table = (chapterNo: string | undefined, kind: string, caption: string, columns: string[], rows: string[][], emptyRow?: string[]) => {
    if (!chapterNo) return;
    plan.push({ def: tableDef("STD", chapterNo, kind, caption, columns, rows.length || !emptyRow ? rows : [emptyRow]), emptyOnly: rows.length === 0 && !!emptyRow });
  };
  const text = (chapterNo: string | undefined, kind: string, markdown: string) => {
    if (chapterNo) plan.push({ def: textDef("STD", chapterNo, kind, markdown), emptyOnly: false });
  };

  table("4.2", "test-list", "시험 목록", ["항목구분", "부체계명", "시험명", "시험 식별자"], tests.map((t) => [t.deviceName ?? "체계", t.unitName ?? "-", (t.name ?? "").trim() || TBD, t.id]), [NONE, "", "", ""]);
  if (tests.some(hasSections)) text("7", "test-intro", "각 시험에 대한 세부 시험절차 및 결과는 다음과 같다.");

  for (const t of tests.filter(hasSections)) {
    const at = (kind: string) => chapters.get(keyOf(kind, t.id));
    const label = (t.name ?? "").trim() || t.id;
    const s = t.spec;
    text(at("test-case"), "test-purpose", orTbd(t.purpose));
    const reqs = (testReqs.get(t.id) ?? []).map((id) => reqById.get(id)).filter((r): r is Req => !!r);
    table(at("test-req"), "test-req", `${label} 관련 요구사항`, ["식별자", "요구사항"], reqs.length ? reqs.map((r) => [r.id, specText(r)]) : [[TBD, ""]]);
    const pairs = (labels: readonly string[], values: TestSpec["inputs"]) => labels.map((l, i) => [l, values[i].condition.trim() || (values[i].content.trim() ? "" : TBD), values[i].content.trim()]);
    table(at("test-pre-table"), "test-pre", "시험 수행 전 수립되어야 할 선행조건", ["구분", "조건", "내용"], pairs(PRECONDITION_ROWS, s.preconditions));
    table(at("test-input"), "test-input", "시험 입력자료", ["구분", "조건", "내용"], pairs(INPUT_ROWS, s.inputs));
    table(at("test-expected"), "test-expected", "시험예상 결과", ["구분", "예상 결과"], EXPECTED_ROWS.map((l, i) => [l, orTbd(s.expected[i])]));
    table(at("test-criteria"), "test-criteria", "결과 평가를 위한 기준", ["구분", "기준내용"], CRITERIA_ROWS.map((l, i) => [l, orTbd(s.criteria[i])]));
    const numbers = stepNumbers(s.steps);
    table(at("test-proc-steps"), "test-steps", `${label} 시험절차`, ["순번", "시험절차", "예상결과"], s.steps.length ? s.steps.map((st, i) => [numbers[i], st.procedure, st.expected]) : [[TBD, "", ""]]);
    const halt = s.haltActions.split("\n").map((l) => l.trim().replace(/^\d+[.)]\s*/, "")).filter(Boolean);
    text(at("test-proc-halt"), "test-halt", halt.length ? halt.map((l, i) => `${i + 1}. ${l}`).join("\n") : TBD);
    text(at("test-assume"), "test-assume", orNone(t.assumptions));
    const result = at("test-result");
    text(result, "test-result-summary", (t.resultSummary ?? "").trim() || "시험 전");
    table(result, "test-result-info", `${label} 시험 수행 정보`, ["시험일시", "시험장소", "시험수행자", "시험입회자"], [[orTbd(t.testDate), orTbd(t.testPlace), orTbd(t.tester), orTbd(t.witness)]]);
    table(result, "test-result-steps", `${label} 시험 결과`, ["순번", "시험 항목", "결과", "비고"], s.steps.length ? s.steps.map((st, i) => [numbers[i], st.procedure, RESULT_LABEL[st.result], st.note]) : [[TBD, "", "시험 전", ""]]);
    text(at("test-problem"), "test-problem", orNone(t.problems));
  }

  // 9장: 시험 기준. 요구사항이 연결되지 않은 시험은 "추후결정".
  const trace: string[][] = [];
  for (const t of tests) {
    const reqIds = testReqs.get(t.id) ?? [];
    if (reqIds.length === 0) trace.push([t.id, TBD, TBD]);
    for (const r of reqIds) trace.push([t.id, r, links.design.get(r)?.join(", ") || TBD]);
  }
  table("9", "req-trace", "요구사항 추적성", ["SW 시험 식별자", "SW 요구사항 식별자", "SW 설계 식별자"], trace, [NONE, "", ""]);
  return plan;
}

async function stdDocPlan(db: Queryable, doc: GeneratedDoc, sync: boolean): Promise<Planned[]> {
  const tests = await loadTests(db, doc);
  const chapters = new Map<string, string>();
  if (sync) {
    const synced = await syncSections(db, doc.id, desiredTestSections(tests), (kind) => kind.startsWith(TEST_KIND_PREFIX));
    for (const [key, placed] of synced.placed) chapters.set(key, placed.chapterNo);
  } else {
    const rows = (await db.query(`SELECT generated_kind AS kind, generated_key AS k, chapter_no AS c FROM document_sections WHERE project_document_id = $1 AND generated_key IS NOT NULL`, [doc.id])).rows as { kind: string; k: string; c: string }[];
    for (const r of rows) chapters.set(keyOf(r.kind, r.k), r.c);
  }
  // 요구사항은 프로젝트 전체에서 찾는다(시험이 다른 CSCI·체계 요구사항을 확인할 수 있다).
  const columns = REQ_COLUMNS;
  const reqs = (await db.query(`SELECT ${columns} FROM requirement_items WHERE project_id = $1`, [doc.projectId])).rows as Req[];
  const links = await loadLinks(db, doc.projectId);
  const testReqs = new Map<string, string[]>();
  for (const [reqId, testIds] of links.test) for (const t of testIds) (testReqs.get(t) ?? testReqs.set(t, []).get(t)!).push(reqId);
  for (const list of testReqs.values()) list.sort();
  return stdPlan(tests, new Map(reqs.map((r) => [r.id, r])), testReqs, links, chapters);
}

/** 요구사항마다 절을 만드는 절(SRS 2.2)에 남아 있는, 손대지 않은 양식 예시 표는 지운다 — 하위 절이 그 내용을 대신한다. */
async function removeUntouchedSample(db: Queryable, docId: string, chapterNo: string) {
  const rows = (
    await db.query(
      `SELECT cb.id FROM document_sections ds JOIN section_block_bindings sbb ON sbb.section_id = ds.id JOIN content_blocks cb ON cb.id = sbb.block_id
       WHERE ds.project_document_id = $1 AND ds.chapter_no = $2 AND cb.block_type = 'TABLE'
         AND NOT EXISTS (SELECT 1 FROM content_block_revisions r WHERE r.block_id = cb.id AND (r.revision_no > 1 OR r.author_id IS NOT NULL))
         AND NOT EXISTS (SELECT 1 FROM document_version_snapshots s WHERE s.section_id = ds.id)`,
      [docId, chapterNo]
    )
  ).rows as { id: string }[];
  for (const r of rows) await db.query(`DELETE FROM content_blocks WHERE id = $1`, [r.id]);
}

async function plan(db: Queryable, doc: GeneratedDoc, opts: { syncSections: boolean }): Promise<Planned[]> {
  if (!DOC_TYPES.includes(doc.documentTypeCode)) return [];
  if (doc.documentTypeCode === "STD") return stdDocPlan(db, doc, opts.syncSections);
  const reqs = await loadRequirements(db, doc);
  if (doc.documentTypeCode === "SSRS") {
    const children = new Map<string, string[]>();
    for (const [child, list] of await loadParents(db, doc.projectId)) for (const p of list) (children.get(p) ?? children.set(p, []).get(p)!).push(child);
    for (const list of children.values()) list.sort();
    return ssrsPlan(reqs, children);
  }
  if (doc.documentTypeCode === "SDD") {
    // 2.7 머리에 남은 양식 예시 표는 하위 절(2.7.x)의 표가 대신한다.
    if (opts.syncSections && reqs.some(hasDecision)) await removeUntouchedSample(db, doc.id, "2.7");
    return sddPlan(reqs, await loadLinks(db, doc.projectId));
  }
  const items = reqs.filter((r) => srsChapterOf(r) === "2.2");
  const itemChapters = new Map<string, string>();
  if (opts.syncSections) {
    const desired: DesiredSection[] = items.map((r, i) => ({
      key: keyOf(REQ_SECTION_KIND, r.id), kind: REQ_SECTION_KIND, unitId: null, itemKey: r.id,
      chapterNo: `2.2.${i + 1}`, title: `${nameOf(r) || "요구사항"}(${r.id})`, parentChapterNo: "2.2", blocks: [],
    }));
    const synced = await syncSections(db, doc.id, desired, (kind) => kind === REQ_SECTION_KIND);
    for (const r of items) {
      const placed = synced.placed.get(keyOf(REQ_SECTION_KIND, r.id));
      if (placed) itemChapters.set(r.id, placed.chapterNo);
    }
    if (items.length > 0) await removeUntouchedSample(db, doc.id, "2.2");
  } else {
    const rows = (await db.query(`SELECT generated_key AS k, chapter_no AS c FROM document_sections WHERE project_document_id = $1 AND generated_kind = $2`, [doc.id, REQ_SECTION_KIND])).rows as { k: string; c: string }[];
    for (const r of rows) itemChapters.set(r.k, r.c);
  }
  return srsPlan(reqs, await loadLinks(db, doc.projectId), await loadParents(db, doc.projectId), itemChapters, await loadUseCases(db, doc.projectId), doc.deviceId);
}

/** 문서 하나를 요구사항 자료에 맞춘다(절을 맞추고 표를 갱신한다). 쓴 표의 수를 돌려준다. */
export async function syncRequirementDocs(db: Queryable, doc: GeneratedDoc): Promise<number> {
  let written = 0;
  for (const p of await plan(db, doc, { syncSections: true })) {
    try {
      if (await upsertGeneratedBlock(db, doc, p.def, { onlyAuto: p.emptyOnly })) written += 1;
    } catch (err) {
      console.warn(`[requirements] ${doc.documentTypeCode} ${p.def.chapterNo} (${p.def.kind}) 실패:`, err instanceof Error ? err.message : err);
    }
  }
  return written;
}

/** 사용자가 "다시 생성"을 누른 표를 요구사항 자료에서 다시 만든다. 이 모듈의 표가 아니면 null. */
export async function regenerateRequirementBlock(db: Queryable, doc: GeneratedDoc, kind: string, blockId: string): Promise<boolean | null> {
  if (!kind.startsWith("req-") && !kind.startsWith(TEST_KIND_PREFIX) && kind !== "usecase-list") return null;
  const chapterNo = (
    await db.query(`SELECT ds.chapter_no AS c FROM section_block_bindings sbb JOIN document_sections ds ON ds.id = sbb.section_id WHERE sbb.block_id = $1 AND ds.project_document_id = $2`, [blockId, doc.id])
  ).rows[0]?.c as string | undefined;
  const found = (await plan(db, doc, { syncSections: false })).find((p) => p.def.kind === kind && p.def.chapterNo === chapterNo);
  return found ? upsertGeneratedBlock(db, doc, found.def, { force: true, blockId }) : false;
}

/** 사람이 쓴 표를 그 절의 자동 생성 표로 바꾼다(손글을 자료로 읽어 들인 뒤). 그 절에 자동 생성 표가 하나로 정해질 때만 바꾼다. 이전 내용은 리비전으로 남는다. */
export async function convertToGenerated(db: Queryable, doc: GeneratedDoc, blockId: string): Promise<boolean> {
  const chapterNo = (
    await db.query(`SELECT ds.chapter_no AS c FROM section_block_bindings sbb JOIN document_sections ds ON ds.id = sbb.section_id WHERE sbb.block_id = $1 AND ds.project_document_id = $2`, [blockId, doc.id])
  ).rows[0]?.c as string | undefined;
  if (!chapterNo) return false;
  const defs = (await plan(db, doc, { syncSections: false })).filter((p) => p.def.chapterNo === chapterNo && p.def.blockType === "TABLE");
  if (defs.length !== 1) return false;
  return upsertGeneratedBlock(db, doc, defs[0].def, { force: true, blockId });
}

/** 요구사항·설계·시험·추적 연결이 바뀌었을 때 프로젝트의 관련 문서를 맞춘다. 실패해도 호출한 요청은 막지 않는다. */
export async function refreshRequirementDocs(projectId: string): Promise<void> {
  try {
    const docs = (
      await pool.query(
        `SELECT pd.id, pd.project_id AS "projectId", pd.document_type_code AS "documentTypeCode", pd.device_id AS "deviceId" FROM project_documents pd
         WHERE pd.project_id = $1 AND pd.status <> 'TAILORED_OUT' AND pd.document_type_code IN (${DOC_TYPES.map((_, i) => `$${i + 2}`).join(",")})`,
        [projectId, ...DOC_TYPES]
      )
    ).rows as GeneratedDoc[];
    for (const doc of docs) await syncRequirementDocs(pool, doc);
  } catch (err) {
    console.warn("[requirements] 문서 반영 실패:", err instanceof Error ? err.message : err);
  }
}
