import { extractCode } from "./codeReader";
import { similarPairs } from "./similarPairs";
import { toLines } from "./sourceLines";

// 읽기 스레드에서 돌리는 일. 여기서 부르는 모듈은 DB·HTTP 모듈을 부르지 않는다(스레드마다 DB 연결이 생기지 않게).
export const READER_TASKS = { extractCode, similarPairs, toLines };
export type ReaderTasks = typeof READER_TASKS;
