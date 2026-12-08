import path from "path";
import { HttpError, unprocessable } from "../http";
import { readText, RHWP_MISSING, rhwpAvailable, sniffHwp } from "./rhwp";
import { runReader } from "./readerThread";
import type { SourceLine } from "./sourceLines";
import { runTool, withTempFile } from "./toolProcess";

// 요구사항을 뽑을 원문(제안요청서·체계 규격 등)을 문장 목록으로 읽는다: 한글(.hwp/.hwpx), PDF, 붙여넣은 글. AI를 쓰지 않는다.
// 파일은 임시 폴더에 두었다가 바로 지우고, 읽은 글도 서버에 저장하지 않는다(화면이 들고 있다).
const MAX_LINES = 3000;
const PDF_TIMEOUT_MS = 60_000;

export interface SourceText {
  format: "hwp" | "hwpx" | "pdf" | "text";
  pages: number | null;
  lines: SourceLine[];
  /** 너무 길어 뒤를 잘랐는지 */
  truncated: boolean;
}

/** PDF는 별도 프로세스로 읽는다. 올린 파일이 이상해도 서버가 멈추지 않게 시간·메모리·출력을 제한한다. */
async function readPdf(buf: Buffer): Promise<{ pageCount: number; pages: string[] }> {
  const script = path.resolve(__dirname, "..", "..", "scripts", "pdf_text.mjs");
  try {
    const stdout = await withTempFile(buf, "pdf", (file) =>
      runTool(process.execPath, ["--max-old-space-size=512", script, file], { timeout: PDF_TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024 })
    );
    return JSON.parse(stdout);
  } catch (err) {
    if ((err as { killed?: boolean }).killed) throw unprocessable("PDF를 읽는 데 시간이 너무 오래 걸려 중단했습니다.");
    throw unprocessable("PDF를 읽을 수 없습니다(암호가 걸렸거나 손상되었을 수 있습니다).");
  }
}

const toLines = (pages: string[], glue: "" | " ") => runReader("toLines", "원문을 나누는 데 시간이 너무 오래 걸려 중단했습니다.", pages, glue);

const finish = (format: SourceText["format"], pages: number | null, lines: SourceLine[]): SourceText => {
  if (!lines.length) throw unprocessable(format === "pdf" ? "PDF에서 글자를 찾지 못했습니다. 스캔한 문서는 글자가 없어 읽을 수 없습니다." : "읽을 글이 없습니다.");
  return { format, pages, lines: lines.slice(0, MAX_LINES), truncated: lines.length > MAX_LINES };
};

export const readPasted = async (text: string): Promise<SourceText> => finish("text", null, await toLines([text], " "));

export async function readSourceFile(buf: Buffer): Promise<SourceText> {
  if (buf.subarray(0, 5).toString("latin1") === "%PDF-") {
    const { pageCount, pages } = await readPdf(buf);
    return finish("pdf", pageCount, await toLines(pages, " "));
  }
  const format = sniffHwp(buf);
  if (!format) throw unprocessable("한글 문서(.hwp, .hwpx)나 PDF가 아닙니다.");
  if (!rhwpAvailable()) throw new HttpError(503, RHWP_MISSING);
  const pages = await withTempFile(buf, format, readText);
  return finish(format, pages.length, await toLines(pages, ""));
}
