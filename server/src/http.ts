import { NextFunction, Request, RequestHandler, Response } from "express";
import { z, ZodIssue, ZodTypeAny } from "zod";
import { pool, QueryableClient } from "./db";

// 라우트에서 throw하면 app.ts의 에러 핸들러가 RFC 7807 스타일 JSON({ title, status, detail?, errors? })으로 응답한다.
export class HttpError extends Error {
  constructor(
    public readonly status: number,
    detail?: string,
    public readonly title?: string,
    public readonly errors?: unknown[]
  ) {
    super(detail);
  }
}

export const notFound = (detail?: string, title?: string) => new HttpError(404, detail, title);
export const conflict = (detail: string) => new HttpError(409, detail);
export const unprocessable = (detail: string) => new HttpError(422, detail);
export const validationFailed = (issues: ZodIssue[]) => new HttpError(422, undefined, undefined, issues);

// 요청 본문을 zod 스키마로 검증해 파싱된 값을 돌려준다. 실패하면 422(errors에 zod 이슈 목록)로 응답된다.
export function parseBody<S extends ZodTypeAny>(schema: S, body: unknown): z.infer<S> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw validationFailed(parsed.error.issues);
  return parsed.data;
}

// Express 4는 async 핸들러의 reject를 자동으로 next()에 넘기지 않으므로 여기서 대신 넘긴다.
export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>
): RequestHandler {
  return (req, res, next) => {
    fn(req, res, next).catch(next);
  };
}

// Postgres unique_violation(23505)
export function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === "23505";
}

// .catch(conflictOnUnique("메시지")) 형태로 쓴다 — unique_violation이면 409로, 그 외 에러는 그대로 다시 던진다.
export function conflictOnUnique(detail: string): (err: unknown) => never {
  return (err) => {
    throw isUniqueViolation(err) ? conflict(detail) : err;
  };
}

// BEGIN/COMMIT/ROLLBACK과 client.release()를 한곳에서 처리한다. fn이 throw하면 ROLLBACK 후 그대로 다시 throw한다.
export async function withTransaction<T>(fn: (client: QueryableClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
