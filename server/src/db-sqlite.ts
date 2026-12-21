// PostgreSQL 없이도(Windows 설치판용) 같은 라우트 코드를 그대로 돌리기 위한 호환 계층.
// server/src/routes/*.ts는 전부 `pool.query(text, params)` / `pool.connect()` 형태의 pg Pool API만 쓰므로,
// 그 인터페이스를 그대로 흉내내면서 내부적으로 better-sqlite3에 맞게 SQL을 번역한다.
//
// 실제로 이 코드베이스가 쓰는 Postgres 전용 구문은 두 가지뿐이다:
//   1. `$1,$2...` 위치 파라미터, ON CONFLICT ... DO UPDATE/NOTHING, RETURNING — SQLite(3.35+)가 그대로 지원.
//   2. `gen_random_uuid()` / `now()` / `chapter_sort_key()` 함수 호출, `col = ANY($N)` 배열 비교,
//      `count(*)::int` 캐스트, err.code(23505 등) — 아래에서 하나씩 번역/등록한다.
import Database from "better-sqlite3";
import crypto from "crypto";
import { upgradeSqliteSchema } from "./sqliteUpgrade";
import { log } from "./logger";

type Row = Record<string, unknown>;

interface QueryResult {
  rows: Row[];
  rowCount: number;
}

// section_templates.sample_content / content_block_revisions.payload — 이 스키마의 JSONB 컬럼은 이 둘뿐이다.
// pg는 jsonb 컬럼을 읽을 때 자동으로 파싱된 객체를 돌려주므로, SQLite(TEXT 저장)에서도 같은 모양을 맞춘다.
const JSON_COLUMNS = new Set(["sample_content", "payload", "detail", "id_rules", "test_spec", "snapshot"]);

// '1','1.1','4.2.2.3' 같은 장번호를 숫자 자릿수 기준으로 정렬하기 위한 키.
// Postgres 쪽 schema.sql의 chapter_sort_key(unnest+string_agg, plpgsql) SQL 함수와 동일한 결과를 내는 JS 버전.
function chapterSortKey(chapterNo: unknown): string {
  return String(chapterNo)
    .split(".")
    .map((part) => part.padStart(6, "0"))
    .join(".");
}

// Postgres 에러코드(23505 unique_violation 등)를 기대하는 라우트 코드(documents.ts/users.ts)가 그대로 동작하도록,
// better-sqlite3의 SQLITE_CONSTRAINT_* 코드를 대응하는 Postgres 코드로 바꿔치기한다.
function mapConstraintError(err: unknown): unknown {
  const code = (err as { code?: string } | undefined)?.code;
  if (!code || !code.startsWith("SQLITE_CONSTRAINT")) return err;
  const message = err instanceof Error ? err.message : String(err);
  const mapped = new Error(message) as Error & { code: string; original: unknown };
  mapped.original = err;
  if (code === "SQLITE_CONSTRAINT_UNIQUE" || code === "SQLITE_CONSTRAINT_PRIMARYKEY") mapped.code = "23505";
  else if (code === "SQLITE_CONSTRAINT_FOREIGNKEY") mapped.code = "23503";
  else if (code === "SQLITE_CONSTRAINT_NOTNULL") mapped.code = "23502";
  else if (code === "SQLITE_CONSTRAINT_CHECK") mapped.code = "23514";
  else mapped.code = code;
  return mapped;
}

// pg는 객체/배열 파라미터를 자동으로 JSON 문자열로 직렬화해 jsonb 컬럼에 넣어준다(node-postgres 기본 동작).
// better-sqlite3는 객체/배열을 바인딩하면 그냥 던지므로, 여기서 같은 자동 직렬화를 흉내낸다.
function toBindable(value: unknown): unknown {
  if (value === undefined) return null;
  if (value === null) return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value)) return value;
  if (typeof value === "object") return JSON.stringify(value);
  return value;
}

function postprocessRow(row: Row): Row {
  let out: Row | null = null;
  for (const key of Object.keys(row)) {
    if (JSON_COLUMNS.has(key) && typeof row[key] === "string") {
      try {
        const parsed = JSON.parse(row[key] as string);
        if (!out) out = { ...row };
        out[key] = parsed;
      } catch {
        // JSON이 아니면(있을 수 없지만) 원본 문자열을 그대로 둔다.
      }
    }
  }
  return out ?? row;
}

// `col = ANY($N)` (배열 파라미터) -> `col IN (?,?,...)`(빈 배열은 `IN (NULL)`), 나머지 `$N`은 `?`.
// better-sqlite3는 `?1,?2`(번호 있는 위치 파라미터)를 배열 바인딩과 함께 쓸 수 없으므로(파라미터 개수 계산 버그성 제약),
// `$N`을 전부 `?`(번호 없는 위치 파라미터)로 바꾸고, 파라미터 배열도 SQL에 등장하는 순서(중복 참조 포함)로 다시 만든다.
// ANY는 다른 파라미터와 섞여도 된다(한 번에 같은 순서로 바꾼다).
function translatePlaceholders(sql: string, params: unknown[]): { sql: string; params: unknown[] } {
  if (!/\$\d+/.test(sql)) return { sql, params };
  const ordered: unknown[] = [];
  const newSql = sql.replace(/=\s*ANY\(\$(\d+)\)|\$(\d+)/g, (_match, anyN: string | undefined, n: string | undefined) => {
    if (anyN !== undefined) {
      const arr = params[Number(anyN) - 1];
      const list = Array.isArray(arr) ? arr : [arr];
      if (list.length === 0) return "IN (NULL)";
      ordered.push(...list);
      return `IN (${list.map(() => "?").join(",")})`;
    }
    ordered.push(params[Number(n) - 1]);
    return "?";
  });
  return { sql: newSql, params: ordered };
}

// Postgres 전용 `::int` 등의 캐스트 표기(이 코드베이스에는 `count(*)::int` 두 곳뿐)를 제거한다.
// SQLite는 count(*)를 캐스트 없이도 JS number로 돌려주므로 캐스트 자체가 필요 없다.
function stripCasts(sql: string): string {
  return sql.replace(/::\w+/g, "");
}

export interface SqliteQueryable {
  query(text: string, params?: unknown[]): Promise<QueryResult>;
}

class SqliteClient implements SqliteQueryable {
  private released = false;
  constructor(
    private readonly runQueued: (text: string, params: unknown[]) => Promise<QueryResult>,
    private readonly onRelease: () => void
  ) {}

  async query(text: string, params: unknown[] = []): Promise<QueryResult> {
    return this.runQueued(text, params);
  }

  release(): void {
    // 단일 파일 DB를 공유하므로 반환할 커넥션은 없고, 잡고 있던 트랜잭션 차례만 넘긴다.
    if (this.released) return;
    this.released = true;
    this.onRelease();
  }
}

// better-sqlite3는 동기 API라 실제 "동시 접속"이 없다. 쿼리 하나하나는 큐로 직렬화하고,
// 트랜잭션(connect → BEGIN … COMMIT → release)은 한 번에 하나만 열리도록 connect()가 앞 트랜잭션의 release를 기다린다.
// 그러지 않으면 다른 요청의 BEGIN이 열린 트랜잭션 안에서 실패하고(중첩 트랜잭션), 그 요청의 ROLLBACK이 앞 요청의 작업까지 되돌린다.
// 트랜잭션 밖의 pool.query()는 기다리지 않으므로 열린 트랜잭션 사이에 끼어들 수 있다(Windows 설치판은 한 PC·소수 사용자 전제).
export class SqlitePool implements SqliteQueryable {
  readonly db: Database.Database;
  private queue: Promise<unknown> = Promise.resolve();
  /** 마지막으로 차례를 잡은 트랜잭션이 끝나면 풀리는 약속 */
  private txTail: Promise<void> = Promise.resolve();

  constructor(filePath: string) {
    this.db = new Database(filePath);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
    this.db.function("gen_random_uuid", () => crypto.randomUUID());
    this.db.function("now", () => new Date().toISOString());
    this.db.function("chapter_sort_key", (chapterNo: unknown) => chapterSortKey(chapterNo));
    // SQLite의 기본 LOWER는 ASCII만 바꾼다. PostgreSQL처럼 유니코드 글자도 소문자로 바꾼다(찾기의 대소문자 무시가 두 DB에서 같게).
    this.db.function("lower", { deterministic: true }, (v: unknown) => (v == null ? null : String(v).toLowerCase()));
    const changes = upgradeSqliteSchema(this.db);
    if (changes.length) log.info(`SQLite 스키마 보강(${changes.length})`, { changes });
  }

  private runRaw = (text: string, params: unknown[]): QueryResult => {
    const trimmed = text.trim();
    const upper = trimmed.toUpperCase();
    if (upper === "BEGIN" || upper === "COMMIT" || upper === "ROLLBACK") {
      this.db.exec(upper);
      return { rows: [], rowCount: 0 };
    }

    let sql = stripCasts(text);
    let boundParams = params;
    ({ sql, params: boundParams } = translatePlaceholders(sql, boundParams));
    const finalParams = boundParams.map(toBindable);

    try {
      const stmt = this.db.prepare(sql);
      if (stmt.reader) {
        const rows = (stmt.all(...finalParams) as Row[]).map(postprocessRow);
        return { rows, rowCount: rows.length };
      }
      const info = stmt.run(...finalParams);
      return { rows: [], rowCount: info.changes };
    } catch (err) {
      throw mapConstraintError(err);
    }
  };

  private enqueue<T>(fn: () => T): Promise<T> {
    const result = this.queue.then(fn);
    this.queue = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }

  async query(text: string, params: unknown[] = []): Promise<QueryResult> {
    return this.enqueue(() => this.runRaw(text, params));
  }

  // pg Pool과 동일한 모양: client.query(...)도 같은 큐/같은 DB 핸들을 공유한다.
  async connect(): Promise<SqliteClient> {
    const previous = this.txTail;
    let done!: () => void;
    this.txTail = new Promise<void>((resolve) => (done = resolve));
    await previous;
    return new SqliteClient((text, params) => this.enqueue(() => this.runRaw(text, params)), done);
  }

  async end(): Promise<void> {
    await this.queue;
    this.db.close();
  }
}
