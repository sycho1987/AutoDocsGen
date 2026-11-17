import ExcelJS from "exceljs";
import { QueryableClient } from "../db";
import { unprocessable } from "../http";
import { isSafeId } from "../schemas";
import { deviceToken, FUNCTION_CODE_LIST, FUNCTION_CODES, nextId, nextUseCaseCode } from "./identifiers";
import { addParents, loadParents } from "./requirementParents";
import { addAllocations, loadAllocations, loadAllocationsOf } from "./requirementAllocations";
import { methodLabels, parseMethods, storeMethods, unknownMethods, VERIFICATION_METHODS } from "./verification";
import { defaultSubcategory, SUBCATEGORIES, subcategoryProblem } from "./requirementSections";
import { CRITERIA_ROWS, EXPECTED_ROWS, INPUT_ROWS, isEmptySpec, MAX_CELL, MAX_STEPS, normalizeSpec, PRECONDITION_ROWS, statusFromSteps, stepNumbers, TestSpec } from "./testSpec";

// 요구사항 – 설계 결정사항 – 설계 사항(설계 식별자) – 시험의 관계를 엑셀 한 파일로 내려받고 올린다.
//   시트 "요구사항"    명세·설계 결정사항과, 이 요구사항에 연결된 설계·시험 식별자(쉼표로 여러 개)
//   시트 "시험"        시험 케이스(시험명·개요·결과 등)
//   시트 "시험 절차"   시험마다 단계(가지·절차·예상결과·결과·비고)
//   시트 "시험 고정표" 시험마다 선행 조건·입력자료·예상 결과·평가 기준(구분은 양식에 정해져 있다)
//   시트 "Use Case"    Use Case(식별자·이름·기능구분·담당 CSCI). 요구사항 시트의 "관련 Use Case"가 이 식별자를 가리킨다
//   시트 "안내"        쓰는 법과 고를 수 있는 값
// 올릴 때의 규칙: 식별자가 이미 있으면 그 항목을 고치고(빈 칸은 그대로 둔다), 없으면 새로 만든다(식별자를 비우면 규칙대로 붙인다).
// 아무것도 지우지 않는다. 연결은 더하기만 한다. 시험 절차는 그 시험의 행이 시트에 있으면 통째로 바꾼다.
// 설계 식별자는 CSC/CSU 구성에서 만들어지므로 여기서 새로 만들지 않고 있는 것만 연결한다.

type Db = Pick<QueryableClient, "query">;
const q = async (db: Db, sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows as Record<string, any>[];

export const SHEETS = { req: "요구사항", test: "시험", step: "시험 절차", fixed: "시험 고정표", uc: "Use Case", guide: "안내" } as const;
const REQ_COLS = ["식별자", "기능구분", "세부 구분", "담당 CSCI", "담당 CSC/CSU", "제목", "본문", "출처", "출처 항목", "검증 방법", "상위 요구사항", "구현 개요", "설계결정사항", "할당 CSC/CSU", "설계 식별자", "시험 식별자", "관련 Use Case"];
const UC_COLS = ["식별자", "Use Case명", "기능구분", "담당 CSCI"];
const TEST_COLS = ["식별자", "기능구분", "담당 CSCI", "담당 CSC/CSU", "시험명", "개요 및 목적", "가정 및 제약사항", "정지 시 행동", "시험일시", "시험장소", "시험수행자", "시험입회자", "결과 요약", "직면한 문제점"];
const STEP_COLS = ["시험 식별자", "순번", "가지", "시험절차", "예상결과", "결과", "비고"];
const FIXED_COLS = ["시험 식별자", "표", "구분", "조건", "내용"];
const FIXED_TABLES = [
  { name: "선행 조건", key: "preconditions", rows: PRECONDITION_ROWS, pair: true },
  { name: "시험 입력자료", key: "inputs", rows: INPUT_ROWS, pair: true },
  { name: "시험 예상 결과", key: "expected", rows: EXPECTED_ROWS, pair: false },
  { name: "평가 기준", key: "criteria", rows: CRITERIA_ROWS, pair: false },
] as const;
const RESULT_OUT: Record<string, string> = { PASS: "양호", FAIL: "불량", "": "" };
const RESULT_IN: Record<string, "PASS" | "FAIL" | ""> = { 양호: "PASS", PASS: "PASS", 불량: "FAIL", FAIL: "FAIL", "": "", "시험 전": "" };
const MAX_ROWS = 5000;
const SHORT = 300;
const LONG = 20000;

// ───────────── 내려받기 ─────────────

function addSheet(wb: ExcelJS.Workbook, name: string, columns: string[], rows: (string | null)[][]) {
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
  return ws;
}

/** 빈 양식(filled=false) 또는 지금 자료가 채워진 파일. */
export async function buildRequirementWorkbook(db: Db, projectId: string, filled: boolean): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  const devices = (await q(db, `SELECT id, id_code AS "idCode", name FROM devices WHERE project_id = $1 ORDER BY id`, [projectId])) as { id: string; idCode: string | null; name: string }[];
  const codeOf = new Map(devices.map((d) => [d.id, deviceToken(d)]));
  const subLabel = new Map(SUBCATEGORIES.map((s) => [s.code, s.label]));

  const reqRows: (string | null)[][] = [];
  const testRows: (string | null)[][] = [];
  const stepRows: (string | null)[][] = [];
  const fixedRows: (string | null)[][] = [];
  const ucRows: (string | null)[][] = [];
  if (filled) {
    const useCases = await q(db, `SELECT id, code, name, category, device_id FROM use_cases WHERE project_id = $1 ORDER BY code`, [projectId]);
    for (const u of useCases) ucRows.push([u.code, u.name, u.category, u.device_id ? codeOf.get(u.device_id) ?? u.device_id : ""]);
    const ucLinks = await q(db, `SELECT ruc.requirement_id AS r, uc.code FROM requirement_use_cases ruc JOIN use_cases uc ON uc.id = ruc.use_case_id WHERE uc.project_id = $1 ORDER BY uc.code`, [projectId]);
    const ucOf = (reqId: string) => ucLinks.filter((l) => l.r === reqId).map((l) => String(l.code)).join(", ");
    const links = await q(db, `SELECT tl.requirement_id AS r, tl.design_id AS d, tl.test_id AS t FROM traceability_links tl JOIN requirement_items ri ON ri.id = tl.requirement_id WHERE ri.project_id = $1 ORDER BY tl.design_id, tl.test_id`, [projectId]);
    const joined = (reqId: string, k: "d" | "t") => [...new Set(links.filter((l) => l.r === reqId && l[k]).map((l) => String(l[k])))].join(", ");
    const parents = await loadParents(db, projectId);
    const allocations = await loadAllocations(db, projectId);
    const unitName = new Map((await q(db, `SELECT su.id, su.name FROM software_units su JOIN devices d ON d.id = su.device_id WHERE d.project_id = $1`, [projectId])).map((u) => [String(u.id), String(u.name)]));
    const reqs = await q(
      db,
      `SELECT r.*, su.name AS unit_name FROM requirement_items r LEFT JOIN software_units su ON su.id = r.software_unit_id WHERE r.project_id = $1 ORDER BY r.id`,
      [projectId]
    );
    for (const r of reqs) {
      reqRows.push([r.id, r.category, r.subcategory ? subLabel.get(r.subcategory) ?? "" : "", r.device_id ? codeOf.get(r.device_id) ?? r.device_id : "", r.unit_name, r.title, r.description, r.source, r.source_ref, methodLabels(r.verification_methods), (parents.get(r.id) ?? []).join(", "),
        r.design_overview, r.design_decisions, (allocations.get(r.id) ?? []).map((u) => unitName.get(u) ?? "").filter(Boolean).join(", "), joined(r.id, "d"), joined(r.id, "t"), ucOf(r.id)]);
    }
    const tests = await q(db, `SELECT t.*, su.name AS unit_name FROM test_cases t LEFT JOIN software_units su ON su.id = t.software_unit_id WHERE t.project_id = $1 ORDER BY t.id`, [projectId]);
    for (const t of tests) {
      const spec = normalizeSpec(t.test_spec);
      testRows.push([t.id, t.category, t.device_id ? codeOf.get(t.device_id) ?? t.device_id : "", t.unit_name, t.description, t.purpose, t.assumptions, spec.haltActions, t.test_date, t.test_place, t.tester, t.witness, t.result_summary, t.problems]);
      const numbers = stepNumbers(spec.steps);
      spec.steps.forEach((s, i) => stepRows.push([t.id, numbers[i], s.branch ? "Y" : "", s.procedure, s.expected, RESULT_OUT[s.result], s.note]));
      for (const ft of FIXED_TABLES) {
        ft.rows.forEach((label, i) => {
          const v = spec[ft.key][i];
          fixedRows.push(typeof v === "string" ? [t.id, ft.name, label, "", v] : [t.id, ft.name, label, v.condition, v.content]);
        });
      }
    }
  }
  addSheet(wb, SHEETS.req, REQ_COLS, reqRows);
  addSheet(wb, SHEETS.test, TEST_COLS, testRows);
  addSheet(wb, SHEETS.step, STEP_COLS, stepRows);
  addSheet(wb, SHEETS.fixed, FIXED_COLS, fixedRows);
  addSheet(wb, SHEETS.uc, UC_COLS, ucRows);

  const guide: (string | null)[][] = [
    ["올릴 때", "식별자가 이미 있으면 그 항목을 고치고, 없으면 새로 만듭니다. 식별자를 비우면 규칙대로 자동으로 붙습니다(기능구분 필요)."],
    ["빈 칸", "빈 칸은 '그대로 둔다'는 뜻입니다. 내용을 지우려면 화면에서 지우세요. 아무 항목도 삭제되지 않습니다."],
    ["다른 시트에서 가리키기", "새 시험·요구사항을 다른 시트에서 가리키려면 식별자를 직접 적으세요."],
    ["요구사항: 상위 요구사항", "체계 요구사항(담당 CSCI가 없는 요구사항)의 식별자를 쉼표로 여러 개 적을 수 있습니다. 적힌 것이 더해집니다."],
    ["요구사항: 출처·출처 항목", "출처에는 근거 문서(제안요청서·ROC·체계 규격 등)를, 출처 항목에는 그 문서의 조항·항목 번호를 적습니다."],
    ["요구사항: 검증 방법", `${VERIFICATION_METHODS.map((m) => m.label).join(", ")} 중에서 쉼표로 여러 개를 적습니다. 적으면 기존 값을 바꿉니다(SSRS 4장 '요구사항 만족여부 판단 방법').`],
    ["요구사항: 할당 CSC/CSU", "그 요구사항의 담당 CSCI에 등록된 CSC/CSU 이름을 쉼표로 적습니다(PDR은 CSC, CDR은 CSU까지). 적힌 할당이 더해지고 기존 할당은 지워지지 않습니다."],
    ["요구사항: 설계·시험 식별자", "쉼표로 여러 개를 적습니다. 적힌 연결이 더해지고 기존 연결은 지워지지 않습니다. 설계 식별자는 이미 있는 것(CSC/CSU의 설계 식별자 등)만 연결됩니다."],
    ["Use Case", "Use Case 시트에 식별자(비우면 자동)와 이름을 적고, 요구사항 시트의 '관련 Use Case'에 그 식별자를 쉼표로 적습니다. 식별자를 비운 Use Case는 다른 시트에서 가리킬 수 없습니다."],
    ["요구사항: 설계결정사항", "한 칸 안에서 줄을 바꿔(Alt+Enter) 한 줄에 한 항목씩 적습니다."],
    ["시험 절차", "한 시험의 행이 하나라도 있으면 그 시험의 절차 전체가 시트의 내용으로 바뀝니다. 순번 열은 읽지 않습니다(위에서 아래 순서). 가지 단계는 '가지'에 Y. 결과는 양호·불량 또는 빈 칸(시험 전)."],
    ["시험 고정표", `표는 ${FIXED_TABLES.map((t) => t.name).join(" · ")}. 구분은 양식에 정해진 이름 그대로 적습니다. 예상 결과·평가 기준은 '내용' 칸만 씁니다.`],
    ["기능구분", FUNCTION_CODES.map((f) => `${f.code}(${f.label})`).join(", ")],
    ["세부 구분", FUNCTION_CODE_LIST.map((c) => `${c}: ${SUBCATEGORIES.filter((s) => s.category === c).map((s) => s.label + (s.systemOnly ? "(체계 요구사항만)" : "")).join(" / ")}`).join("\n") + "\n비우면 기능구분의 첫 항목입니다."],
    ["담당 CSCI", devices.length ? `약어 또는 식별자를 적습니다: ${devices.map((d) => `${deviceToken(d)}(${d.name})`).join(", ")}. 비우면 체계 수준입니다.` : "등록된 CSCI가 없습니다. 비우면 체계 수준입니다."],
    ["담당 CSC/CSU", "그 CSCI에 등록된 CSC/CSU의 이름을 적습니다(선택)."],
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

export interface ExcelImportReport {
  requirements: { added: number; updated: number; unchanged: number };
  tests: { added: number; updated: number; unchanged: number };
  links: { added: number };
  useCases: { added: number; updated: number; unchanged: number };
  skipped: { sheet: string; row: number; reason: string }[];
}

const tooLong = (v: string, max: number) => v.length > max;
const list = (v: string) => [...new Set(v.split(/[,\n;]/).map((s) => s.trim()).filter(Boolean))];

/** 엑셀의 내용을 프로젝트에 반영한다. 호출한 쪽이 트랜잭션을 연다(미리보기는 되돌린다). */
export async function applyRequirementWorkbook(db: Db, projectId: string, wb: ExcelJS.Workbook): Promise<ExcelImportReport> {
  if (!wb.getWorksheet(SHEETS.req) && !wb.getWorksheet(SHEETS.test) && !wb.getWorksheet(SHEETS.uc)) throw unprocessable(`'${SHEETS.req}' 또는 '${SHEETS.test}' 시트가 없습니다. 이 화면에서 내려받은 양식을 쓰세요.`);
  const report: ExcelImportReport = { requirements: { added: 0, updated: 0, unchanged: 0 }, tests: { added: 0, updated: 0, unchanged: 0 }, links: { added: 0 }, useCases: { added: 0, updated: 0, unchanged: 0 }, skipped: [] };
  const skip = (sheet: string, row: number, reason: string) => {
    if (report.skipped.length < 200) report.skipped.push({ sheet, row, reason });
  };

  const devices = (await q(db, `SELECT id, id_code AS "idCode", name FROM devices WHERE project_id = $1`, [projectId])) as { id: string; idCode: string | null; name: string }[];
  const units = (await q(db, `SELECT su.id, su.device_id AS "deviceId", su.name FROM software_units su JOIN devices d ON d.id = su.device_id WHERE d.project_id = $1`, [projectId])) as { id: string; deviceId: string; name: string }[];
  const subByLabel = new Map(SUBCATEGORIES.map((s) => [`${s.category}:${s.label}`, s.code]));
  const findDevice = (v: string) => devices.find((d) => d.id === v) ?? devices.find((d) => deviceToken(d) === v.toUpperCase()) ?? devices.find((d) => d.name === v);

  /** 담당 칸을 해석한다. 문제가 있으면 이유(문자열). 칸이 비었으면 undefined(그대로 둔다). */
  const assignment = (row: SheetRow): { deviceId?: string | null; unitId?: string | null } | string => {
    const dv = row.get("담당 CSCI");
    const uv = row.get("담당 CSC/CSU");
    if (!dv && !uv) return {};
    let device = dv ? findDevice(dv) : undefined;
    if (dv && !device) return `담당 CSCI '${dv}'을(를) 찾을 수 없음`;
    if (!uv) return { deviceId: device!.id, unitId: null };
    const candidates = units.filter((u) => u.name === uv && (!device || u.deviceId === device.id));
    if (candidates.length === 0) return `담당 CSC/CSU '${uv}'을(를) 찾을 수 없음`;
    if (candidates.length > 1) return `담당 CSC/CSU '${uv}'이(가) 여러 CSCI에 있어 담당 CSCI를 함께 적어야 함`;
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

  // 0) Use Case (요구사항 시트가 식별자로 가리킨다). 식별자는 프로젝트 안에서만 유일하다.
  for (const row of readSheet(wb, SHEETS.uc, UC_COLS)) {
    let code = row.get("식별자");
    const category = row.get("기능구분").toUpperCase();
    const name = row.get("Use Case명");
    const dv = row.get("담당 CSCI");
    const device = dv ? findDevice(dv) : undefined;
    const bad = category && !(FUNCTION_CODE_LIST as string[]).includes(category) ? `기능구분 '${category}'을(를) 알 수 없음`
      : code && !isSafeId(code) ? "식별자에 쓸 수 없는 글자가 있음"
      : dv && !device ? `담당 CSCI '${dv}'을(를) 찾을 수 없음`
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

  // 1) 시험 (요구사항 시트가 시험 식별자를 가리키므로 먼저)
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
  }
  // 시험 시트에 없는 시험의 절차·고정표
  for (const id of specEdits.keys()) {
    if (seenTests.has(id)) continue;
    if ((await exists("test_cases", id)) !== "here") {
      skip(SHEETS.step, 0, `시험 ${id}이(가) 이 프로젝트에 없음(절차·고정표를 반영하지 않음)`);
      continue;
    }
    await applySpec(id, "", true);
  }

  // 2) 요구사항
  const REQ_TEXT: [string, string, number][] = [["제목", "title", SHORT], ["본문", "description", LONG], ["출처", "source", SHORT], ["출처 항목", "source_ref", SHORT], ["구현 개요", "design_overview", LONG], ["설계결정사항", "design_decisions", LONG]];
  const pending: { id: string; row: SheetRow }[] = [];
  for (const row of readSheet(wb, SHEETS.req, REQ_COLS)) {
    let id = row.get("식별자");
    const category = row.get("기능구분").toUpperCase();
    if (category && !(FUNCTION_CODE_LIST as string[]).includes(category)) {
      skip(SHEETS.req, row.number, `기능구분 '${category}'을(를) 알 수 없음`);
      continue;
    }
    if (id && !isSafeId(id)) {
      skip(SHEETS.req, row.number, "식별자에 쓸 수 없는 글자가 있음");
      continue;
    }
    const a = assignment(row);
    if (typeof a === "string") {
      skip(SHEETS.req, row.number, a);
      continue;
    }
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
    let subcategory: string | null | undefined;
    const subText = row.get("세부 구분");
    if (!bad && subText) {
      const code = subByLabel.get(`${effCategory}:${subText}`) ?? (SUBCATEGORIES.some((s) => s.code === subText.toUpperCase()) ? subText.toUpperCase() : undefined);
      const problem = code ? subcategoryProblem(effCategory, code, Boolean(deviceId)) : `세부 구분 '${subText}'은(는) 기능구분 ${effCategory}에 없음`;
      if (problem) bad = problem;
      else subcategory = code === defaultSubcategory(effCategory).code ? null : code;
    }
    if (bad) {
      skip(SHEETS.req, row.number, bad);
      continue;
    }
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
    pending.push({ id, row });
  }
  // 3) 상위 요구사항과 연결(모든 요구사항을 만든 뒤)
  for (const { id, row } of pending) {
    const good: string[] = [];
    for (const parent of list(row.get("상위 요구사항"))) {
      if (parent === id || (await exists("requirement_items", parent)) !== "here") skip(SHEETS.req, row.number, `상위 요구사항 '${parent}'을(를) 이 프로젝트에서 찾을 수 없음`);
      else good.push(parent);
    }
    if (good.length) await addParents(db, projectId, id, good);
    const dev = (await q(db, `SELECT device_id AS d, software_unit_id AS u FROM requirement_items WHERE id = $1`, [id]))[0];
    const link = async (column: "design_id" | "test_id", table: string, target: string, what: string) => {
      if ((await exists(table, target)) !== "here") {
        skip(SHEETS.req, row.number, `${what} '${target}'이(가) 이 프로젝트에 없어 연결하지 않음`);
        return;
      }
      if ((await q(db, `SELECT 1 AS x FROM traceability_links WHERE requirement_id = $1 AND ${column} = $2`, [id, target]))[0]) return;
      await db.query(`INSERT INTO traceability_links (requirement_id, ${column}, device_id, software_unit_id) VALUES ($1,$2,$3,$4)`, [id, target, dev?.d ?? null, dev?.u ?? null]);
      report.links.added++;
    };
    for (const code of list(row.get("관련 Use Case"))) {
      const uc = (await q(db, `SELECT id FROM use_cases WHERE project_id = $1 AND code = $2`, [projectId, code]))[0];
      if (!uc) skip(SHEETS.req, row.number, `Use Case '${code}'이(가) 이 프로젝트에 없어 연결하지 않음`);
      else if (!(await q(db, `SELECT 1 AS x FROM requirement_use_cases WHERE requirement_id = $1 AND use_case_id = $2`, [id, uc.id]))[0]) {
        await db.query(`INSERT INTO requirement_use_cases (requirement_id, use_case_id) VALUES ($1,$2)`, [id, uc.id]);
        report.links.added++;
      }
    }
    const unitIds: string[] = [];
    // 이미 할당된 것(내려받은 파일을 그대로 올린 경우)은 그대로 둔다.
    const already = new Set((await loadAllocationsOf(db, id)).map((u) => units.find((x) => x.id === u)?.name));
    for (const name of list(row.get("할당 CSC/CSU"))) {
      const u = units.find((x) => x.name === name && x.deviceId === dev?.d);
      if (already.has(name)) continue;
      if (!dev?.d) skip(SHEETS.req, row.number, `체계 요구사항(담당 CSCI 없음)은 CSC/CSU '${name}'에 할당하지 않음`);
      else if (!u) skip(SHEETS.req, row.number, `할당 CSC/CSU '${name}'을(를) 담당 CSCI에서 찾을 수 없음`);
      else unitIds.push(u.id);
    }
    if (unitIds.length) {
      const before = (await q(db, `SELECT count(*) AS n FROM traceability_links WHERE requirement_id = $1`, [id]))[0].n;
      try {
        await addAllocations(db, projectId, id, unitIds);
      } catch (e) {
        skip(SHEETS.req, row.number, e instanceof Error ? e.message : "할당하지 못함");
      }
      report.links.added += Math.max(0, Number((await q(db, `SELECT count(*) AS n FROM traceability_links WHERE requirement_id = $1`, [id]))[0].n) - Number(before));
    }
    for (const d of list(row.get("설계 식별자"))) await link("design_id", "design_items", d, "설계 식별자");
    for (const t of list(row.get("시험 식별자"))) await link("test_id", "test_cases", t, "시험 식별자");
  }
  return report;
}
