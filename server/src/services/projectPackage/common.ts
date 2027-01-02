import { BOOL_COLS, DATE_COLS, RefType, Row, TEXT_KEY_TYPES } from "./spec";

/** 참조 종류 → 그 행이 있는 테이블(출처 id를 기억하는 단위) */
export const REF_TABLE: Record<RefType, string> = {
  project: "projects", device: "devices", unit: "software_units", library: "external_libraries", file: "artifact_files", document: "project_documents",
  section: "document_sections", block: "content_blocks", revision: "content_block_revisions", version: "document_versions",
  requirement: "requirement_items", design: "design_items", test: "test_cases", usecase: "use_cases",
  user: "users", org: "organizations",
};

/** 서버가 달라도 같은 값을 쓰는 사람이 정한 문자열 식별자, 또는 계정·기관(이메일·이름으로 맞춘다) */
export const isPortableRef = (t: RefType) => TEXT_KEY_TYPES.includes(t) || t === "user" || t === "org";

const pad = (n: number) => String(n).padStart(2, "0");

/** DB가 돌려준 값을 파일에 담거나 비교할 수 있는 모양으로 맞춘다(PostgreSQL은 Date·boolean, SQLite는 문자열·0/1을 돌려준다). */
export function normOut(col: string, v: unknown): unknown {
  if (v === undefined || v === null) return null;
  if (BOOL_COLS.has(col)) return v === true || v === 1 || v === "1" || v === "t" || v === "true";
  if (v instanceof Date) return DATE_COLS.has(col) ? `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}` : v.toISOString();
  if (DATE_COLS.has(col) && typeof v === "string") return v.slice(0, 10);
  return v;
}

/** 키를 정렬한 JSON 문자열(PostgreSQL jsonb는 객체 키 순서를 바꿔 저장하므로 순서와 무관하게 비교한다) */
function canonicalJson(v: unknown): string {
  return JSON.stringify(v, (_k, x) =>
    x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, (x as Record<string, unknown>)[k]])) : x,
  );
}

/** 두 값이 같은지(JSON은 모양까지 비교, 객체 키 순서는 무시) */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null || b == null) return a == null && b == null;
  if (typeof a === "object" || typeof b === "object") return canonicalJson(a) === canonicalJson(b);
  return String(a) === String(b);
}

/** 시각 비교용(해석할 수 없으면 NaN) */
export function timeOf(v: unknown): number {
  if (v == null) return NaN;
  if (v instanceof Date) return v.getTime();
  const str = String(v);
  const iso = /[zZ]|[+-]\d{2}:?\d{2}$/.test(str) ? str : `${str.replace(" ", "T")}Z`;
  return Date.parse(iso);
}

/** payload 안에 든 업로드 이미지 파일 이름들(/assets/<이름>, /uploads/<이름>) */
export function assetNamesIn(payload: unknown): string[] {
  const out = new Set<string>();
  const re = /"\/(?:assets|uploads)\/([^"/?#\\]+)"/g;
  // 글자로 된 payload(JSON 문자열)는 풀어서 본다. 그대로 두면 따옴표가 \\"로 바뀌어 이름을 찾지 못한다.
  let value = payload;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      // 올바르지 않은 내용은 prepareImportedPayload가 거절한다
    }
  }
  const text = JSON.stringify(value ?? null);
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) out.add(m[1]);
  return [...out];
}

export type { Row };
