import ExcelJS from "exceljs";
import { unprocessable } from "../http";
import { runReader } from "./readerThread";
import type { SheetData } from "./workbookReader";

async function read(filePath: string, firstOnly: boolean): Promise<SheetData[]> {
  const result = await runReader("readWorkbook", "엑셀이 너무 크거나 복잡해 읽지 못했습니다. 쓰지 않는 행·열을 지우거나 파일을 나누어 올리세요.", filePath, firstOnly);
  if ("problem" in result) throw unprocessable(result.problem);
  return result.sheets;
}

/** 모든 시트를 글자 표로 읽는다. */
export const readSheets = (filePath: string) => read(filePath, false);

/** 첫 시트의 2행부터(1행은 머리글) 데이터 행을 읽는다. number는 엑셀의 행 번호. */
export async function readDataRows(filePath: string): Promise<{ number: number; cells: string[] }[]> {
  const [sheet] = await read(filePath, true);
  return (sheet?.rows ?? []).slice(1).map((cells, i) => ({ number: i + 2, cells }));
}

/** 첫 시트 전체를 표로 읽는다 — 1행은 컬럼명, 나머지는 행 데이터. 시트가 없으면 null. */
export async function readTable(filePath: string): Promise<{ columns: string[]; rows: string[][] } | null> {
  const [sheet] = await read(filePath, true);
  if (!sheet) return null;
  const [columns = [], ...rows] = sheet.rows;
  return { columns, rows };
}

/** 컬럼명만 들어 있는 빈 엑셀 양식(.xlsx) 바이너리를 만든다. */
export async function buildTemplateWorkbook(columns: string[]): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet("Sheet1").addRow(columns.length ? columns : ["열1", "열2"]);
  return workbook;
}
