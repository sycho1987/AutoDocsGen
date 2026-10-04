import ExcelJS from "exceljs";

export function cellToString(v: ExcelJS.CellValue): string {
  return v === null || v === undefined ? "" : String(v);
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
