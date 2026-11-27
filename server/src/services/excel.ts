import ExcelJS from "exceljs";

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

const cellsOf = (row: ExcelJS.Row): string[] => (row.values as ExcelJS.CellValue[]).slice(1).map(cellToString);

async function firstSheet(filePath: string): Promise<ExcelJS.Worksheet | undefined> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
  return workbook.worksheets[0];
}

/** 첫 시트의 2행부터(1행은 머리글) 데이터 행을 읽는다. number는 엑셀의 행 번호. */
export async function readDataRows(filePath: string): Promise<{ number: number; cells: string[] }[]> {
  const sheet = await firstSheet(filePath);
  const rows = sheet ? sheet.getRows(2, sheet.rowCount - 1) ?? [] : [];
  return rows.map((row) => ({ number: row.number, cells: cellsOf(row) }));
}

/** 첫 시트 전체를 표로 읽는다 — 1행은 컬럼명, 나머지는 행 데이터. 시트가 없으면 null. */
export async function readTable(filePath: string): Promise<{ columns: string[]; rows: string[][] } | null> {
  const sheet = await firstSheet(filePath);
  if (!sheet) return null;
  const [headerRow, ...bodyRows] = sheet.getRows(1, sheet.rowCount) ?? [];
  return { columns: headerRow ? cellsOf(headerRow) : [], rows: bodyRows.map(cellsOf) };
}

/** 컬럼명만 들어 있는 빈 엑셀 양식(.xlsx) 바이너리를 만든다. */
export async function buildTemplateWorkbook(columns: string[]): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet("Sheet1").addRow(columns.length ? columns : ["열1", "열2"]);
  return workbook;
}
