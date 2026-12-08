import { execFile } from "child_process";
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { promisify } from "util";
import { createSlots } from "./concurrency";

// 올린 파일을 서버 밖의 프로세스(rhwp, PDF 읽기)로 읽을 때 함께 쓰는 것.

/** 올린 내용을 임시 폴더에 무작위 이름으로 저장해 콜백에 경로를 주고, 끝나면 항상 지운다. */
export async function withTempFile<T>(buf: Buffer, ext: string, fn: (file: string) => Promise<T>): Promise<T> {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "adg-read-"));
  const file = path.join(dir, `${crypto.randomBytes(8).toString("hex")}.${ext}`);
  try {
    await fs.promises.writeFile(file, buf, { mode: 0o600 });
    return await fn(file);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}

/** 허용 목록: 실행에 필요한 환경 변수만 넘긴다(비밀키·DB 주소는 넘기지 않는다. 이름으로 걸러 내면 새 비밀 값을 빠뜨린다). */
function toolEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const k of ["PATH", "HOME", "LANG", "LC_ALL", "TMPDIR", "TMP", "TEMP", "SystemRoot", "USERPROFILE", "windir"]) if (process.env[k] !== undefined) env[k] = process.env[k];
  return env;
}

const execFileAsync = promisify(execFile);
const slots = createSlots(2); // 서버 전체에서 한꺼번에 도는 수

/** 셸 없이 인자 배열로 실행하고 표준 출력을 돌려준다. 시간을 넘기면 강제로 끝낸다(오류의 killed가 참). */
export const runTool = (bin: string, args: string[], limits: { timeout: number; maxBuffer: number }): Promise<string> =>
  slots(async () => (await execFileAsync(bin, args, { ...limits, killSignal: "SIGKILL", windowsHide: true, cwd: os.tmpdir(), env: toolEnv() })).stdout);
