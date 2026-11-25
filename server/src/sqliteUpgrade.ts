// SQLite 파일은 PostgreSQL과 달리 마이그레이션(db/migrations)을 적용하지 않는다.
// 예전 스키마로 만든 파일을 새 버전 서버로 열면 새 표·칸이 없어 500이 난다(2026-11-18 기준선 개수 칸).
// 그래서 서버가 파일을 열 때 db/schema.sqlite.sql과 비교해 **빠진 표·칸·인덱스만 더한다**(지우거나 바꾸지 않는다).
// 바뀐 CHECK 조건·칸 형식은 고치지 못한다 — 그런 변경이 생기면 파일을 새로 만든다(init_sqlite.js).
import Database from "better-sqlite3";
import fs from "fs";
import path from "path";

type ColumnInfo = { name: string; type: string; notnull: number; dflt_value: string | null; pk: number };
type MasterRow = { type: string; name: string; tbl_name: string; sql: string | null };

/** 칸을 더한 뒤 기존 행을 채우는 SQL(새 칸의 기본값만으로는 맞지 않는 것). */
const BACKFILL: Record<string, string> = {
  "requirement_baselines.requirement_count": `UPDATE requirement_baselines SET requirement_count = json_array_length(COALESCE(json_extract(snapshot, '$.requirements'), '[]'))`,
  "requirement_baselines.test_count": `UPDATE requirement_baselines SET test_count = json_array_length(COALESCE(json_extract(snapshot, '$.tests'), '[]'))`,
};

/**
 * 제약(UNIQUE 등)이 바뀌어 칸 추가만으로는 맞출 수 없는 표. 예전 정의에 해당하면 새 정의로 다시 만들고 같은 이름의 칸을 옮긴다.
 * 형상 기준선(2026-11-25): 종류마다 하나(UNIQUE project_id, baseline_type) → 차수(seq)로 여러 개(services/configBaselines.ts).
 */
const REBUILD: Record<string, (oldSql: string) => boolean> = {
  baselines: (sql) => /UNIQUE\s*\(\s*project_id\s*,\s*baseline_type\s*\)/i.test(sql),
};

export const SQLITE_SCHEMA_PATH = path.resolve(__dirname, "..", "..", "db", "schema.sqlite.sql");

const columnsOf = (db: Database.Database, table: string) => db.prepare(`SELECT * FROM pragma_table_info(?)`).all(table) as ColumnInfo[];
const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;

/** ALTER TABLE ADD COLUMN에 쓸 칸 정의. SQLite는 상수가 아닌 기본값(now() 등)과 기본값 없는 NOT NULL 칸을 더할 수 없어 그 조건은 뺀다. */
function columnDef(c: ColumnInfo): string {
  const constantDefault = c.dflt_value !== null && !/\(/.test(c.dflt_value);
  let def = `${quote(c.name)} ${c.type}`;
  if (c.notnull && constantDefault) def += " NOT NULL";
  if (constantDefault) def += ` DEFAULT ${c.dflt_value}`;
  return def;
}

/**
 * 빠진 표·칸·인덱스를 더하고 바꾼 내용을 돌려준다. 빈 파일(표가 하나도 없음)은 건드리지 않는다(init_sqlite.js가 만든다).
 * 스키마 파일이 없으면(빌드 산출물만 복사한 경우) 아무것도 하지 않는다.
 */
export function upgradeSqliteSchema(db: Database.Database, schemaPath = SQLITE_SCHEMA_PATH): string[] {
  if (!fs.existsSync(schemaPath)) return [];
  const existingTables = new Set((db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as { name: string }[]).map((r) => r.name));
  if (!existingTables.has("projects")) return [];

  const ref = new Database(":memory:");
  try {
    ref.exec(fs.readFileSync(schemaPath, "utf-8"));
    const master = ref.prepare(`SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid`).all() as MasterRow[];
    const changes: string[] = [];
    const backfills: string[] = [];
    // 다시 만들 표: 다른 표가 이 표를 가리키므로 외래 키 검사를 끈 채(트랜잭션 밖에서만 바꿀 수 있다) 옮긴다.
    const rebuilds = master.filter((m) => m.type === "table" && REBUILD[m.name] && existingTables.has(m.name)).filter((m) => {
      const old = db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`).get(m.name) as { sql: string } | undefined;
      return !!old && REBUILD[m.name](old.sql);
    });
    if (rebuilds.length > 0) {
      const fk = db.pragma("foreign_keys", { simple: true });
      db.pragma("foreign_keys = OFF");
      try {
        db.transaction(() => {
          for (const t of rebuilds) {
            const tmp = `${t.name}__rebuild`;
            const keep = columnsOf(db, t.name).map((c) => c.name).filter((c) => columnsOf(ref, t.name).some((r) => r.name === c)).map(quote).join(", ");
            db.exec(t.sql!.replace(new RegExp(`^CREATE TABLE ${t.name}\\b`), `CREATE TABLE ${quote(tmp)}`));
            db.exec(`INSERT INTO ${quote(tmp)} (${keep}) SELECT ${keep} FROM ${quote(t.name)}`);
            db.exec(`DROP TABLE ${quote(t.name)}`);
            db.exec(`ALTER TABLE ${quote(tmp)} RENAME TO ${quote(t.name)}`);
            changes.push(`표 ${t.name} 다시 만듦`);
          }
        })();
      } finally {
        db.pragma(`foreign_keys = ${fk ? "ON" : "OFF"}`);
      }
    }
    db.transaction(() => {
      for (const t of master.filter((m) => m.type === "table")) {
        if (!existingTables.has(t.name)) {
          db.exec(t.sql!);
          changes.push(`표 ${t.name}`);
          continue;
        }
        const have = new Set(columnsOf(db, t.name).map((c) => c.name));
        for (const c of columnsOf(ref, t.name)) {
          if (have.has(c.name)) continue;
          db.exec(`ALTER TABLE ${quote(t.name)} ADD COLUMN ${columnDef(c)}`);
          changes.push(`칸 ${t.name}.${c.name}`);
          const fill = BACKFILL[`${t.name}.${c.name}`];
          if (fill) backfills.push(fill);
        }
      }
      for (const sql of backfills) db.exec(sql);
      const existingIndexes = new Set((db.prepare(`SELECT name FROM sqlite_master WHERE type IN ('index','trigger','view')`).all() as { name: string }[]).map((r) => r.name));
      for (const m of master.filter((x) => x.type !== "table" && !existingIndexes.has(x.name))) {
        db.exec(m.sql!);
        changes.push(`${m.type === "index" ? "인덱스" : m.type} ${m.name}`);
      }
    })();
    return changes;
  } finally {
    ref.close();
  }
}
