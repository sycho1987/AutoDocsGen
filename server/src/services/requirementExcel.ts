import ExcelJS from "exceljs";
import { QueryableClient } from "../db";
import { HttpError, unprocessable } from "../http";
import { isSafeId } from "../schemas";
import { deviceToken, FUNCTION_CODE_LIST, FUNCTION_CODES, nextId, nextUseCaseCode } from "./identifiers";
import { MILESTONES, MilestoneCode } from "./milestoneReadiness";
import { addAllocations, loadAllocations, loadAllocationsOf } from "./requirementAllocations";
import { addParents, loadParents } from "./requirementParents";
import { defaultSubcategory, SUBCATEGORIES, subcategoryProblem } from "./requirementSections";
import { CRITERIA_ROWS, EXPECTED_ROWS, INPUT_ROWS, isEmptySpec, MAX_CELL, MAX_STEPS, normalizeSpec, PRECONDITION_ROWS, statusFromSteps, stepNumbers, TestSpec } from "./testSpec";
import { methodLabels, parseMethods, storeMethods, unknownMethods, VERIFICATION_METHODS } from "./verification";

// 체계 요구사항 → SW 요구사항 → 설계 → 시험 항목을 검토회의 단계별 시트로 내려받고 올린다. 시트끼리는 상위 식별자 열로 잇는다.
//   "체계 요구사항"  SRR·SFR → SSRS   체계 요구사항(담당 CSCI 없음): 명세·출처·검증 방법
//   "SW 요구사항"    SSR → SRS         CSCI의 요구사항: 상위 요구사항(체계 요구사항 식별자)·명세·검증 방법·관련 Use Case
//   "설계"           PDR·CDR → SDD     SW 요구사항마다 설계 결정사항과 CSC/CSU 할당(요구사항 식별자로 가리킨다)
//   "시험 항목"      TRR → STD         시험 케이스: 확인하는 요구사항(식별자)·시험명·개요·결과 등
//   "시험 절차"·"시험 고정표"           시험마다 절차와 고정 표(선행 조건·입력자료·예상 결과·평가 기준)
//   "Use Case"                         SW 요구사항 시트의 "관련 Use Case"가 이 식별자를 가리킨다
//   "추적 매트릭스"                    읽기 전용(채워진 파일에만): 체계 요구사항 → SW 요구사항 → 할당·설계 → 시험의 한 줄 보기
//   "안내"                             쓰는 법과 고를 수 있는 값
// 내려받을 때 검토회의 범위(scope)를 고르면 그 회의까지의 시트만 넣는다(SRR·SFR: 체계, SSR: +SW·Use Case, PDR·CDR: +설계, TRR: +시험).
// 올릴 때의 규칙: 식별자가 이미 있으면 그 항목을 고치고(빈 칸은 그대로 둔다), 없으면 새로 만든다(식별자를 비우면 규칙대로 붙인다).
// 아무것도 지우지 않는다. 연결(상위 요구사항·할당·설계·시험·Use Case)은 더하기만 한다. 시험 절차는 그 시험의 행이 시트에 있으면 통째로 바꾼다.
// 0.8의 "요구사항" 한 장짜리 양식은 받지 않는다(history.md 2026-11-17).

type Db = Pick<QueryableClient, "query">;
const q = async (db: Db, sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows as Record<string, any>[];

export const SHEETS = {
  system: "체계 요구사항", software: "SW 요구사항", design: "설계", test: "시험 항목", step: "시험 절차", fixed: "시험 고정표", uc: "Use Case", matrix: "추적 매트릭스", guide: "안내",
} as const;
const SYS_COLS = ["식별자", "기능구분", "세부 구분", "제목", "본문", "출처", "출처 항목", "검증 방법"];
const SW_COLS = ["식별자", "상위 요구사항", "CSCI", "담당 CSC/CSU", "기능구분", "세부 구분", "제목", "본문", "출처", "출처 항목", "검증 방법", "관련 Use Case"];
const DESIGN_COLS = ["요구사항 식별자", "제목(참고)", "CSCI(참고)", "구현 개요", "설계결정사항", "할당 CSC/CSU", "설계 식별자"];
const TEST_COLS = ["식별자", "확인하는 요구사항", "CSCI", "담당 CSC/CSU", "기능구분", "시험명", "개요 및 목적", "가정 및 제약사항", "정지 시 행동", "시험일시", "시험장소", "시험수행자", "시험입회자", "결과 요약", "직면한 문제점"];
const STEP_COLS = ["시험 식별자", "순번", "가지", "시험절차", "예상결과", "결과", "비고"];
const FIXED_COLS = ["시험 식별자", "표", "구분", "조건", "내용"];
const UC_COLS = ["식별자", "Use Case명", "기능구분", "CSCI"];
const MATRIX_COLS = ["체계 요구사항", "체계 요구사항 제목", "SW 요구사항", "SW 요구사항 제목", "CSCI", "검증 방법", "할당 CSC/CSU", "설계 식별자", "시험", "시험 상태"];
const FIXED_TABLES = [
  { name: "선행 조건", key: "preconditions", rows: PRECONDITION_ROWS, pair: true },
  { name: "시험 입력자료", key: "inputs", rows: INPUT_ROWS, pair: true },
  { name: "시험 예상 결과", key: "expected", rows: EXPECTED_ROWS, pair: false },
  { name: "평가 기준", key: "criteria", rows: CRITERIA_ROWS, pair: false },
] as const;
const RESULT_OUT: Record<string, string> = { PASS: "양호", FAIL: "불량", "": "" };
const RESULT_IN: Record<string, "PASS" | "FAIL" | ""> = { 양호: "PASS", PASS: "PASS", 불량: "FAIL", FAIL: "FAIL", "": "", "시험 전": "" };
const STATUS_OUT: Record<string, string> = { NOT_STARTED: "시험 전", PASS: "양호", FAIL: "불량", BLOCKED: "보류" };
const MAX_ROWS = 5000;
const SHORT = 300;
const LONG = 20000;
/** 드롭다운(목록 제한)을 거는 행 수 */
const VALIDATION_ROWS = 500;

/** 검토회의 범위 → 넣을 시트. null이면 전부. */
export function sheetsFor(scope: MilestoneCode | null): Set<string> {
  const at = scope ? MILESTONES.findIndex((m) => m.code === scope) : MILESTONES.length - 1;
  const reach = (code: MilestoneCode) => at >= MILESTONES.findIndex((m) => m.code === code);
  const out = new Set<string>([SHEETS.system]);
  if (reach("SSR")) [SHEETS.software, SHEETS.uc].forEach((s) => out.add(s));
  if (reach("PDR")) out.add(SHEETS.design);
  if (reach("TRR")) [SHEETS.test, SHEETS.step, SHEETS.fixed].forEach((s) => out.add(s));
  return out;
}

// ───────────── 내려받기 ─────────────

function addSheet(wb: ExcelJS.Workbook, name: string, columns: string[], rows: (string | null)[][], lists: Record<string, string[]> = {}) {
  const ws = wb.addWorksheet(name);
  ws.addRow(columns);
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  ws.columns.forEach((c, i) => {
    c.width = Math.min(60, Math.max(14, columns[i].length * 2 + 6));
    c.alignment = { wrapText: true, vertical: "top" };
  });
  // 값은 항상 글자로 쓴다(=, +, -, @로 시작해도 수식이 되지 않는다).
  for (const r of rows) ws.addRow(r.map((v) => v ?? ""));
  // 고를 수 있는 값이 정해진 칸은 드롭다운으로(다른 값을 적으면 경고만 하고 받는다 — 올릴 때 서버가 다시 검사한다).
  for (const [col, values] of Object.entries(lists)) {
    const index = columns.indexOf(col);
    if (index < 0 || values.length === 0) continue;
    const formula = `"${values.join(",").replace(/"/g, "")}"`;
    if (formula.length > 255) continue; // 엑셀의 목록 글자 수 한도
    for (let r = 2; r <= Math.max(rows.length + 1, VALIDATION_ROWS); r++) {
      ws.getCell(r, index + 1).dataValidation = { type: "list", allowBlank: true, showErrorMessage: true, errorStyle: "warning", formulae: [formula] };
    }
  }
  return ws;
}

/** 빈 양식(filled=false) 또는 지금 자료가 채워진 파일. scope를 주면 그 검토회의까지의 시트만 넣는다. */
export async function buildRequirementWorkbook(db: Db, projectId: string, filled: boolean, scope: MilestoneCode | null = null): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  const include = sheetsFor(scope);
  const devices = (await q(db, `SELECT id, id_code AS "idCode", name FROM devices WHERE project_id = $1 ORDER BY id`, [projectId])) as { id: string; idCode: string | null; name: string }[];
  const codeOf = new Map(devices.map((d) => [d.id, deviceToken(d)]));
  const csci = (id: string | null | undefined) => (id ? codeOf.get(id) ?? id : "");
  const subLabel = new Map(SUBCATEGORIES.map((s) => [s.code, s.label]));
  const lists = { 기능구분: [...FUNCTION_CODE_LIST], CSCI: devices.map((d) => deviceToken(d)) };

  const sysRows: (string | null)[][] = [];
  const swRows: (string | null)[][] = [];
  const designRows: (string | null)[][] = [];
  const testRows: (string | null)[][] = [];
  const stepRows: (string | null)[][] = [];
  const fixedRows: (string | null)[][] = [];
  const ucRows: (string | null)[][] = [];
  const matrixRows: (string | null)[][] = [];
  if (filled) {
    const useCases = await q(db, `SELECT id, code, name, category, device_id FROM use_cases WHERE project_id = $1 ORDER BY code`, [projectId]);
    for (const u of useCases) ucRows.push([u.code, u.name, u.category, csci(u.device_id)]);
    const ucLinks = await q(db, `SELECT ruc.requirement_id AS r, uc.code FROM requirement_use_cases ruc JOIN use_cases uc ON uc.id = ruc.use_case_id WHERE uc.project_id = $1 ORDER BY uc.code`, [projectId]);
    const ucOf = (reqId: string) => ucLinks.filter((l) => l.r === reqId).map((l) => String(l.code)).join(", ");
    const links = await q(db, `SELECT tl.requirement_id AS r, tl.design_id AS d, tl.test_id AS t FROM traceability_links tl JOIN requirement_items ri ON ri.id = tl.requirement_id WHERE ri.project_id = $1 ORDER BY tl.design_id, tl.test_id`, [projectId]);
    const linked = (reqId: string, k: "d" | "t") => [...new Set(links.filter((l) => l.r === reqId && l[k]).map((l) => String(l[k])))];
    const reqsOfTest = (testId: string) => [...new Set(links.filter((l) => l.t === testId).map((l) => String(l.r)))].sort();
    const parents = await loadParents(db, projectId);
    const allocations = await loadAllocations(db, projectId);
    const unitName = new Map((await q(db, `SELECT su.id, su.name FROM software_units su JOIN devices d ON d.id = su.device_id WHERE d.project_id = $1`, [projectId])).map((u) => [String(u.id), String(u.name)]));
    const allocText = (id: string) => (allocations.get(id) ?? []).map((u) => unitName.get(u) ?? "").filter(Boolean).join(", ");
    const reqs = await q(db, `SELECT r.*, su.name AS unit_name FROM requirement_items r LEFT JOIN software_units su ON su.id = r.software_unit_id WHERE r.project_id = $1 ORDER BY r.id`, [projectId]);
    const tests = await q(db, `SELECT t.*, su.name AS unit_name FROM test_cases t LEFT JOIN software_units su ON su.id = t.software_unit_id WHERE t.project_id = $1 ORDER BY t.id`, [projectId]);
    const statusOf = new Map(tests.map((t) => [String(t.id), STATUS_OUT[t.status] ?? ""]));
    const sub = (r: Record<string, any>) => (r.subcategory ? subLabel.get(r.subcategory) ?? "" : "");

    for (const r of reqs.filter((x) => !x.device_id)) {
      sysRows.push([r.id, r.category, sub(r), r.title, r.description, r.source, r.source_ref, methodLabels(r.verification_methods)]);
    }
    const software = reqs.filter((x) => x.device_id);
    for (const r of software) {
      swRows.push([r.id, (parents.get(r.id) ?? []).join(", "), csci(r.device_id), r.unit_name, r.category, sub(r), r.title, r.description, r.source, r.source_ref, methodLabels(r.verification_methods), ucOf(r.id)]);
      designRows.push([r.id, r.title, csci(r.device_id), r.design_overview, r.design_decisions, allocText(r.id), linked(r.id, "d").join(", ")]);
    }
    for (const t of tests) {
      const spec = normalizeSpec(t.test_spec);
      testRows.push([t.id, reqsOfTest(t.id).join(", "), csci(t.device_id), t.unit_name, t.category, t.description, t.purpose, t.assumptions, spec.haltActions, t.test_date, t.test_place, t.tester, t.witness, t.result_summary, t.problems]);
      const numbers = stepNumbers(spec.steps);
      spec.steps.forEach((s, i) => stepRows.push([t.id, numbers[i], s.branch ? "Y" : "", s.procedure, s.expected, RESULT_OUT[s.result], s.note]));
      for (const ft of FIXED_TABLES) {
        ft.rows.forEach((label, i) => {
          const v = spec[ft.key][i];
          fixedRows.push(typeof v === "string" ? [t.id, ft.name, label, "", v] : [t.id, ft.name, label, v.condition, v.content]);
        });
      }
    }
    // 추적 매트릭스: 체계 요구사항마다 할당된 SW 요구사항 한 줄씩(할당 안 된 것도 한 줄), 이어서 상위가 없는 SW 요구사항
    const byId = new Map(reqs.map((r) => [String(r.id), r]));
    const swLine = (sys: Record<string, any> | null, r: Record<string, any> | null): (string | null)[] => {
      const tIds = r ? linked(r.id, "t") : [];
      return [sys?.id ?? "", sys?.title ?? "", r?.id ?? "", r?.title ?? "", r ? csci(r.device_id) : "", methodLabels((r ?? sys)?.verification_methods), r ? allocText(r.id) : "", r ? linked(r.id, "d").join(", ") : "", tIds.join(", "), tIds.map((t) => statusOf.get(t) ?? "").join(", ")];
    };
    for (const sys of reqs.filter((x) => !x.device_id)) {
      const kids = software.filter((r) => (parents.get(r.id) ?? []).includes(sys.id));
      if (kids.length === 0) matrixRows.push(swLine(sys, null));
      for (const r of kids) matrixRows.push(swLine(sys, r));
    }
    for (const r of software.filter((x) => !(parents.get(x.id) ?? []).some((p) => byId.get(p) && !byId.get(p)!.device_id))) matrixRows.push(swLine(null, r));
  }
  addSheet(wb, SHEETS.system, SYS_COLS, sysRows, { 기능구분: lists.기능구분 });
  if (include.has(SHEETS.software)) addSheet(wb, SHEETS.software, SW_COLS, swRows, lists);
  if (include.has(SHEETS.design)) addSheet(wb, SHEETS.design, DESIGN_COLS, designRows);
  if (include.has(SHEETS.test)) {
    addSheet(wb, SHEETS.test, TEST_COLS, testRows, lists);
    addSheet(wb, SHEETS.step, STEP_COLS, stepRows, { 결과: ["양호", "불량"], 가지: ["Y"] });
    addSheet(wb, SHEETS.fixed, FIXED_COLS, fixedRows, { 표: FIXED_TABLES.map((t) => t.name) });
  }
  if (include.has(SHEETS.uc)) addSheet(wb, SHEETS.uc, UC_COLS, ucRows, lists);
  if (filled) addSheet(wb, SHEETS.matrix, MATRIX_COLS, matrixRows);

  const methods = VERIFICATION_METHODS.map((m) => m.label).join(", ");
  const guide: (string | null)[][] = [
    ["시트 구성", "체계 요구사항(SRR·SFR → SSRS) → SW 요구사항(SSR → SRS) → 설계(PDR·CDR → SDD) → 시험 항목(TRR → STD) 순서입니다. 시트끼리는 식별자 열(상위 요구사항, 요구사항 식별자, 확인하는 요구사항)로 잇습니다. 추적 매트릭스는 읽기 전용이라 올릴 때 읽지 않습니다."],
    ["올릴 때", "식별자가 이미 있으면 그 항목을 고치고, 없으면 새로 만듭니다. 식별자를 비우면 규칙대로 자동으로 붙습니다(기능구분 필요). 일부 시트만 남겨 올려도 됩니다."],
    ["빈 칸", "빈 칸은 '그대로 둔다'는 뜻입니다. 내용을 지우려면 화면에서 지우세요. 아무 항목도 삭제되지 않고, 연결은 더해지기만 합니다."],
    ["다른 시트에서 가리키기", "새로 만드는 체계 요구사항·SW 요구사항·시험을 다른 시트에서 가리키려면 식별자를 직접 적으세요(비우면 올린 뒤에야 번호가 정해집니다)."],
    ["체계 요구사항", "담당 CSCI가 없는 요구사항입니다. SSRS 3장(세부 구분이 정하는 절)·4장(검증 방법)·5장에 들어갑니다. SW 요구사항(CSCI 있음)은 이 시트에서 고치지 않습니다."],
    ["SW 요구사항: 상위 요구사항", "체계 요구사항의 식별자를 쉼표로 여러 개 적을 수 있습니다. 적힌 것이 더해집니다."],
    ["SW 요구사항: CSCI", devices.length ? `약어 또는 식별자를 적습니다: ${devices.map((d) => `${deviceToken(d)}(${d.name})`).join(", ")}. 새 SW 요구사항에는 꼭 적습니다.` : "등록된 CSCI가 없습니다. 프로젝트 홈의 구성 탭에서 먼저 등록하세요."],
    ["담당 CSC/CSU", "그 CSCI에 등록된 CSC/CSU의 이름을 적습니다(선택). 식별자 번호를 정하는 '담당'이고 설계 할당과는 다릅니다."],
    ["출처·출처 항목", "출처에는 근거 문서(제안요청서·ROC·체계 규격 등)를, 출처 항목에는 그 문서의 조항·항목 번호를 적습니다."],
    ["검증 방법", `${methods} 중에서 쉼표로 여러 개를 적습니다. 적으면 기존 값을 바꿉니다(SSRS 4장 '요구사항 만족여부 판단 방법').`],
    ["설계", "SW 요구사항 식별자마다 한 줄입니다. 제목(참고)·CSCI(참고)는 읽지 않습니다. 설계결정사항은 한 칸 안에서 줄을 바꿔(Alt+Enter) 한 줄에 한 항목씩 적습니다."],
    ["설계: 할당 CSC/CSU", "그 요구사항의 CSCI에 등록된 CSC/CSU 이름을 쉼표로 적습니다(PDR은 CSC, CDR은 CSU까지). 적힌 할당이 더해지고 기존 할당은 지워지지 않습니다."],
    ["설계: 설계 식별자", "이미 있는 설계 식별자(인터페이스·데이터베이스 설계 등)를 쉼표로 적으면 연결이 더해집니다. CSC/CSU는 할당 칸을 쓰세요."],
    ["시험 항목: 확인하는 요구사항", "그 시험이 확인하는 요구사항 식별자를 쉼표로 적습니다. 적힌 연결이 더해집니다."],
    ["Use Case", "Use Case 시트에 식별자(비우면 자동)와 이름을 적고, SW 요구사항 시트의 '관련 Use Case'에 그 식별자를 쉼표로 적습니다."],
    ["시험 절차", "한 시험의 행이 하나라도 있으면 그 시험의 절차 전체가 시트의 내용으로 바뀝니다. 순번 열은 읽지 않습니다(위에서 아래 순서). 가지 단계는 '가지'에 Y. 결과는 양호·불량 또는 빈 칸(시험 전)."],
    ["시험 고정표", `표는 ${FIXED_TABLES.map((t) => t.name).join(" · ")}. 구분은 양식에 정해진 이름 그대로 적습니다. 예상 결과·평가 기준은 '내용' 칸만 씁니다.`],
    ["기능구분", FUNCTION_CODES.map((f) => `${f.code}(${f.label})`).join(", ")],
    ["세부 구분", FUNCTION_CODE_LIST.map((c) => `${c}: ${SUBCATEGORIES.filter((s) => s.category === c).map((s) => s.label + (s.systemOnly ? "(체계 요구사항만)" : "")).join(" / ")}`).join("\n") + "\n비우면 기능구분의 첫 항목입니다."],
  ];
  for (const ft of FIXED_TABLES) guide.push([`고정표 구분: ${ft.name}`, ft.rows.join("\n")]);
  const gs = addSheet(wb, SHEETS.guide, ["항목", "설명"], guide);
  gs.getColumn(2).width = 110;
  return wb;
}

// ───────────── 올리기 ─────────────

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "object") {
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    const o = v as { richText?: { text: string }[]; text?: unknown; result?: unknown };
    if (Array.isArray(o.richText)) return o.richText.map((t) => t.text).join("");
    if (o.text !== undefined) return String(o.text);
    if (o.result !== undefined) return String(o.result ?? "");
    return "";
  }
  return String(v);
}

interface SheetRow {
  number: number;
  get(col: string): string;
}
/** 머리글(1행)의 이름으로 칸을 찾는다. 열 순서가 달라도 되고 모르는 열은 무시한다. */
function readSheet(wb: ExcelJS.Workbook, name: string, known: string[]): SheetRow[] {
  const ws = wb.getWorksheet(name);
  if (!ws) return [];
  if (ws.rowCount - 1 > MAX_ROWS) throw unprocessable(`'${name}' 시트의 행이 너무 많습니다(최대 ${MAX_ROWS}행).`);
  const header = (ws.getRow(1).values as ExcelJS.CellValue[]).map((v) => cellText(v).trim());
  const index = new Map<string, number>();
  header.forEach((h, i) => {
    if (known.includes(h) && !index.has(h)) index.set(h, i);
  });
  const out: SheetRow[] = [];
  for (const row of ws.getRows(2, Math.max(ws.rowCount - 1, 0)) ?? []) {
    const values = row.values as ExcelJS.CellValue[];
    const get = (col: string) => (index.has(col) ? cellText(values[index.get(col)!]).trim() : "");
    if (known.every((c) => !get(c))) continue; // 빈 행
    out.push({ number: row.number, get });
  }
  return out;
}

interface Counts {
  added: number;
  updated: number;
  unchanged: number;
}
export interface ExcelImportReport {
  requirements: Counts;
  design: Counts;
  tests: Counts;
  links: { added: number };
  useCases: Counts;
  skipped: { sheet: string; row: number; reason: string }[];
}

const tooLong = (v: string, max: number) => v.length > max;
const list = (v: string) => [...new Set(v.split(/[,\n;]/).map((s) => s.trim()).filter(Boolean))];
const counts = (): Counts => ({ added: 0, updated: 0, unchanged: 0 });

/** 엑셀의 내용을 프로젝트에 반영한다. 호출한 쪽이 트랜잭션을 연다(미리보기는 되돌린다). */
export async function applyRequirementWorkbook(db: Db, projectId: string, wb: ExcelJS.Workbook): Promise<ExcelImportReport> {
  const readable = [SHEETS.system, SHEETS.software, SHEETS.design, SHEETS.test, SHEETS.step, SHEETS.fixed, SHEETS.uc];
  if (!readable.some((s) => wb.getWorksheet(s))) {
    throw unprocessable(wb.getWorksheet("요구사항") ? "예전(0.8) 양식입니다. 이 화면에서 새 양식을 내려받아 옮겨 적으세요." : `읽을 시트가 없습니다(${readable.join(", ")}). 이 화면에서 내려받은 양식을 쓰세요.`);
  }
  const report: ExcelImportReport = { requirements: counts(), design: counts(), tests: counts(), links: { added: 0 }, useCases: counts(), skipped: [] };
  const skip = (sheet: string, row: number, reason: string) => {
    if (report.skipped.length < 200) report.skipped.push({ sheet, row, reason });
  };

  const devices = (await q(db, `SELECT id, id_code AS "idCode", name FROM devices WHERE project_id = $1`, [projectId])) as { id: string; idCode: string | null; name: string }[];
  const units = (await q(db, `SELECT su.id, su.device_id AS "deviceId", su.name FROM software_units su JOIN devices d ON d.id = su.device_id WHERE d.project_id = $1`, [projectId])) as { id: string; deviceId: string; name: string }[];
  const subByLabel = new Map(SUBCATEGORIES.map((s) => [`${s.category}:${s.label}`, s.code]));
  const findDevice = (v: string) => devices.find((d) => d.id === v) ?? devices.find((d) => deviceToken(d) === v.toUpperCase()) ?? devices.find((d) => d.name === v);

  /** CSCI·담당 CSC/CSU 칸을 해석한다. 문제가 있으면 이유(문자열). 칸이 비었으면 {}(그대로 둔다). */
  const assignment = (row: SheetRow): { deviceId?: string | null; unitId?: string | null } | string => {
    const dv = row.get("CSCI");
    const uv = row.get("담당 CSC/CSU");
    if (!dv && !uv) return {};
    let device = dv ? findDevice(dv) : undefined;
    if (dv && !device) return `CSCI '${dv}'을(를) 찾을 수 없음`;
    if (!uv) return { deviceId: device!.id, unitId: null };
    const candidates = units.filter((u) => u.name === uv && (!device || u.deviceId === device.id));
    if (candidates.length === 0) return `담당 CSC/CSU '${uv}'을(를) 찾을 수 없음`;
    if (candidates.length > 1) return `담당 CSC/CSU '${uv}'이(가) 여러 CSCI에 있어 CSCI를 함께 적어야 함`;
    device = device ?? devices.find((d) => d.id === candidates[0].deviceId);
    return { deviceId: device!.id, unitId: candidates[0].id };
  };
  const exists = async (table: string, id: string): Promise<"here" | "elsewhere" | null> => {
    const r = (await q(db, `SELECT project_id AS p FROM ${table} WHERE id = $1`, [id]))[0];
    return r ? (r.p === projectId ? "here" : "elsewhere") : null;
  };
  /** 바뀐 칸만 UPDATE한다. 바뀐 것이 있으면 true. */
  const update = async (table: string, id: string, cur: Record<string, any>, next: Record<string, unknown>) => {
    const changed = Object.entries(next).filter(([k, v]) => v !== undefined && JSON.stringify(cur[k] ?? null) !== JSON.stringify(v ?? null));
    if (changed.length === 0) return false;
    await db.query(`UPDATE ${table} SET ${changed.map(([k], i) => `${k} = $${i + 2}`).join(", ")} WHERE id = $1`, [id, ...changed.map(([, v]) => v)]);
    return true;
  };
  /** 요구사항·시험 연결을 더한다(이미 있으면 그대로). */
  const linkTest = async (sheet: string, rowNo: number, reqId: string, testId: string) => {
    if ((await exists("requirement_items", reqId)) !== "here") return skip(sheet, rowNo, `요구사항 '${reqId}'이(가) 이 프로젝트에 없어 연결하지 않음`);
    if ((await q(db, `SELECT 1 AS x FROM traceability_links WHERE requirement_id = $1 AND test_id = $2`, [reqId, testId]))[0]) return;
    const owner = (await q(db, `SELECT device_id AS d, software_unit_id AS u FROM requirement_items WHERE id = $1`, [reqId]))[0];
    await db.query(`INSERT INTO traceability_links (requirement_id, test_id, device_id, software_unit_id) VALUES ($1,$2,$3,$4)`, [reqId, testId, owner?.d ?? null, owner?.u ?? null]);
    report.links.added++;
  };

  // 0) Use Case (SW 요구사항 시트가 식별자로 가리킨다). 식별자는 프로젝트 안에서만 유일하다.
  for (const row of readSheet(wb, SHEETS.uc, UC_COLS)) {
    let code = row.get("식별자");
    const category = row.get("기능구분").toUpperCase();
    const name = row.get("Use Case명");
    const dv = row.get("CSCI");
    const device = dv ? findDevice(dv) : undefined;
    const bad = category && !(FUNCTION_CODE_LIST as string[]).includes(category) ? `기능구분 '${category}'을(를) 알 수 없음`
      : code && !isSafeId(code) ? "식별자에 쓸 수 없는 글자가 있음"
      : dv && !device ? `CSCI '${dv}'을(를) 찾을 수 없음`
      : tooLong(name, SHORT) ? `'Use Case명'의 글자가 너무 김(최대 ${SHORT}자)` : "";
    if (bad) {
      skip(SHEETS.uc, row.number, bad);
      continue;
    }
    const cur = code ? (await q(db, `SELECT id, name, category, device_id FROM use_cases WHERE project_id = $1 AND code = $2`, [projectId, code]))[0] : null;
    if (cur) {
      const next: Record<string, unknown> = {};
      if (name) next.name = name;
      if (category) next.category = category;
      if (device) next.device_id = device.id;
      report.useCases[(await update("use_cases", cur.id, cur, next)) ? "updated" : "unchanged"]++;
    } else {
      code = code || (await nextUseCaseCode(db, projectId, { category: category || null, deviceId: device?.id ?? null }));
      await db.query(`INSERT INTO use_cases (project_id, code, name, category, device_id) VALUES ($1,$2,$3,$4,$5)`, [projectId, code, name || null, category || null, device?.id ?? null]);
      report.useCases.added++;
    }
  }

  // 1) 요구사항: 체계 요구사항 시트, 이어서 SW 요구사항 시트
  const REQ_TEXT: [string, string, number][] = [["제목", "title", SHORT], ["본문", "description", LONG], ["출처", "source", SHORT], ["출처 항목", "source_ref", SHORT]];
  const pendingSw: { id: string; row: SheetRow }[] = [];
  const upsertRequirement = async (sheet: string, row: SheetRow, system: boolean): Promise<string | null> => {
    let id = row.get("식별자");
    const category = row.get("기능구분").toUpperCase();
    if (category && !(FUNCTION_CODE_LIST as string[]).includes(category)) return (skip(sheet, row.number, `기능구분 '${category}'을(를) 알 수 없음`), null);
    if (id && !isSafeId(id)) return (skip(sheet, row.number, "식별자에 쓸 수 없는 글자가 있음"), null);
    const a = system ? {} : assignment(row);
    if (typeof a === "string") return (skip(sheet, row.number, a), null);
    const text: Record<string, unknown> = {};
    let bad = "";
    for (const [col, field, max] of REQ_TEXT) {
      const v = row.get(col);
      if (tooLong(v, max)) bad = `'${col}'의 글자가 너무 김(최대 ${max}자)`;
      else if (v) text[field] = v;
    }
    const methodText = row.get("검증 방법");
    const badMethods = methodText ? unknownMethods(methodText) : [];
    if (!bad && badMethods.length) bad = `검증 방법 '${badMethods.join(", ")}'을(를) 알 수 없음(${VERIFICATION_METHODS.map((m) => m.label).join("·")})`;
    else if (methodText) text.verification_methods = storeMethods(parseMethods(methodText));
    const where = id ? await exists("requirement_items", id) : null;
    if (where === "elsewhere") bad = `식별자 ${id}은(는) 이 서버의 다른 프로젝트에서 사용 중`;
    const cur = where === "here" ? (await q(db, `SELECT * FROM requirement_items WHERE id = $1`, [id]))[0] : null;
    const effCategory = category || cur?.category;
    if (!bad && !effCategory) bad = "새 요구사항은 기능구분이 필요함";
    const deviceId = a.deviceId !== undefined ? a.deviceId : cur?.device_id ?? null;
    if (!bad && system && cur?.device_id) bad = "SW 요구사항(CSCI 있음)이라 SW 요구사항 시트에서 고칩니다";
    if (!bad && !system && !deviceId) bad = cur ? "체계 요구사항(CSCI 없음)이라 체계 요구사항 시트에서 고칩니다(CSCI를 적으면 SW 요구사항이 됩니다)" : "새 SW 요구사항은 CSCI가 필요함";
    let subcategory: string | null | undefined;
    const subText = row.get("세부 구분");
    if (!bad && subText) {
      const code = subByLabel.get(`${effCategory}:${subText}`) ?? (SUBCATEGORIES.some((s) => s.code === subText.toUpperCase()) ? subText.toUpperCase() : undefined);
      const problem = code ? subcategoryProblem(effCategory, code, Boolean(deviceId)) : `세부 구분 '${subText}'은(는) 기능구분 ${effCategory}에 없음`;
      if (problem) bad = problem;
      else subcategory = code === defaultSubcategory(effCategory).code ? null : code;
    }
    if (bad) return (skip(sheet, row.number, bad), null);
    if (cur) {
      const next: Record<string, unknown> = { ...text };
      if (category) next.category = category;
      if (a.deviceId !== undefined) Object.assign(next, { device_id: a.deviceId, software_unit_id: a.unitId ?? null });
      if (subcategory !== undefined) next.subcategory = subcategory;
      // 기능구분·담당만 바꿔 맞지 않게 된 옛 세부 구분은 비운다(화면에서 고칠 때와 같다).
      else if (subcategoryProblem(effCategory, cur.subcategory, Boolean(deviceId))) next.subcategory = null;
      report.requirements[(await update("requirement_items", id, cur, next)) ? "updated" : "unchanged"]++;
    } else {
      id = id || (await nextId(db, projectId, "requirement", { category: effCategory, deviceId, unitId: a.unitId ?? null }));
      const cols = ["id", "project_id", "category", "device_id", "software_unit_id", "subcategory", ...Object.keys(text)];
      await db.query(`INSERT INTO requirement_items (${cols.join(", ")}) VALUES (${cols.map((_c, i) => `$${i + 1}`).join(", ")})`, [id, projectId, effCategory, deviceId, a.unitId ?? null, subcategory ?? null, ...Object.values(text)]);
      report.requirements.added++;
    }
    return id;
  };
  for (const row of readSheet(wb, SHEETS.system, SYS_COLS)) await upsertRequirement(SHEETS.system, row, true);
  for (const row of readSheet(wb, SHEETS.software, SW_COLS)) {
    const id = await upsertRequirement(SHEETS.software, row, false);
    if (id) pendingSw.push({ id, row });
  }

  // 2) 시험 항목과 절차·고정표
  const stepRows = readSheet(wb, SHEETS.step, STEP_COLS);
  const fixedRows = readSheet(wb, SHEETS.fixed, FIXED_COLS);
  const specEdits = new Map<string, { steps?: TestSpec["steps"]; fixed: { row: SheetRow; table: (typeof FIXED_TABLES)[number]; index: number }[] }>();
  const editOf = (id: string) => specEdits.get(id) ?? specEdits.set(id, { fixed: [] }).get(id)!;
  for (const row of stepRows) {
    const id = row.get("시험 식별자");
    if (!id) {
      skip(SHEETS.step, row.number, "시험 식별자 없음");
      continue;
    }
    const result = RESULT_IN[row.get("결과").toUpperCase()] ?? RESULT_IN[row.get("결과")];
    if (result === undefined) {
      skip(SHEETS.step, row.number, `결과 '${row.get("결과")}'은(는) 양호·불량 또는 빈 칸이어야 함`);
      continue;
    }
    if (["시험절차", "예상결과", "비고"].some((c) => tooLong(row.get(c), MAX_CELL))) {
      skip(SHEETS.step, row.number, `칸의 글자가 너무 김(최대 ${MAX_CELL}자)`);
      continue;
    }
    const e = editOf(id);
    e.steps = e.steps ?? [];
    if (e.steps.length >= MAX_STEPS) {
      skip(SHEETS.step, row.number, `절차가 너무 많음(최대 ${MAX_STEPS}단계)`);
      continue;
    }
    e.steps.push({ branch: /^(y|yes|o|○|1|true|예)$/i.test(row.get("가지")), procedure: row.get("시험절차"), expected: row.get("예상결과"), result, note: row.get("비고") });
  }
  for (const row of fixedRows) {
    const id = row.get("시험 식별자");
    const table = FIXED_TABLES.find((t) => t.name === row.get("표"));
    const index = table ? (table.rows as readonly string[]).indexOf(row.get("구분")) : -1;
    if (!id || !table || index < 0) {
      skip(SHEETS.fixed, row.number, !id ? "시험 식별자 없음" : !table ? `표 '${row.get("표")}'을(를) 알 수 없음` : `구분 '${row.get("구분")}'이(가) 양식의 이름과 다름`);
      continue;
    }
    if (tooLong(row.get("조건"), MAX_CELL) || tooLong(row.get("내용"), MAX_CELL)) {
      skip(SHEETS.fixed, row.number, `칸의 글자가 너무 김(최대 ${MAX_CELL}자)`);
      continue;
    }
    editOf(id).fixed.push({ row, table, index });
  }

  const TEST_TEXT: [string, string, number][] = [["시험명", "description", SHORT], ["개요 및 목적", "purpose", LONG], ["가정 및 제약사항", "assumptions", LONG], ["시험일시", "test_date", SHORT], ["시험장소", "test_place", SHORT], ["시험수행자", "tester", SHORT], ["시험입회자", "witness", SHORT], ["결과 요약", "result_summary", LONG], ["직면한 문제점", "problems", LONG]];
  const applySpec = async (id: string, halt: string, countIt: boolean) => {
    const e = specEdits.get(id);
    if (!e && !halt) return false;
    const cur = (await q(db, `SELECT status, test_spec FROM test_cases WHERE id = $1 AND project_id = $2`, [id, projectId]))[0];
    if (!cur) return false;
    const spec = normalizeSpec(cur.test_spec);
    const before = JSON.stringify(spec);
    if (e?.steps) spec.steps = e.steps;
    for (const f of e?.fixed ?? []) {
      if (f.table.pair) {
        const p = spec[f.table.key][f.index];
        if (f.row.get("조건")) p.condition = f.row.get("조건");
        if (f.row.get("내용")) p.content = f.row.get("내용");
      } else if (f.row.get("내용")) spec[f.table.key][f.index] = f.row.get("내용");
    }
    if (halt) spec.haltActions = halt.slice(0, MAX_CELL * 2);
    if (JSON.stringify(spec) === before) return false;
    const derived = statusFromSteps(spec.steps);
    const status = cur.status === "BLOCKED" && derived === "NOT_STARTED" ? "BLOCKED" : derived;
    await db.query(`UPDATE test_cases SET test_spec = $1, status = $2 WHERE id = $3`, [isEmptySpec(spec) ? null : spec, status, id]);
    if (countIt) report.tests.updated++;
    return true;
  };

  const seenTests = new Set<string>();
  const pendingTests: { id: string; row: SheetRow }[] = [];
  for (const row of readSheet(wb, SHEETS.test, TEST_COLS)) {
    let id = row.get("식별자");
    const category = row.get("기능구분").toUpperCase();
    if (category && !(FUNCTION_CODE_LIST as string[]).includes(category)) {
      skip(SHEETS.test, row.number, `기능구분 '${category}'을(를) 알 수 없음`);
      continue;
    }
    if (id && !isSafeId(id)) {
      skip(SHEETS.test, row.number, "식별자에 쓸 수 없는 글자가 있음");
      continue;
    }
    const a = assignment(row);
    if (typeof a === "string") {
      skip(SHEETS.test, row.number, a);
      continue;
    }
    const text: Record<string, unknown> = {};
    let bad = "";
    for (const [col, field, max] of TEST_TEXT) {
      const v = row.get(col);
      if (tooLong(v, max)) bad = `'${col}'의 글자가 너무 김(최대 ${max}자)`;
      else if (v) text[field] = v;
    }
    if (bad) {
      skip(SHEETS.test, row.number, bad);
      continue;
    }
    const where = id ? await exists("test_cases", id) : null;
    if (where === "elsewhere") {
      skip(SHEETS.test, row.number, `식별자 ${id}은(는) 이 서버의 다른 프로젝트에서 사용 중`);
      continue;
    }
    if (where === "here") {
      const cur = (await q(db, `SELECT * FROM test_cases WHERE id = $1`, [id]))[0];
      const next: Record<string, unknown> = { ...text };
      if (category) next.category = category;
      if (a.deviceId !== undefined) Object.assign(next, { device_id: a.deviceId, software_unit_id: a.unitId ?? null });
      const changed = await update("test_cases", id, cur, next);
      const specChanged = await applySpec(id, row.get("정지 시 행동"), false);
      report.tests[changed || specChanged ? "updated" : "unchanged"]++;
    } else {
      id = id || (await nextId(db, projectId, "test", { category: category || undefined, deviceId: a.deviceId ?? null, unitId: a.unitId ?? null }));
      const cols = ["id", "project_id", "category", "device_id", "software_unit_id", ...Object.keys(text)];
      await db.query(`INSERT INTO test_cases (${cols.join(", ")}) VALUES (${cols.map((_c, i) => `$${i + 1}`).join(", ")})`, [id, projectId, category || null, a.deviceId ?? null, a.unitId ?? null, ...Object.values(text)]);
      await applySpec(id, row.get("정지 시 행동"), false);
      report.tests.added++;
    }
    seenTests.add(id);
    pendingTests.push({ id, row });
  }
  // 시험 항목 시트에 없는 시험의 절차·고정표
  for (const id of specEdits.keys()) {
    if (seenTests.has(id)) continue;
    if ((await exists("test_cases", id)) !== "here") {
      skip(SHEETS.step, 0, `시험 ${id}이(가) 이 프로젝트에 없음(절차·고정표를 반영하지 않음)`);
      continue;
    }
    await applySpec(id, "", true);
  }

  // 3) 연결(모든 요구사항·시험을 만든 뒤): SW 요구사항의 상위 요구사항·Use Case, 시험이 확인하는 요구사항
  for (const { id, row } of pendingSw) {
    const good: string[] = [];
    for (const parent of list(row.get("상위 요구사항"))) {
      const p = parent === id ? null : (await q(db, `SELECT project_id AS p, device_id AS d FROM requirement_items WHERE id = $1`, [parent]))[0];
      if (!p || p.p !== projectId) skip(SHEETS.software, row.number, `상위 요구사항 '${parent}'을(를) 이 프로젝트에서 찾을 수 없음`);
      else good.push(parent);
    }
    if (good.length) {
      const before = (await loadParents(db, projectId)).get(id)?.length ?? 0;
      await addParents(db, projectId, id, good);
      report.links.added += ((await loadParents(db, projectId)).get(id)?.length ?? 0) - before;
    }
    for (const code of list(row.get("관련 Use Case"))) {
      const uc = (await q(db, `SELECT id FROM use_cases WHERE project_id = $1 AND code = $2`, [projectId, code]))[0];
      if (!uc) skip(SHEETS.software, row.number, `Use Case '${code}'이(가) 이 프로젝트에 없어 연결하지 않음`);
      else if (!(await q(db, `SELECT 1 AS x FROM requirement_use_cases WHERE requirement_id = $1 AND use_case_id = $2`, [id, uc.id]))[0]) {
        await db.query(`INSERT INTO requirement_use_cases (requirement_id, use_case_id) VALUES ($1,$2)`, [id, uc.id]);
        report.links.added++;
      }
    }
  }
  for (const { id, row } of pendingTests) for (const r of list(row.get("확인하는 요구사항"))) await linkTest(SHEETS.test, row.number, r, id);

  // 4) 설계: SW 요구사항마다 설계 결정사항, CSC/CSU 할당, 그 밖의 설계 식별자
  for (const row of readSheet(wb, SHEETS.design, DESIGN_COLS)) {
    const id = row.get("요구사항 식별자");
    const cur = id ? (await q(db, `SELECT * FROM requirement_items WHERE id = $1 AND project_id = $2`, [id, projectId]))[0] : null;
    const overview = row.get("구현 개요");
    const decisions = row.get("설계결정사항");
    const unitNames = list(row.get("할당 CSC/CSU"));
    const designIds = list(row.get("설계 식별자"));
    const bad = !id ? "요구사항 식별자 없음"
      : !cur ? `요구사항 '${id}'이(가) 이 프로젝트에 없음(새 요구사항은 SW 요구사항 시트에 적습니다)`
      : !cur.device_id && (overview || decisions || unitNames.length) ? "체계 요구사항(CSCI 없음)은 설계 시트에 적지 않습니다(SW 요구사항에 할당합니다)"
      : tooLong(overview, LONG) || tooLong(decisions, LONG) ? `칸의 글자가 너무 김(최대 ${LONG}자)` : "";
    if (bad) {
      skip(SHEETS.design, row.number, bad);
      continue;
    }
    const next: Record<string, unknown> = {};
    if (overview) next.design_overview = overview;
    if (decisions) next.design_decisions = decisions;
    let changed = await update("requirement_items", id, cur!, next);
    // 할당: 이미 할당된 것(내려받은 파일을 그대로 올린 경우)은 그대로 둔다.
    const already = new Set((await loadAllocationsOf(db, id)).map((u) => units.find((x) => x.id === u)?.name));
    const unitIds: string[] = [];
    for (const name of unitNames) {
      if (already.has(name)) continue;
      const u = units.find((x) => x.name === name && x.deviceId === cur!.device_id);
      if (!u) skip(SHEETS.design, row.number, `할당 CSC/CSU '${name}'을(를) 요구사항의 CSCI에서 찾을 수 없음`);
      else unitIds.push(u.id);
    }
    if (unitIds.length) {
      try {
        await addAllocations(db, projectId, id, unitIds);
        report.links.added += unitIds.length;
        changed = true;
      } catch (e) {
        // 검사에서 걸린 것(설계 식별자 없음 등)만 건너뛴다 — setAllocations는 모두 검사한 뒤 쓰므로 일부만 저장되지 않는다. DB 오류는 그대로 던진다.
        if (!(e instanceof HttpError)) throw e;
        skip(SHEETS.design, row.number, e.message);
      }
    }
    for (const d of designIds) {
      if ((await exists("design_items", d)) !== "here") {
        skip(SHEETS.design, row.number, `설계 식별자 '${d}'이(가) 이 프로젝트에 없어 연결하지 않음`);
        continue;
      }
      if ((await q(db, `SELECT 1 AS x FROM traceability_links WHERE requirement_id = $1 AND design_id = $2`, [id, d]))[0]) continue;
      await db.query(`INSERT INTO traceability_links (requirement_id, design_id, device_id, software_unit_id) VALUES ($1,$2,$3,$4)`, [id, d, cur!.device_id ?? null, cur!.software_unit_id ?? null]);
      report.links.added++;
      changed = true;
    }
    report.design[changed ? "updated" : "unchanged"]++;
  }
  return report;
}
