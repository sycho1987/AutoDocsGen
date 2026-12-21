import path from "path";
import { Worker } from "worker_threads";
import { unprocessable } from "../http";
import { createSlots } from "./concurrency";
import type { ReaderTasks } from "./readerTasks";
import { log } from "../logger";

// 올린 글·코드를 훑는 일은 서버의 이벤트 루프가 아니라 따로 띄운 스레드에서 한다.
// 조작한 입력으로 정규식이나 반복이 끝없이 돌면 서버 전체가 멈추므로, 시간과 메모리를 넘기면 그 스레드만 끝낸다.
const TIMEOUT_MS = 20_000;
const MEMORY_MB = 768;
const slots = createSlots(2);

const BOOT = `
const { parentPort, workerData } = require("worker_threads");
if (workerData.ts) require("ts-node").register({ transpileOnly: true, project: workerData.ts });
const { READER_TASKS } = require(workerData.module);
parentPort.postMessage(READER_TASKS[workerData.task](...workerData.args));
`;

/** 시간·메모리를 넘기거나 실패하면 message로 422 */
export function runReader<K extends keyof ReaderTasks>(task: K, message: string, ...args: Parameters<ReaderTasks[K]>): Promise<ReturnType<ReaderTasks[K]>> {
  return slots(
    () =>
      new Promise((resolve, reject) => {
        // 빌드하지 않고 돌릴 때(시험, 개발 서버)는 스레드도 ts-node로 읽는다.
        const ts = __filename.endsWith(".ts") ? path.resolve(__dirname, "..", "..", "tsconfig.json") : null;
        const worker = new Worker(BOOT, { eval: true, env: {}, execArgv: [], workerData: { ts, module: path.join(__dirname, "readerTasks"), task, args }, resourceLimits: { maxOldGenerationSizeMb: MEMORY_MB } });
        const fail = (why: unknown) => {
          log.warn(`[reader] ${task} 실패`, { errName: why instanceof Error ? why.name : String(why) }); // 메시지에 올린 글이 섞일 수 있어 이름만
          reject(unprocessable(message));
        };
        const timer = setTimeout(() => {
          fail("시간 초과");
          void worker.terminate();
        }, TIMEOUT_MS);
        worker.once("message", (result) => {
          resolve(result);
          void worker.terminate();
        });
        worker.once("error", fail);
        worker.once("exit", () => {
          clearTimeout(timer);
          reject(unprocessable(message)); // 답 없이 끝남(이미 답했으면 아무 일도 없다)
        });
      })
  );
}
