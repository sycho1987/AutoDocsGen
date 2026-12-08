import { execFile } from "child_process";
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { promisify } from "util";
import { HttpError, unprocessable } from "../http";
import { readText, RHWP_MISSING, rhwpAvailable, sniffHwp, withTempHwp } from "./rhwp";

// 요구사항을 뽑을 원문(제안요청서·체계 규격 등)을 문장 목록으로 읽는다: 한글(.hwp/.hwpx), PDF, 붙여넣은 글. AI를 쓰지 않는다.
// 파일은 임시 폴더에 두었다가 바로 지우고, 읽은 글도 서버에 저장하지 않는다(화면이 들고 있다).
const execFileAsync = promisify(execFile);
const MAX_LINES = 3000;
const PDF_TIMEOUT_MS = 60_000;

export interface SourceLine {
  text: string;
  /** 이 문장이 속한 조항 번호(원문의 번호 그대로, 모르면 빈 글자) */
  clause: string;
}
export interface SourceText {
  format: "hwp" | "hwpx" | "pdf" | "text";
  pages: number | null;
  lines: SourceLine[];
  /** 너무 길어 뒤를 잘랐는지 */
  truncated: boolean;
}

// 번호는 두 자리까지만 본다(2007.12.28 같은 날짜를 조항으로 읽지 않게).
const HEADING = /^(제\s*\d+\s*[장절조]|\d{1,2}(?:\.\d{1,2})+\.?(?=\s|$)|\d{1,2}\.?(?=\s))/;
const DOTTED = /^\d{1,2}(?:\.\d{1,2})+\.?(?=\s|$)/;
const ITEM = /^(\(?\d+\)|\d+\.|\(?[가-하][.)]|[①-⑳])(?=\s|[가-힣A-Za-z])/;
const BULLET = /^[○●◦•▪■□◆◇▶※*-]\s*/;
/** 문장 앞의 항목 번호·글머리표를 뺀다(번호는 조항에 남는다) */
export const withoutMarker = (s: string) => s.replace(ITEM, "").replace(BULLET, "").replace(DOTTED, "").trim();
const isSentenceEnd = (s: string) => /[.。!?:;]$/.test(s.trim()) || /(함|것|음|됨|임)$/.test(s.trim());
/** 번호가 붙은 제목인지(짧고 문장으로 끝나지 않는다) */
const isHeading = (s: string) => HEADING.test(s) && s.length <= 50 && !isSentenceEnd(s.replace(/^[\d.]+/, ""));

/** 쪽마다 되풀이되는 머리말·꼬리말과 목차 줄, 쪽번호를 뺀다. */
function bodyLines(pages: string[]): string[][] {
  const key = (l: string) => l.replace(/\d+/g, "0").replace(/\s+/g, "");
  const seen = new Map<string, number>();
  for (const p of pages) for (const k of new Set(p.split("\n").map(key))) if (k) seen.set(k, (seen.get(k) ?? 0) + 1);
  const repeated = (l: string) => pages.length >= 4 && (seen.get(key(l)) ?? 0) >= Math.max(4, pages.length * 0.5);
  const toc = (l: string) => /(\t|\.{4,}|…{2,}|·{4,})\s*[\dx]+\s*$/.test(l);
  return pages.map((p) => p.split(/\r?\n/).filter((l) => !repeated(l) && !toc(l) && !/^\s*-?\s*\d+\s*-?\s*$/.test(l)));
}

/** 줄바꿈으로 끊긴 문단을 잇고, 문장마다 나눈다. glue는 끊긴 줄을 이을 때 넣을 글자(한글은 줄 끝의 빈칸이 남아 있어 넣지 않는다). */
export function toLines(pages: string[], glue: "" | " "): SourceLine[] {
  const paragraphs: string[] = [];
  let open = false; // 앞 줄이 문단 가운데서 끊겼는지
  for (const page of bodyLines(pages))
    for (const raw of page) {
      const t = raw.trim();
      if (!t) continue; // 쪽이 바뀌며 생긴 빈 줄 때문에 문단을 끊지는 않는다
      const starts = HEADING.test(t) && isHeading(t) || DOTTED.test(t) || ITEM.test(t) || BULLET.test(t);
      if (open && !starts) paragraphs[paragraphs.length - 1] += glue + raw.trimStart();
      else paragraphs.push(raw.trimStart());
      // 한 줄을 거의 채우고 문장이 끝나지 않았으면 다음 줄로 이어진다고 본다(표의 짧은 칸·제목은 잇지 않는다).
      open = t.length >= 25 && !isSentenceEnd(t) && !isHeading(t);
    }
  const out: SourceLine[] = [];
  let major = "";
  for (const raw of paragraphs) {
    const p = raw.replace(/[\s\u0000-\u001f]+/g, " ").trim(); // PDF의 공백이 제어 문자로 읽히는 글꼴이 있다
    let item = "";
    const dotted = DOTTED.exec(p) ?? (isHeading(p) ? HEADING.exec(p) : null);
    if (dotted) major = dotted[0].replace(/\s+/g, "").replace(/\.$/, "");
    else item = ITEM.exec(p)?.[0] ?? "";
    const clause = [major, item].filter(Boolean).join(" ");
    for (const s of p.split(/(?<=[다함음것]\.)\s+/)) if (/[\p{L}]/u.test(s)) out.push({ text: s.slice(0, 1500), clause });
  }
  return out;
}

async function readPdf(buf: Buffer): Promise<{ pageCount: number; pages: string[] }> {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "adg-pdf-"));
  const file = path.join(dir, `${crypto.randomBytes(8).toString("hex")}.pdf`);
  try {
    await fs.promises.writeFile(file, buf, { mode: 0o600 });
    const script = path.resolve(__dirname, "..", "..", "scripts", "pdf_text.mjs");
    // 환경 변수는 넘기지 않는다(비밀키·DB 주소). 올린 파일이 이상해도 서버가 멈추지 않게 시간·메모리·출력을 제한한다.
    const env: NodeJS.ProcessEnv = {};
    for (const k of ["PATH", "TMPDIR", "TEMP", "SystemRoot"]) if (process.env[k] !== undefined) env[k] = process.env[k];
    const { stdout } = await execFileAsync(process.execPath, ["--max-old-space-size=512", script, file], { timeout: PDF_TIMEOUT_MS, killSignal: "SIGKILL", maxBuffer: 32 * 1024 * 1024, windowsHide: true, env });
    return JSON.parse(stdout);
  } catch (err) {
    if ((err as { killed?: boolean }).killed) throw unprocessable("PDF를 읽는 데 시간이 너무 오래 걸려 중단했습니다.");
    throw unprocessable("PDF를 읽을 수 없습니다(암호가 걸렸거나 손상되었을 수 있습니다).");
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}

const finish = (format: SourceText["format"], pages: number | null, lines: SourceLine[]): SourceText => {
  if (!lines.length) throw unprocessable(format === "pdf" ? "PDF에서 글자를 찾지 못했습니다. 스캔한 문서는 글자가 없어 읽을 수 없습니다." : "읽을 글이 없습니다.");
  return { format, pages, lines: lines.slice(0, MAX_LINES), truncated: lines.length > MAX_LINES };
};

export const readPasted = (text: string): SourceText => finish("text", null, toLines([text], " "));

export async function readSourceFile(buf: Buffer): Promise<SourceText> {
  if (buf.subarray(0, 5).toString("latin1") === "%PDF-") {
    const { pageCount, pages } = await readPdf(buf);
    return finish("pdf", pageCount, toLines(pages, " "));
  }
  const format = sniffHwp(buf);
  if (!format) throw unprocessable("한글 문서(.hwp, .hwpx)나 PDF가 아닙니다.");
  if (!rhwpAvailable()) throw new HttpError(503, RHWP_MISSING);
  const pages = await withTempHwp(buf, format, readText);
  return finish(format, pages.length, toLines(pages, ""));
}
