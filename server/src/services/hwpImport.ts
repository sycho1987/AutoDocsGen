import { FUNCTION_CODE_LIST } from "./identifiers";
import { isSafeId } from "../schemas";
import type { RhwpTable } from "./rhwp";

// 기존 한글 문서(.hwp/.hwpx)의 표에서 CSC/CSU 구성과 요구사항 식별자를 추려 낸다.
// 표를 머리글 이름으로 찾는 방식이라 서식이 다르면 못 찾을 수 있다. 결과는 미리보기로 사람이 확인한 뒤에만 반영한다.

export interface ExtractedUnit {
  level: "CSC" | "CSU";
  name: string;
  /** 문서에 적힌 설계식별자(참고용. 새로 만들 때는 이 프로젝트의 규칙대로 다시 부여한다) */
  designId: string | null;
  parentName: string | null;
}
export interface ExtractedRequirement {
  id: string;
  name: string;
  category: string;
}
export interface Extraction {
  units: ExtractedUnit[];
  requirements: ExtractedRequirement[];
  warnings: string[];
  tablesScanned: number;
}

const MAX_ITEMS = 3000;
const MAX_TABLE_ROWS = 20000;
const MAX_TABLE_COLS = 200;
const MAX_CELL = 2000;
const squash = (s: string) => s.replace(/\s+/g, "");
const clean = (s: string) => s.replace(/\s+/g, " ").trim();

function toRows(t: RhwpTable): string[][] {
  const rows: string[][] = [];
  for (const c of t.cells) {
    // 좌표는 외부 도구의 출력이라 범위를 확인한다(아주 큰 행 번호 하나가 거대한 배열을 만들지 않게).
    if (!Number.isInteger(c.row) || !Number.isInteger(c.col) || c.row < 0 || c.col < 0 || c.row >= MAX_TABLE_ROWS || c.col >= MAX_TABLE_COLS) continue;
    (rows[c.row] ??= [])[c.col] = c.text.slice(0, MAX_CELL);
  }
  // 빈 행·빈 칸(구멍)도 빈 값으로 채운다.
  return Array.from(rows, (r) => Array.from(r ?? [], (v) => v ?? ""));
}

/** "R–VCS(Validation C2 System)-SFR-001" → "R-VCS-SFR-001" (긴 이름·다른 대시·공백 정리) */
export function normalizeId(raw: string): string {
  return raw.replace(/\([^)]*\)/g, "").replace(/[–—‑]/g, "-").replace(/\s+/g, "").toUpperCase();
}
const REQ_ID = new RegExp(`^R-[A-Z0-9]{1,10}-(${FUNCTION_CODE_LIST.join("|")})-\\d{3}$`);

function isPlaceholder(s: string): boolean {
  return /예시|xxx|00x|\[[^\]]*\]|〔[^〕]*〕/i.test(s);
}

/** 표의 열이 무엇인지. 규칙(머리글 이름)으로 알거나, 사람이 확인한 맞춤(HeaderMap)으로 안다. */
export const COLUMN_ROLES = {
  units: ["level", "name", "designId"], // 구분(CSC/CSU) | 명칭 | 설계식별자
  pairs: ["csc", "csu"], // CSC 이름 | CSU 이름(한 줄에 함께)
  requirements: ["id", "title"], // 식별자 | 요구사항
} as const;
export type TableKind = keyof typeof COLUMN_ROLES;
export interface HeaderMap {
  /** 표의 머리글(빈칸을 뺀 글자). 머리글이 같은 표에 모두 쓴다 */
  header: string[];
  kind: TableKind;
  /** 역할 → 열 번호 */
  columns: Record<string, number>;
}
const headerKey = (h: string[]) => h.map(squash).join("\u0001");

/** 머리글 이름으로 아는 표 */
function knownTable(head: string[]): Pick<HeaderMap, "kind" | "columns"> | null {
  const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const units = { level: col("구분"), name: col("명칭", "이름"), designId: col("설계식별자") };
  if (Object.values(units).every((c) => c >= 0)) return { kind: "units", columns: units };
  const reqs = { id: col("식별자", "요구사항식별자"), title: col("요구사항", "요구사항명") };
  if (reqs.id >= 0 && reqs.title >= 0 && reqs.id !== reqs.title) return { kind: "requirements", columns: reqs };
  return null;
}

export interface UnknownTable {
  header: string[];
  /** 같은 머리글의 표 수와 내용 행 수 */
  tables: number;
  rows: number;
  sample: string[][];
}
/** 규칙으로 읽지 못한 표(머리글이 같은 것끼리 묶어 내용이 많은 것부터) */
export function unknownTables(tables: RhwpTable[], max = 25): UnknownTable[] {
  const found = new Map<string, UnknownTable>();
  for (const t of tables) {
    const rows = toRows(t);
    const head = (rows[0] ?? []).map(squash);
    if (rows.length < 2 || head.length > 12 || head.filter(Boolean).length < 2 || head.some((h) => h.length > 30) || knownTable(head)) continue;
    const key = headerKey(head);
    const u = found.get(key) ?? found.set(key, { header: head, tables: 0, rows: 0, sample: [] }).get(key)!;
    u.tables++;
    u.rows += rows.length - 1;
    if (u.sample.length < 3) u.sample.push(...rows.slice(1, 4 - u.sample.length).map((r) => r.map((c) => clean(c).slice(0, 80))));
  }
  return [...found.values()].sort((a, b) => b.rows - a.rows).slice(0, max);
}

export function extractFromTables(tables: RhwpTable[], maps: HeaderMap[] = []): Extraction {
  const units: ExtractedUnit[] = [];
  const requirements: ExtractedRequirement[] = [];
  const warnings: string[] = [];
  const seenReq = new Set<string>();
  const seenUnit = new Set<string>(); // 이미 넣은 구성(상위와 이름)
  const unitKey = (name: string, parentName: string | null) => `${parentName ?? ""}\u0001${name}`;
  const addUnit = (u: ExtractedUnit) => {
    if (units.length > MAX_ITEMS) return; // 하나 넘친 것으로 잘렸음을 안다
    units.push(u);
    seenUnit.add(unitKey(u.name, u.parentName));
  };
  const mapped = new Map(maps.map((m) => [headerKey(m.header), m]));
  let skippedIds = 0;
  let foreignIds = 0;

  for (const t of tables) {
    const rows = toRows(t);
    if (rows.length < 2) continue;
    const head = rows[0].map(squash);
    const known = knownTable(head);
    const table = known ?? mapped.get(headerKey(head));
    if (!table) continue;
    const at = (r: string[], role: string) => (table.columns[role] === undefined ? "" : r[table.columns[role]] ?? "");
    const unitName = (s: string) => clean(s.replace(/^[\s└ㄴ├│-]+/, "")).slice(0, 200);

    if (table.kind === "units") {
      let parent: string | null = null;
      for (const r of rows.slice(1)) {
        const level = clean(at(r, "level")).toUpperCase();
        const name = unitName(at(r, "name"));
        if ((level !== "CSC" && level !== "CSU") || !name) continue;
        if (isPlaceholder(name)) continue;
        if (level === "CSC") parent = name;
        const designId = clean(at(r, "designId")) || null;
        if (level === "CSU" && !parent) {
          if (warnings.length < 50) warnings.push(`CSU '${name}'의 상위 CSC를 찾지 못해 건너뜁니다.`);
          continue;
        }
        addUnit({ level, name, designId, parentName: level === "CSU" ? parent : null });
      }
    } else if (table.kind === "pairs") {
      let parent = ""; // 세로로 합친 CSC 칸은 첫 행에만 글자가 있다
      for (const r of rows.slice(1)) {
        const csc = unitName(at(r, "csc"));
        const csu = unitName(at(r, "csu"));
        if (csc && !isPlaceholder(csc)) {
          parent = csc;
          if (!seenUnit.has(unitKey(csc, null))) addUnit({ level: "CSC", name: csc, designId: null, parentName: null });
        }
        if (csu && parent && !isPlaceholder(csu) && !/^[-–]$/.test(csu) && !seenUnit.has(unitKey(csu, parent))) addUnit({ level: "CSU", name: csu, designId: null, parentName: parent });
      }
    } else {
      for (const r of rows.slice(1)) {
        const raw = clean(at(r, "id"));
        if (!raw) continue;
        let id = normalizeId(raw);
        let category = id.split("-")[2];
        if (!REQ_ID.test(id)) {
          // 사람이 맞춘 표는 다른 형식의 식별자도 그대로 가져온다(나중에 식별자 규칙으로 일괄 재부여할 수 있다).
          if (known || isPlaceholder(raw) || !/\d/.test(raw) || !isSafeId(raw)) {
            if (!isPlaceholder(raw)) skippedIds++;
            continue;
          }
          id = raw;
          category = FUNCTION_CODE_LIST.find((c) => raw.toUpperCase().split(/[^A-Z]+/).includes(c)) ?? "SFR";
          if (!seenReq.has(id)) foreignIds++;
        }
        if (seenReq.has(id) || requirements.length > MAX_ITEMS) continue;
        seenReq.add(id);
        requirements.push({ id, name: clean(at(r, "title")).slice(0, 1000), category });
      }
    }
  }
  if (foreignIds > 0) warnings.push(`식별자 형식이 이 도구의 규칙과 다른 요구사항 ${foreignIds}건은 문서의 식별자 그대로 가져옵니다. 요구사항 화면의 관리 탭에서 규칙대로 다시 붙일 수 있습니다.`);
  if (skippedIds > 0) warnings.push(`식별자 형식(R-약어-기능구분-세 자리)에 맞지 않아 건너뛴 요구사항 ${skippedIds}건이 있습니다.`);
  if (units.length > MAX_ITEMS || requirements.length > MAX_ITEMS) {
    warnings.push(`항목이 너무 많아 처음 ${MAX_ITEMS}건만 사용합니다.`);
    units.length = Math.min(units.length, MAX_ITEMS);
    requirements.length = Math.min(requirements.length, MAX_ITEMS);
  }
  if (units.length === 0 && requirements.length === 0) warnings.push("가져올 CSC/CSU 구성표나 요구사항 표를 찾지 못했습니다(표 머리글이 '구분·명칭·설계식별자' 또는 '식별자·요구사항'인 표만 읽습니다).");
  return { units, requirements, warnings, tablesScanned: tables.length };
}
