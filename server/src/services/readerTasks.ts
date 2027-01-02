import { extractCode } from "./codeReader";
import { similarPairs } from "./similarPairs";
import { toLines } from "./sourceLines";
import { readWorkbook } from "./workbookReader";

// 읽기 스레드에서 돌리는 일. 여기서 부르는 모듈은 DB·HTTP 모듈을 부르지 않는다(스레드마다 DB 연결이 생기지 않게).
/** UTF-8 JSON을 읽는다. 작은 객체가 아주 많으면 글자 크기의 수십 배 메모리를 쓴다. 올바르지 않으면 null */
function parseJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("utf8"));
  } catch (err) {
    if (err instanceof SyntaxError) return null;
    throw err;
  }
}

export const READER_TASKS = { extractCode, parseJson, readWorkbook, similarPairs, toLines };
export type ReaderTasks = typeof READER_TASKS;
