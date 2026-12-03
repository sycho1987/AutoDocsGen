import fs from "fs";
import path from "path";

// PostgreSQL 마이그레이션(db/migrations/NNN_이름.postgres.sql)의 적용 기록과 적용.
// 적용 기록은 schema_migrations 표(마이그레이션 이름·적용 시각)에 둔다. 이 표는 이 모듈만 만들고 쓴다(db/schema.sql에는 없다).
// - 빈 DB: db/schema.sql을 넣고 지금 있는 마이그레이션을 모두 적용한 것으로 적는다(스키마가 이미 최신이므로).
// - 기록 표가 없는 기존 DB: 어디까지 적용했는지 알 수 없으므로 --baseline <이름>으로 사람이 정해 준다.
// - 서버는 시작할 때 checkMigrations로 확인만 하고, 적용은 npm run migrate(적용 전에 백업)로 한다.
// SQLite는 마이그레이션을 쓰지 않는다(서버가 파일을 열 때 sqliteUpgrade.ts가 맞춘다).

export const MIGRATIONS_DIR = path.resolve(__dirname, "..", "..", "db", "migrations");
export const SCHEMA_PATH = path.resolve(__dirname, "..", "..", "db", "schema.sql");
const SUFFIX = ".postgres.sql";

interface Queryable {
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

/** 마이그레이션 이름(파일 이름에서 .postgres.sql을 뺀 것) 목록, 번호 순 */
export function listMigrations(dir = MIGRATIONS_DIR): string[] {
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(SUFFIX))
    .map((f) => f.slice(0, -SUFFIX.length))
    .sort();
}

const exists = async (db: Queryable, table: string) => (await db.query(`SELECT to_regclass($1) AS t`, [`public.${table}`])).rows[0].t !== null;

export interface MigrationStatus {
  /** 앱의 표가 하나라도 있는가(없으면 빈 DB) */
  hasSchema: boolean;
  /** 적용 기록 표가 있는가 */
  tracked: boolean;
  applied: string[];
  pending: string[];
}

export async function migrationStatus(db: Queryable, all = listMigrations()): Promise<MigrationStatus> {
  const hasSchema = await exists(db, "projects");
  const tracked = await exists(db, "schema_migrations");
  const applied = tracked ? (await db.query(`SELECT name FROM schema_migrations ORDER BY name`)).rows.map((r) => String(r.name)) : [];
  const done = new Set(applied);
  return { hasSchema, tracked, applied, pending: tracked ? all.filter((m) => !done.has(m)) : [] };
}

/** 서버를 띄워도 되는지. 문제가 있으면 사람이 읽을 안내를, 없으면 null. */
export async function checkMigrations(db: Queryable, all = listMigrations()): Promise<string | null> {
  const s = await migrationStatus(db, all);
  if (!s.hasSchema) return "DB가 비어 있습니다. `cd server && npm run migrate`로 스키마를 만드세요.";
  if (!s.tracked)
    return (
      "마이그레이션 적용 기록(schema_migrations)이 없습니다. 이 DB에 마지막으로 적용한 마이그레이션을 확인한 뒤 " +
      "`cd server && npm run migrate -- --baseline <이름>`(예: 016_remove_classification)으로 기록을 만들고, 남은 것은 `npm run migrate`로 적용하세요."
    );
  if (s.pending.length) return `적용하지 않은 마이그레이션이 ${s.pending.length}개 있습니다(${s.pending.join(", ")}). \`cd server && npm run migrate\`로 적용하세요(적용 전에 백업합니다).`;
  return null;
}

const ensureTable = (db: Queryable) =>
  db.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
const record = (db: Queryable, name: string) => db.query(`INSERT INTO schema_migrations (name) VALUES ($1) ON CONFLICT (name) DO NOTHING`, [name]);

async function inTransaction(db: Queryable, fn: () => Promise<void>) {
  await db.query("BEGIN");
  try {
    await fn();
    await db.query("COMMIT");
  } catch (err) {
    await db.query("ROLLBACK").catch(() => undefined);
    throw err;
  }
}

/** 빈 DB에 최신 스키마를 넣고 모든 마이그레이션을 적용한 것으로 적는다(한 트랜잭션). */
export async function initEmpty(db: Queryable, all = listMigrations(), schemaPath = SCHEMA_PATH): Promise<void> {
  // 연결 주소가 다른 앱의 DB를 가리켜도 스키마를 넣지 않도록, public에 표가 하나라도 있으면 거절한다.
  const tables = Number((await db.query(`SELECT count(*) AS n FROM pg_tables WHERE schemaname = 'public'`)).rows[0].n);
  if (tables > 0) throw new Error(`빈 DB가 아닙니다(이미 표가 ${tables}개 있습니다).`);
  await inTransaction(db, async () => {
    await db.query(fs.readFileSync(schemaPath, "utf-8"));
    await ensureTable(db);
    for (const m of all) await record(db, m);
  });
}

/** 기록 표가 없는 기존 DB: upTo까지(포함) 적용한 것으로 적는다. */
export async function baseline(db: Queryable, upTo: string, all = listMigrations()): Promise<string[]> {
  if (!all.includes(upTo)) throw new Error(`'${upTo}' 마이그레이션이 없습니다. 있는 것: ${all.join(", ")}`);
  const names = all.filter((m) => m <= upTo);
  await inTransaction(db, async () => {
    await ensureTable(db);
    for (const m of names) await record(db, m);
  });
  return names;
}

/** 남은 마이그레이션을 번호 순으로 하나씩(각각 한 트랜잭션) 적용한다. 실패하면 그 파일은 되돌리고 멈춘다. */
export async function applyPending(db: Queryable, onApplied: (name: string) => void = () => undefined, all = listMigrations(), dir = MIGRATIONS_DIR): Promise<string[]> {
  const s = await migrationStatus(db, all);
  if (!s.tracked) throw new Error("적용 기록이 없습니다. 먼저 --baseline으로 기록을 만드세요.");
  for (const m of s.pending) {
    await inTransaction(db, async () => {
      await db.query(fs.readFileSync(path.join(dir, m + SUFFIX), "utf-8"));
      await record(db, m);
    });
    onApplied(m);
  }
  return s.pending;
}
