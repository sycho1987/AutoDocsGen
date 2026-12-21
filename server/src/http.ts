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

// 오류를 공통 처리기로 넘긴다(Express 5도 넘기지만, 요청의 경로 매개변수 타입을 글자로 정하는 자리이기도 하다).
/** 경로 매개변수는 늘 글자다(와일드카드 `*이름` 경로를 쓰지 않으므로 Express 5의 배열 값이 생기지 않는다). */
export type ApiRequest = Request<Record<string, string>>;

export function asyncHandler(
  fn: (req: ApiRequest, res: Response, next: NextFunction) => Promise<unknown>
): RequestHandler {
  return (req, res, next) => {
    fn(req as ApiRequest, res, next).catch(next);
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

export const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

/**
 * 내려받기 파일 이름 헤더(Content-Disposition). RFC 5987: encodeURIComponent가 남기는 ' ( ) * 도 인코딩해야
 * 이름에 따옴표·괄호가 있어도 깨지지 않는다.
 */
export const attachment = (filename: string) =>
  `attachment; filename*=UTF-8''${encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;

/**
 * UPDATE의 SET 절을 만든다. 값이 undefined인 열은 건너뛴다("바꾸지 않음"). 열 이름은 코드에서만 오고 값은 모두 파라미터다.
 *   const u = updateSet({ name: d.name, id_code: d.idCode });
 *   if (u.empty) throw unprocessable("수정할 필드가 없습니다.");
 *   await pool.query(`UPDATE devices SET ${u.sql} WHERE id = ${u.next()}`, [...u.values, id]);
 * next()는 호출할 때마다 다음 자리표시자($n)를 돌려준다(WHERE 절의 값은 values 뒤에 같은 순서로 붙인다).
 */
export function updateSet(columns: Record<string, unknown>): { sql: string; values: unknown[]; empty: boolean; next: () => string } {
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const [column, value] of Object.entries(columns)) {
    if (value === undefined) continue;
    values.push(value);
    sets.push(`${column} = $${values.length}`);
  }
  let n = values.length;
  return { sql: sets.join(", "), values, empty: sets.length === 0, next: () => `$${++n}` };
}
