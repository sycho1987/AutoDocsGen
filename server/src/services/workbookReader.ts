import ExcelJS from "exceljs";
import { cellToString } from "./excelCells";

// 올린 엑셀을 글자 표로 읽는다. 읽기 스레드(readerTasks.ts)에서 돈다.
// 작은 파일이라도 칸을 드물게(끝 열·끝 행에만) 채우면 서버 메모리를 다 쓸 수 있어 시간·메모리 한도가 있는 스레드에서만 읽는다.

export interface SheetData {
  name: string;
  /** 1행부터 마지막으로 값이 있는 행까지(사이의 빈 행은 빈 배열). rows[i]는 엑셀의 i+1행 */
  rows: string[][];
}
export type WorkbookResult = { sheets: SheetData[] } | { problem: string };

const MAX_ROWS = 50_000;
const MAX_COLUMNS = 500;
const MAX_CELLS = 2_000_000;

/** firstOnly면 첫 시트만 */
export async function readWorkbook(filePath: string, firstOnly: boolean): Promise<WorkbookResult> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.readFile(filePath);
  } catch {
    return { problem: "엑셀(.xlsx) 파일을 읽을 수 없습니다(손상되었거나 지원하지 않는 형식)." };
  }
  const sheets: SheetData[] = [];
  let cells = 0;
  for (const ws of firstOnly ? workbook.worksheets.slice(0, 1) : workbook.worksheets) {
    const rows: string[][] = [];
    let problem = "";
    ws.eachRow({ includeEmpty: false }, (row, number) => {
      if (problem) return;
      cells += row.cellCount;
      if (number > MAX_ROWS) problem = `'${ws.name}' 시트의 행이 너무 많습니다(최대 ${MAX_ROWS}행).`;
      else if (row.cellCount > MAX_COLUMNS) problem = `'${ws.name}' 시트의 열이 너무 많습니다(최대 ${MAX_COLUMNS}열).`;
      else if (cells > MAX_CELLS) problem = `엑셀의 칸이 너무 많습니다(최대 ${MAX_CELLS}칸).`;
      if (problem) return;
      while (rows.length < number - 1) rows.push([]);
      // values는 1번부터이고 빈 칸은 비어 있는(sparse) 배열이라 Array.from으로 채운다
      rows.push(Array.from((row.values as ExcelJS.CellValue[]).slice(1), cellToString));
    });
    if (problem) return { problem };
    sheets.push({ name: ws.name, rows });
  }
  return { sheets };
}
