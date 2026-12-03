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
  // 탑재 SW 목록(2026-11-26, PostgreSQL은 마이그레이션 015): 라이브러리는 적용 디바이스의 프로젝트에 속한다. 디바이스가 없어 프로젝트를 알 수 없는 행은 어디서도 보이지 않으므로 지운다.
  "external_libraries.project_id": `UPDATE external_libraries SET project_id = (SELECT d.project_id FROM devices d WHERE d.id = external_libraries.device_id) WHERE project_id IS NULL;
    DELETE FROM external_libraries WHERE project_id IS NULL`,
};

/**
 * 표를 새로 더할 때 함께 실행할 자료 옮기기(새 표만으로는 기존 자료와 맞지 않는 것).
 * 문서별 작성자·검토자·승인자(2026-11-26, 승인 절차 제거): 각 문서의 최신 확정 버전 명단을 문서 명단으로 옮기고,
 * 승인·검토·기준선 상태는 작성 중으로, 승인자·위원·요청자 역할은 보기(REVIEWER)로 바꾼다(PostgreSQL은 마이그레이션 014).
 */
const TABLE_BACKFILL: Record<string, string[]> = {
  document_signers: [
    `INSERT INTO document_signers (project_document_id, role, order_index, org, dept, title, name)
     SELECT dv.project_document_id, s.role, s.order_index, s.org, s.dept, s.title, s.name
       FROM document_version_signers s JOIN document_versions dv ON dv.id = s.document_version_id
      WHERE dv.id = (SELECT x.id FROM document_versions x WHERE x.project_document_id = dv.project_document_id ORDER BY x.created_at DESC LIMIT 1)`,
    `UPDATE project_documents SET status = 'DRAFTING' WHERE status IN ('REVIEW','APPROVED','BASELINED')`,
    `UPDATE users SET role = 'REVIEWER' WHERE role IN ('APPROVER','COMMITTEE_MEMBER','REQUESTER')`,
    `UPDATE project_members SET role = 'REVIEWER' WHERE role IN ('APPROVER','COMMITTEE_MEMBER','REQUESTER')`,
  ],
  // 라이브러리 하나를 여러 디바이스에 적용(마이그레이션 015): 예전의 한 디바이스(device_id)를 첫 적용 디바이스로 옮긴다.
  external_library_devices: [
    `INSERT OR IGNORE INTO external_library_devices (library_id, device_id) SELECT id, device_id FROM external_libraries WHERE device_id IS NOT NULL`,
  ],
};

/**
 * 칸을 더하는 것만으로는 맞출 수 없는 표 제약(UNIQUE) 변경: 예전 정의가 남아 있으면 표를 새 정의로 다시 만든다(자료·id 그대로).
 * section_templates: 적용 규정별 서식(2026-12-02, PostgreSQL은 마이그레이션 017) — UNIQUE (document_type_code, chapter_no)가 남아 있으면
 * 2022-6호 서식의 같은 장절번호를 넣을 수 없다.
 */
const TABLE_REBUILD: { table: string; outdated: RegExp }[] = [{ table: "section_templates", outdated: /UNIQUE\s*\(\s*document_type_code\s*,\s*chapter_no\s*\)/i }];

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
    rebuildOutdatedTables(db, master, changes);
    db.transaction(() => {
      for (const t of master.filter((m) => m.type === "table")) {
        if (!existingTables.has(t.name)) {
          db.exec(t.sql!);
          changes.push(`표 ${t.name}`);
          backfills.push(...(TABLE_BACKFILL[t.name] ?? []));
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

/** TABLE_REBUILD의 표를 새 정의로 다시 만든다(SQLite 공식 절차: 외래 키 검사를 끄고 새 표 → 복사 → 지우기 → 이름 바꾸기). 인덱스는 이어지는 단계가 다시 만든다. */
function rebuildOutdatedTables(db: Database.Database, master: MasterRow[], changes: string[]) {
  for (const { table, outdated } of TABLE_REBUILD) {
    const current = (db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`).get(table) as { sql: string } | undefined)?.sql;
    const target = master.find((m) => m.type === "table" && m.name === table)?.sql;
    if (!current || !target || !outdated.test(current)) continue;
    const temp = `${table}__rebuild`;
    const have = new Set(columnsOf(db, table).map((c) => c.name));
    const foreignKeys = db.pragma("foreign_keys", { simple: true });
    db.pragma("foreign_keys = OFF");
    try {
      db.transaction(() => {
        db.exec(target.replace(new RegExp(`CREATE TABLE\\s+${table}\\s*\\(`), `CREATE TABLE ${quote(temp)} (`));
        const cols = columnsOf(db, temp).map((c) => c.name).filter((c) => have.has(c)).map(quote).join(", ");
        db.exec(`INSERT INTO ${quote(temp)} (${cols}) SELECT ${cols} FROM ${quote(table)}`);
        db.exec(`DROP TABLE ${quote(table)}`);
        db.exec(`ALTER TABLE ${quote(temp)} RENAME TO ${quote(table)}`);
        const broken = db.pragma("foreign_key_check") as unknown[];
        if (broken.length) throw new Error(`${table} 다시 만들기 후 외래 키 오류 ${broken.length}건`);
      })();
    } finally {
      db.pragma(`foreign_keys = ${foreignKeys ? "ON" : "OFF"}`);
    }
    changes.push(`표 ${table}(제약 변경으로 다시 만듦)`);
  }
}
