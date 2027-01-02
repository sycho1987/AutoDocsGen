import type ExcelJS from "exceljs";

/**
 * 셀 값을 글자로 바꾼다. 수식은 계산 결과, 하이퍼링크·서식 있는 글자는 글자만, 날짜는 YYYY-MM-DD, 오류 값은 그 표시(#N/A 등).
 * (String(v)만 하면 객체 셀이 "[object Object]", 날짜가 긴 영문 날짜가 된다.)
 */
export function cellToString(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10); // ExcelJS 날짜는 UTC 자정 기준
  if (typeof v !== "object") return String(v);
  const o = v as unknown as Record<string, unknown>;
  if (Array.isArray(o.richText)) return (o.richText as { text?: string }[]).map((r) => r.text ?? "").join("");
  if ("formula" in o || "sharedFormula" in o) return cellToString((o.result ?? null) as ExcelJS.CellValue);
  if ("hyperlink" in o) return cellToString((o.text ?? o.hyperlink ?? null) as ExcelJS.CellValue);
  if ("error" in o) return String(o.error ?? "");
  return "";
}
