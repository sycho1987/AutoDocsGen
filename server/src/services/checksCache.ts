import { NextFunction, Request, Response } from "express";

// 프로젝트 홈 개요의 점검 요약(GET /projects/:id/checks-summary)은 모든 문서의 작성 규칙 점검을 돌려 무겁다.
// 그래서 프로젝트마다 "변경 번호"를 두고, 프로젝트에 속한 쓰기 요청이 오면 번호를 올린다(시작할 때와 끝날 때 모두 — 계산 도중의 쓰기도 놓치지 않게).
// 요약은 계산을 시작할 때의 번호와 함께 저장하고, 번호가 그대로일 때만 다시 쓴다.
// 프로젝트 밖의 변경(서버 재시작 전의 시드 등)도 늦게라도 반영되도록 일정 시간이 지나면 다시 계산한다.
// 서버 한 대(한 프로세스)를 전제한다(요청 한도와 같다).

const ttlEnv = Number(process.env.CHECKS_CACHE_TTL_MS);
/** 캐시를 믿는 시간. 0이면 캐시하지 않는다. */
const TTL_MS = Number.isFinite(ttlEnv) && process.env.CHECKS_CACHE_TTL_MS !== "" && process.env.CHECKS_CACHE_TTL_MS !== undefined ? ttlEnv : 5 * 60_000;
const versions = new Map<string, number>();
const cache = new Map<string, { version: number; at: number; value: unknown }>();

export const projectVersion = (projectId: string) => versions.get(projectId) ?? 0;

export function bumpProject(projectId: string) {
  versions.set(projectId, projectVersion(projectId) + 1);
  cache.delete(projectId);
}

/** 프로젝트를 지우면 그 항목을 정리한다. */
export function forgetProject(projectId: string) {
  versions.delete(projectId);
  cache.delete(projectId);
}

/** authorize 뒤에 둔다: 프로젝트에 속한 쓰기 요청이면 그 프로젝트의 캐시를 무효로 한다. */
export function invalidateOnWrite(req: Request, res: Response, next: NextFunction) {
  const projectId = req.access?.projectId;
  if (req.method !== "GET" && req.method !== "HEAD" && projectId) {
    bumpProject(projectId);
    // 끝날 때도 올린다. 클라이언트가 연결을 끊으면 finish가 오지 않으므로 close에도 건다(두 번 올려도 해가 없다).
    res.on("finish", () => bumpProject(projectId));
    res.on("close", () => bumpProject(projectId));
  }
  next();
}

/** 캐시에 있으면 그 값, 없으면 compute로 계산해 저장한다. 계산 도중 프로젝트가 바뀌었으면 저장하지 않는다. */
export async function cachedForProject<T>(projectId: string, compute: () => Promise<T>): Promise<T> {
  const hit = cache.get(projectId);
  if (hit && hit.version === projectVersion(projectId) && Date.now() - hit.at < TTL_MS) return hit.value as T;
  const version = projectVersion(projectId);
  const value = await compute();
  if (TTL_MS > 0 && version === projectVersion(projectId)) cache.set(projectId, { version, at: Date.now(), value });
  return value;
}
