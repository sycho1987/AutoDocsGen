import path from "path";
import { Worker } from "worker_threads";

// 한글(HWP 5.0·HWPX) 파일에서 본문 표를 읽는다. 파서는 @rhwp/core(MIT, Rust→WASM)이다.
// 외부 파일을 해석하는 일이라 서버 본체와 떼어 놓는다: 작업 스레드에서 돌리고, 시간 한도를 넘기면 스레드를 끝낸다
// (WASM은 동기 실행이라 같은 스레드에서 돌리면 큰 파일 하나가 서버 전체를 멈춘다).

export interface ExtractedTable {
  /** 표 바로 앞의 비어 있지 않은 문단(대개 절 제목이나 표 설명). 200자까지. */
  heading: string;
  /** 행 × 열 글자. 병합된 칸은 왼쪽 위 칸에만 글자가 있다. */
  rows: string[][];
}

export interface ExtractedDocument {
  format: "HWP" | "HWPX";
  pageCount: number;
  tables: ExtractedTable[];
  /** rhwp의 구조 점검 경고(종류 → 개수). 우리 HWPX는 줄 배치 정보(lineseg)를 쓰지 않아 "lineseg 배열이 비어있음"만 나온다(한글이 열 때 다시 계산). */
  warnings: Record<string, number>;
  /** 본문 전체 글(요청했을 때만, 1MB까지) */
  text?: string;
}

export class HwpReadError extends Error {}
/** 서버 전체에서 동시에 읽는 파일 수 한도를 넘었다(작업 스레드마다 WASM 메모리를 따로 쓴다). */
export class HwpBusyError extends Error {}

export const MAX_HWP_BYTES = 30 * 1024 * 1024;
/** 양의 정수 환경 변수(숫자가 아니거나 1보다 작으면 기본값 — 잘못 설정해 한도가 풀리지 않게). */
const positiveInt = (raw: string | undefined, fallback: number) => {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : fallback;
};
const TIMEOUT_MS = positiveInt(process.env.HWP_IMPORT_TIMEOUT_MS, 30_000);
/** HWPX(zip) 안의 파일을 모두 풀었을 때의 크기 상한(압축 폭탄 방지). */
export const MAX_HWPX_UNPACKED_BYTES = 200 * 1024 * 1024;
const LIMITS = { tables: 2000, cells: 20_000, cellChars: 4000, headingChars: 200 };
const MAX_CONCURRENT = positiveInt(process.env.HWP_IMPORT_CONCURRENCY, 2);
let running = 0;

/** 파일 앞부분으로 형식을 가린다: HWP 5.0은 OLE 복합 문서(D0 CF 11 E0), HWPX는 zip(PK)이다. */
export function sniffHwp(buf: Buffer): "HWP" | "HWPX" | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) return "HWP";
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) return "HWPX";
  return null;
}

// 작업 스레드 코드. 빌드(tsc)·시험(vitest) 어느 쪽에서도 같은 코드가 돌도록 문자열로 둔다(별도 .js 파일을 복사할 필요가 없다).
const WORKER_SOURCE = `
const { parentPort, workerData } = require("worker_threads");
const fs = require("fs");
const { dir, bytes, limits, withText } = workerData;
const rhwp = require(dir + "/rhwp.js");
rhwp.initSync({ module: fs.readFileSync(dir + "/rhwp_bg.wasm") });
let doc;
try {
  doc = new rhwp.HwpDocument(new Uint8Array(bytes));
} catch (e) {
  parentPort.postMessage({ error: String(e && e.message || e) });
  return;
}
const clip = (s, n) => (s.length > n ? s.slice(0, n) : s);
const paraText = (s, p) => { try { return doc.getTextRange(s, p, 0, doc.getParagraphLength(s, p)); } catch { return ""; } };
const tables = [];
let cells = 0;
outer: for (let s = 0; s < doc.getSectionCount(); s++) {
  const count = doc.getParagraphCount(s);
  let heading = "";
  for (let p = 0; p < count; p++) {
    let controls = [];
    try { controls = JSON.parse(doc.getControlTextPositions(s, p)); } catch {}
    const text = paraText(s, p).trim();
    for (let ci = 0; ci < controls.length; ci++) {
      let dim;
      try { dim = JSON.parse(doc.getTableDimensions(s, p, ci)); } catch { continue; }
      if (tables.length >= limits.tables || cells + dim.cellCount > limits.cells) break outer;
      cells += dim.cellCount;
      const rows = Array.from({ length: dim.rowCount }, () => Array(dim.colCount).fill(""));
      for (let c = 0; c < dim.cellCount; c++) {
        const info = JSON.parse(doc.getCellInfo(s, p, ci, c));
        const parts = [];
        const n = doc.getCellParagraphCount(s, p, ci, c);
        for (let cp = 0; cp < n; cp++) parts.push(doc.getTextInCell(s, p, ci, c, cp, 0, doc.getCellParagraphLength(s, p, ci, c, cp)));
        if (rows[info.row] && info.col < dim.colCount) rows[info.row][info.col] = clip(parts.join("\\n"), limits.cellChars);
      }
      tables.push({ heading: clip(text || heading, limits.headingChars), rows });
    }
    if (text) heading = text;
  }
}
let warnings = {};
try { warnings = JSON.parse(doc.getValidationWarnings()).summary || {}; } catch {}
const text = withText ? clip(doc.getTextFileText(), 1 << 20) : undefined;
parentPort.postMessage({ pageCount: doc.pageCount(), tables, warnings, text });
`;

/**
 * zip 중앙 디렉터리에 적힌 "풀린 크기"의 합. 중앙 디렉터리를 찾지 못하거나 항목이 너무 많으면 null(깨진 파일).
 * 파서는 적힌 크기보다 많이 풀지 않으므로(zip 규격) 이 합으로 압축 폭탄을 미리 거른다.
 */
export function zipUnpackedSize(buf: Buffer): number | null {
  const min = Math.max(0, buf.length - 0xffff - 22);
  for (let eocd = buf.length - 22; eocd >= min; eocd--) {
    if (buf.readUInt32LE(eocd) !== 0x06054b50) continue;
    const entries = buf.readUInt16LE(eocd + 10);
    let p = buf.readUInt32LE(eocd + 16);
    if (entries === 0xffff || p === 0xffffffff) return null; // zip64는 한글 파일에 쓰이지 않는다
    let total = 0;
    for (let i = 0; i < entries; i++) {
      if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) return null;
      total += buf.readUInt32LE(p + 24);
      p += 46 + buf.readUInt16LE(p + 28) + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    }
    return total;
  }
  return null;
}

const rhwpDir = () => path.dirname(require.resolve("@rhwp/core/rhwp.js"));

/** 한글 파일의 본문 표를 읽는다. 형식이 아니거나 읽을 수 없으면 HwpReadError. */
export async function extractHwpTables(buf: Buffer, opts: { text?: boolean } = {}): Promise<ExtractedDocument> {
  const format = sniffHwp(buf);
  if (!format) throw new HwpReadError("한글 파일(HWP 5.0 또는 HWPX)이 아닙니다.");
  if (format === "HWPX") {
    const unpacked = zipUnpackedSize(buf);
    if (unpacked === null) throw new HwpReadError("파일을 읽을 수 없습니다. 한글에서 다른 이름으로 저장한 뒤 다시 시도하세요.");
    if (unpacked > MAX_HWPX_UNPACKED_BYTES) throw new HwpReadError("압축을 푼 내용이 너무 큽니다(200MB 초과).");
  }
  if (running >= MAX_CONCURRENT) throw new HwpBusyError("다른 한글 파일을 읽는 중입니다. 잠시 뒤에 다시 시도하세요.");
  running++;
  try {
    return await readInWorker(buf, format, opts.text === true);
  } finally {
    running--;
  }
}

function readInWorker(buf: Buffer, format: "HWP" | "HWPX", withText: boolean): Promise<ExtractedDocument> {
  const worker = new Worker(`(() => {${WORKER_SOURCE}})()`, {
    eval: true,
    workerData: { dir: rhwpDir(), bytes: buf, limits: LIMITS, withText },
    resourceLimits: { maxOldGenerationSizeMb: 512 },
  });
  return new Promise<ExtractedDocument>((resolve, reject) => {
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(new HwpReadError(`파일을 ${Math.round(TIMEOUT_MS / 1000)}초 안에 읽지 못했습니다.`));
    }, TIMEOUT_MS);
    const done = () => {
      clearTimeout(timer);
      void worker.terminate();
    };
    worker.once("message", (msg: { error?: string } & Omit<ExtractedDocument, "format">) => {
      done();
      if (msg.error) reject(new HwpReadError(readableError(msg.error)));
      else resolve({ format, pageCount: msg.pageCount, tables: msg.tables, warnings: msg.warnings, text: msg.text });
    });
    worker.once("error", (err) => {
      done();
      console.warn("[hwp-import] 읽기 실패:", err.message);
      reject(new HwpReadError("파일을 읽는 중 오류가 났습니다. 한글에서 다른 이름으로 저장한 뒤 다시 시도하세요."));
    });
    worker.once("exit", (code) => {
      clearTimeout(timer);
      if (code !== 0) reject(new HwpReadError("파일을 읽는 중 오류가 났습니다."));
    });
  });
}

function readableError(raw: string): string {
  if (/password|암호/i.test(raw)) return "암호가 걸린 문서는 가져올 수 없습니다. 한글에서 암호를 풀고 저장한 뒤 다시 시도하세요.";
  if (/UNSUPPORTED|지원하지 않는/.test(raw)) return "지원하지 않는 한글 파일 형식입니다(HWP 5.0·HWPX만 가능).";
  return "파일을 읽을 수 없습니다. 한글에서 다른 이름으로 저장한 뒤 다시 시도하세요.";
}
