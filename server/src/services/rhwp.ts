import { execFile } from "child_process";
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { promisify } from "util";
import { HttpError } from "../http";

// rhwp(HWP/HWPX 읽기·렌더링 도구, MIT) 명령줄 실행기. 서버 코드에는 들어 있지 않고, 따로 내려받아 둔 실행 파일을 쓴다(`scripts/install_rhwp.sh`, `docs/design/rhwp.md`).
// 업로드한 파일은 임시 폴더에 무작위 이름으로 저장하고, 명령은 셸 없이 인자 배열로만 실행하며, 시간·출력 크기를 제한한다. rhwp가 돌려준 내용은 신뢰하지 않는 데이터로 다룬다.
const execFileAsync = promisify(execFile);
const TIMEOUT_MS = 90_000;
const MAX_OUTPUT = 64 * 1024 * 1024;
const MAX_TABLES = 5000;

let cached: string | null | undefined;

/** 실행 파일 위치: 환경 변수 RHWP_BIN → server/tools/rhwp-버전/rhwp/rhwp → PATH. 없으면 null. */
export function findRhwp(): string | null {
  if (cached !== undefined) return cached;
  const exe = process.platform === "win32" ? "rhwp.exe" : "rhwp";
  const candidates: string[] = [];
  if (process.env.RHWP_BIN) candidates.push(process.env.RHWP_BIN);
  const toolsDir = path.resolve(__dirname, "..", "..", "tools");
  try {
    for (const d of fs.readdirSync(toolsDir).filter((n) => /^rhwp-/.test(n)).sort().reverse()) candidates.push(path.join(toolsDir, d, "rhwp", exe));
  } catch {
    // tools 폴더 없음
  }
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) if (dir) candidates.push(path.join(dir, exe));
  cached = candidates.find((c) => {
    try {
      return fs.statSync(c).isFile();
    } catch {
      return false;
    }
  }) ?? null;
  return cached;
}

export const rhwpAvailable = () => findRhwp() !== null;
export const RHWP_MISSING = "rhwp 도구가 설치되어 있지 않아 한글 문서를 읽을 수 없습니다. `server/scripts/install_rhwp.sh`로 설치하세요(docs/design/rhwp.md).";

/** HWP 5.0(복합 문서 서명) 또는 HWPX(zip)인지 파일 앞부분으로 확인한다. */
export function sniffHwp(buf: Buffer): "hwp" | "hwpx" | null {
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) return "hwp";
  if (buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) return "hwpx";
  return null;
}

/** 임시 파일로 저장해 콜백에 경로를 주고, 끝나면 항상 지운다. */
export async function withTempHwp<T>(buf: Buffer, ext: "hwp" | "hwpx", fn: (file: string) => Promise<T>): Promise<T> {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "adg-rhwp-"));
  const file = path.join(dir, `${crypto.randomBytes(8).toString("hex")}.${ext}`);
  try {
    await fs.promises.writeFile(file, buf, { mode: 0o600 });
    return await fn(file);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}

/**
 * rhwp를 실행하는 조건: 셸 없이 인자 배열, 시간·출력 한도, 작업 폴더는 임시 폴더, 환경 변수는 실행에 필요한 것만 넘긴다(서버의 비밀키·DB 주소 등은 넘기지 않는다).
 * 업로드한 파일을 읽는 외부 실행 파일이므로 서버가 가진 값을 넘겨주지 않는다. 운영체제 수준의 격리(전용 계정·샌드박스)는 운영 환경에서 따로 한다.
 */
function execOptions() {
  // 허용 목록: 실행에 필요한 것만 넘긴다(이름으로 걸러 내는 방식은 새 비밀 값이 생기면 빠뜨린다).
  const env: NodeJS.ProcessEnv = {};
  for (const k of ["PATH", "HOME", "LANG", "LC_ALL", "TMPDIR", "TMP", "TEMP", "SystemRoot", "USERPROFILE", "windir"]) if (process.env[k] !== undefined) env[k] = process.env[k];
  return { timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT, windowsHide: true, cwd: os.tmpdir(), env };
}

async function run(args: string[]): Promise<string> {
  const bin = findRhwp();
  if (!bin) throw new HttpError(503, RHWP_MISSING);
  try {
    const { stdout } = await execFileAsync(bin, args, execOptions());
    return stdout;
  } catch (err) {
    const e = err as { killed?: boolean; code?: number | string };
    if (e.killed) throw new HttpError(422, "한글 문서를 읽는 데 시간이 너무 오래 걸려 중단했습니다.");
    throw new HttpError(422, "한글 문서를 읽을 수 없습니다(손상되었거나 지원하지 않는 형식일 수 있습니다).");
  }
}

export interface RhwpCell {
  row: number;
  col: number;
  rowSpan: number;
  colSpan: number;
  text: string;
}
export interface RhwpTable {
  cells: RhwpCell[];
}

/** 문서의 모든 표를 격자(셀 목록)로 읽는다. */
export async function readTables(file: string): Promise<RhwpTable[]> {
  let out: { tables?: { cells?: Partial<RhwpCell>[] }[]; data?: { tables?: { cells?: Partial<RhwpCell>[] }[] } };
  try {
    out = JSON.parse(await run(["export-tables", file, "--json"]));
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(422, "한글 문서의 표를 읽을 수 없습니다(도구의 출력이 올바르지 않습니다).");
  }
  const all = out?.tables ?? out?.data?.tables;
  // 도구의 출력은 믿지 않는다: 표 개수를 제한한다(칸 좌표는 hwpImport.ts에서 확인).
  const tables = (Array.isArray(all) ? all : []).slice(0, MAX_TABLES);
  return tables.map((t) => ({
    cells: (Array.isArray(t?.cells) ? t.cells : []).map((c) => ({ row: Number(c.row ?? 0), col: Number(c.col ?? 0), rowSpan: Number(c.rowSpan ?? 1), colSpan: Number(c.colSpan ?? 1), text: String(c.text ?? "") })),
  }));
}

/** 문서의 본문을 쪽마다 글자로 읽는다(표 안의 글자 포함). */
export async function readText(file: string): Promise<string[]> {
  let out: { pages?: { text?: unknown }[] };
  try {
    out = JSON.parse(await run(["export-text", file, "--json"]));
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(422, "한글 문서의 본문을 읽을 수 없습니다(도구의 출력이 올바르지 않습니다).");
  }
  return (Array.isArray(out?.pages) ? out.pages : []).slice(0, 2000).map((p) => String(p?.text ?? ""));
}

export interface RhwpDocInfo {
  pages: number | null;
  paragraphs: number | null;
}
export async function readInfo(file: string): Promise<RhwpDocInfo> {
  const text = await run(["info", file]);
  const pick = (re: RegExp) => {
    const m = re.exec(text);
    return m ? Number(m[1]) : null;
  };
  return { pages: pick(/^페이지 수:\s*(\d+)/m), paragraphs: pick(/^총 문단 수:\s*(\d+)/m) };
}

export interface RhwpExpect {
  format?: "hwp5" | "hwpx";
  minPages?: number;
  contains?: string[];
  notContains?: string[];
}
/** `rhwp verify`로 기대 조건을 대조한다. 통과하면 빈 목록, 아니면 어긋난 항목 설명. */
export async function verify(file: string, expect: RhwpExpect): Promise<string[]> {
  const args = ["verify", file, "--json"];
  if (expect.format) args.push("--expect-format", expect.format);
  if (expect.minPages !== undefined) args.push("--expect-min-pages", String(expect.minPages));
  for (const s of expect.contains ?? []) args.push("--expect-contains", s);
  for (const s of expect.notContains ?? []) args.push("--expect-not-contains", s);
  const bin = findRhwp();
  if (!bin) throw new HttpError(503, RHWP_MISSING);
  // 조건이 어긋나면 종료 코드 3과 함께 같은 JSON을 내보낸다.
  const res = await execFileAsync(bin, args, execOptions()).then(
    (r) => r.stdout,
    (e: { stdout?: string }) => e.stdout ?? ""
  );
  const parsed = JSON.parse(res || "{}") as { expectations?: { kind: string; pass: boolean; expected: unknown; actual: unknown; subject?: string }[] };
  return (parsed.expectations ?? []).filter((x) => !x.pass).map((x) => `${x.kind}${x.subject ? `(${x.subject})` : ""}: 기대 ${String(x.expected)}, 실제 ${String(x.actual)}`);
}
