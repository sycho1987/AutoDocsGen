import { FUNCTION_CODE_LIST } from "./identifiers";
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
const squash = (s: string) => s.replace(/\s+/g, "");
const clean = (s: string) => s.replace(/\s+/g, " ").trim();

function toRows(t: RhwpTable): string[][] {
  const rows: string[][] = [];
  for (const c of t.cells) {
    // 좌표는 외부 도구의 출력이라 범위를 확인한다(아주 큰 행 번호 하나가 거대한 배열을 만들지 않게).
    if (!Number.isInteger(c.row) || !Number.isInteger(c.col) || c.row < 0 || c.col < 0 || c.row >= MAX_TABLE_ROWS || c.col >= MAX_TABLE_COLS) continue;
    (rows[c.row] ??= [])[c.col] = c.text;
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

export function extractFromTables(tables: RhwpTable[]): Extraction {
  const units: ExtractedUnit[] = [];
  const requirements: ExtractedRequirement[] = [];
  const warnings: string[] = [];
  const seenReq = new Set<string>();
  let skippedIds = 0;

  for (const t of tables) {
    const rows = toRows(t);
    if (rows.length < 2) continue;
    const head = rows[0].map(squash);
    const col = (pred: (h: string) => boolean) => head.findIndex(pred);

    // CSC/CSU 구성표: 구분 | 명칭 | 설계식별자
    const cLevel = col((h) => h === "구분");
    const cName = col((h) => h === "명칭" || h === "이름");
    const cDesign = col((h) => h === "설계식별자");
    if (cLevel >= 0 && cName >= 0 && cDesign >= 0) {
      let parent: string | null = null;
      for (const r of rows.slice(1)) {
        const level = clean(r[cLevel] ?? "").toUpperCase();
        const name = clean((r[cName] ?? "").replace(/^[\s└ㄴ├│-]+/, "")).slice(0, 200);
        if ((level !== "CSC" && level !== "CSU") || !name) continue;
        if (isPlaceholder(name)) continue;
        if (level === "CSC") parent = name;
        const designId = clean(r[cDesign] ?? "") || null;
        if (level === "CSU" && !parent) {
          warnings.push(`CSU '${name}'의 상위 CSC를 찾지 못해 건너뜁니다.`);
          continue;
        }
        units.push({ level, name, designId, parentName: level === "CSU" ? parent : null });
      }
      continue;
    }

    // 요구사항 표: 식별자 | 요구사항 | …
    const cId = col((h) => h === "식별자" || h === "요구사항식별자");
    const cReq = col((h) => h === "요구사항" || h === "요구사항명");
    if (cId >= 0 && cReq >= 0 && cId !== cReq) {
      for (const r of rows.slice(1)) {
        const raw = clean(r[cId] ?? "");
        if (!raw) continue;
        const id = normalizeId(raw);
        if (!REQ_ID.test(id)) {
          if (!isPlaceholder(raw)) skippedIds++;
          continue;
        }
        if (seenReq.has(id)) continue;
        seenReq.add(id);
        const category = id.split("-")[2];
        requirements.push({ id, name: clean(r[cReq] ?? "").slice(0, 1000), category });
      }
    }
  }
  if (skippedIds > 0) warnings.push(`식별자 형식(R-약어-기능구분-세 자리)에 맞지 않아 건너뛴 요구사항 ${skippedIds}건이 있습니다.`);
  if (units.length > MAX_ITEMS || requirements.length > MAX_ITEMS) {
    warnings.push(`항목이 너무 많아 처음 ${MAX_ITEMS}건만 사용합니다.`);
    units.length = Math.min(units.length, MAX_ITEMS);
    requirements.length = Math.min(requirements.length, MAX_ITEMS);
  }
  if (units.length === 0 && requirements.length === 0) warnings.push("가져올 CSC/CSU 구성표나 요구사항 표를 찾지 못했습니다(표 머리글이 '구분·명칭·설계식별자' 또는 '식별자·요구사항'인 표만 읽습니다).");
  return { units, requirements, warnings, tablesScanned: tables.length };
}
