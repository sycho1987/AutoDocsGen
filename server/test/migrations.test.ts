import Database from "better-sqlite3";
import fs from "fs";
import os from "os";
import path from "path";
import { Client } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { pool } from "../src/db";
import { runBackup, runRestore } from "../src/backup";
import { applyPending, baseline, checkMigrations, initEmpty, listMigrations, migrationStatus, MIGRATIONS_DIR, SCHEMA_PATH } from "../src/migrations";

// 마이그레이션 적용 기록(src/migrations.ts)과 백업·복구(src/backup.ts).
const isPg = process.env.DB_DRIVER !== "sqlite";
const ADMIN_URL = process.env.TEST_PG_ADMIN_URL ?? "postgres://localhost:5432/postgres";
const scratchNames: string[] = [];
const tmpDirs: string[] = [];

async function admin(sql: string) {
  const c = new Client({ connectionString: ADMIN_URL });
  await c.connect();
  try {
    await c.query(sql);
  } finally {
    await c.end();
  }
}
/** 빈 임시 DB(test_db.js sweep이 알아보는 이름)에 연결한 클라이언트 */
async function scratch(label: string): Promise<{ client: Client; url: string }> {
  const name = `autodocsgen_test_${label}_${process.pid}`;
  scratchNames.push(name);
  await admin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await admin(`CREATE DATABASE ${name}`);
  const url = Object.assign(new URL(ADMIN_URL), { pathname: `/${name}` }).toString();
  const client = new Client({ connectionString: url });
  await client.connect();
  return { client, url };
}
const tmpDir = (label: string) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `adg-${label}-`));
  tmpDirs.push(d);
  return d;
};

afterAll(async () => {
  if (isPg) for (const n of scratchNames) await admin(`DROP DATABASE IF EXISTS ${n} WITH (FORCE)`);
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});

describe.runIf(isPg)("PostgreSQL 마이그레이션 적용 기록", () => {
  it("시험 DB는 운영과 같은 길(npm run migrate)로 만들어져 모든 마이그레이션이 적용된 것으로 적혀 있다", async () => {
    expect(await checkMigrations(pool)).toBeNull();
    expect((await migrationStatus(pool)).applied).toEqual(listMigrations());
  });

  it("빈 DB는 스키마를 넣고 모두 적용한 것으로 적는다, 빈 DB가 아니면 거절한다", async () => {
    const { client } = await scratch("mig_empty");
    try {
      expect(await checkMigrations(client)).toMatch(/비어 있습니다/);
      await initEmpty(client);
      expect(await checkMigrations(client)).toBeNull();
      await expect(initEmpty(client)).rejects.toThrow(/빈 DB가 아닙니다/);
    } finally {
      await client.end();
    }
  });

  it("기록이 없는 기존 DB는 서버를 띄우지 않고 --baseline을 안내하며, 기준을 정하면 남은 것만 적용한다", async () => {
    const { client } = await scratch("mig_base");
    try {
      await client.query(fs.readFileSync(SCHEMA_PATH, "utf-8"));
      expect(await checkMigrations(client)).toMatch(/--baseline/);
      const all = listMigrations();
      const at = all.indexOf("014_simplify_approval");
      await baseline(client, "014_simplify_approval");
      const s = await migrationStatus(client);
      expect(s.pending).toEqual(all.slice(at + 1));
      expect(await checkMigrations(client)).toMatch(new RegExp(`적용하지 않은 마이그레이션이 ${all.length - at - 1}개`));
      const applied: string[] = [];
      await applyPending(client, (m) => applied.push(m));
      expect(applied).toEqual(all.slice(at + 1)); // 최신 스키마에 다시 적용해도 안전한 파일이어야 한다
      expect(await checkMigrations(client)).toBeNull();
      await expect(baseline(client, "999_none")).rejects.toThrow(/없습니다/);
    } finally {
      await client.end();
    }
  });

  it("마이그레이션은 하나씩 한 트랜잭션으로 적용하고, 실패하면 그 파일만 되돌리고 멈춘다", async () => {
    const { client } = await scratch("mig_fail");
    const dir = tmpDir("migs");
    fs.writeFileSync(path.join(dir, "900_ok.postgres.sql"), "CREATE TABLE mig_ok (id INT);");
    fs.writeFileSync(path.join(dir, "901_bad.postgres.sql"), "CREATE TABLE mig_bad (id INT);\nSELECT 1/0;");
    fs.writeFileSync(path.join(dir, "902_later.postgres.sql"), "CREATE TABLE mig_later (id INT);");
    const all = ["900_ok", "901_bad", "902_later"];
    try {
      await client.query(`CREATE TABLE projects (id INT)`); // 빈 DB가 아니게
      await baseline(client, "900_ok", all);
      await client.query(`DELETE FROM schema_migrations`); // 900부터 다시 적용
      await expect(applyPending(client, () => undefined, all, dir)).rejects.toThrow(/division by zero/);
      const has = async (t: string) => (await client.query(`SELECT to_regclass($1) AS t`, [t])).rows[0].t !== null;
      expect(await has("mig_ok")).toBe(true);
      expect(await has("mig_bad")).toBe(false);
      expect(await has("mig_later")).toBe(false);
      expect((await migrationStatus(client, all)).pending).toEqual(["901_bad", "902_later"]);
    } finally {
      await client.end();
    }
  });

  it("마이그레이션 파일에는 BEGIN/COMMIT·CONCURRENTLY가 없다(파일마다 한 트랜잭션으로 적용하므로)", () => {
    for (const m of listMigrations()) {
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, `${m}.postgres.sql`), "utf-8").replace(/--.*$/gm, "");
      expect(sql, m).not.toMatch(/^\s*(BEGIN|COMMIT|START\s+TRANSACTION)\s*;/im);
      expect(sql, m).not.toMatch(/\bCONCURRENTLY\b/i);
    }
  });

  it("백업하면 DB 덤프와 업로드 폴더를 함께 담고(소유자만 읽기), 되살리면 백업 시점으로 돌아간다(그 뒤 생긴 표가 있어도, 복구 직전 상태는 따로 백업)", async () => {
    const { client, url } = await scratch("backup");
    const before = { m: process.env.MIGRATE_DATABASE_URL, d: process.env.DATABASE_URL };
    process.env.MIGRATE_DATABASE_URL = url;
    process.env.DATABASE_URL = url;
    try {
      await initEmpty(client);
      await client.query(`INSERT INTO projects (name) VALUES ('백업 시점')`);
      const uploads = process.env.UPLOAD_DIR!;
      fs.mkdirSync(path.join(uploads, "assets"), { recursive: true });
      fs.writeFileSync(path.join(uploads, "assets", "backup-test.png"), "그림");
      const dir = await runBackup("test", tmpDir("backups"));
      expect(fs.existsSync(path.join(dir, "db.dump"))).toBe(true);
      expect(JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf-8"))).toMatchObject({ driver: "pg", reason: "test" });
      if (process.platform !== "win32") {
        expect(fs.statSync(dir).mode & 0o777).toBe(0o700);
        expect(fs.statSync(path.join(dir, "db.dump")).mode & 0o077).toBe(0);
      }

      await client.query(`INSERT INTO projects (name) VALUES ('백업 뒤')`);
      // 백업 뒤에 마이그레이션이 더한 표(기존 표를 참조)가 있어도 되살릴 수 있어야 한다
      await client.query(`CREATE TABLE after_backup (id INT, project_id UUID REFERENCES projects(id))`);
      fs.rmSync(path.join(uploads, "assets", "backup-test.png"));
      await client.end();
      const { movedUploads, safetyBackup } = await runRestore(dir);
      if (movedUploads) tmpDirs.push(movedUploads);
      expect(JSON.parse(fs.readFileSync(path.join(safetyBackup, "manifest.json"), "utf-8")).reason).toBe("before-restore");
      const c2 = new Client({ connectionString: url });
      await c2.connect();
      try {
        expect((await c2.query(`SELECT name FROM projects ORDER BY name`)).rows.map((r) => r.name)).toEqual(["백업 시점"]);
        expect((await c2.query(`SELECT to_regclass('public.after_backup') AS t`)).rows[0].t).toBeNull();
        expect(await checkMigrations(c2)).toBeNull(); // 적용 기록도 함께 돌아온다
      } finally {
        await c2.end();
      }
      expect(fs.readFileSync(path.join(uploads, "assets", "backup-test.png"), "utf-8")).toBe("그림");
      fs.rmSync(path.join(uploads, "assets", "backup-test.png"));
    } finally {
      process.env.MIGRATE_DATABASE_URL = before.m;
      process.env.DATABASE_URL = before.d;
      await client.end().catch(() => undefined);
    }
  });

  it("복구는 대상 DB에 다른 연결(실행 중인 서버)이 있으면 거절한다, 두 연결 설정이 다른 DB를 가리키면 거절한다", async () => {
    const dir = await runBackup("test", tmpDir("backups"));
    // 실행 중인 서버처럼 시험 DB에 연결을 하나 붙잡아 둔다(풀의 쉬는 연결은 끊길 수 있어 그것에 기대지 않는다)
    const held = await pool.connect();
    try {
      await expect(runRestore(dir)).rejects.toThrow(/다른 연결/);
    } finally {
      held.release();
    }
    const before = process.env.MIGRATE_DATABASE_URL;
    process.env.MIGRATE_DATABASE_URL = Object.assign(new URL(ADMIN_URL), { pathname: "/다른DB" }).toString();
    try {
      await expect(runBackup("test", tmpDir("backups"))).rejects.toThrow(/서로 다른 DB/);
    } finally {
      process.env.MIGRATE_DATABASE_URL = before;
    }
  });
});

describe.runIf(!isPg)("SQLite 백업·복구", () => {
  it("열려 있는 파일을 온라인 백업으로 담고, 다른 파일로 되살릴 수 있다", async () => {
    const dir = await runBackup("test", tmpDir("backups"));
    const copy = new Database(path.join(dir, "db.sqlite3"), { readonly: true });
    try {
      expect((copy.prepare(`SELECT count(*) AS n FROM users`).get() as { n: number }).n).toBeGreaterThan(0);
    } finally {
      copy.close();
    }
    const before = process.env.SQLITE_PATH;
    const target = path.join(tmpDir("restore"), "restored.sqlite3");
    fs.writeFileSync(target, ""); // 덮어쓸 기존 파일(복구 직전 백업 대상)
    const old = new Database(target);
    old.exec("CREATE TABLE old_state (id INT)");
    old.close();
    process.env.SQLITE_PATH = target; // 시험 DB 파일을 덮어쓰지 않게 다른 경로로 되살린다
    try {
      const { movedUploads, safetyBackup } = await runRestore(dir);
      expect(fs.existsSync(path.join(safetyBackup, "db.sqlite3"))).toBe(true);
      if (movedUploads) tmpDirs.push(movedUploads);
      const restored = new Database(target, { readonly: true });
      expect((restored.prepare(`SELECT count(*) AS n FROM users`).get() as { n: number }).n).toBeGreaterThan(0);
      restored.close();
    } finally {
      process.env.SQLITE_PATH = before;
    }
  });
});
