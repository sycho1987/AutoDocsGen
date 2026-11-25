import Database from "better-sqlite3";
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { describe, expect, it } from "vitest";
import { SqlitePool } from "../src/db-sqlite";
import { SQLITE_SCHEMA_PATH, upgradeSqliteSchema } from "../src/sqliteUpgrade";

// 예전 스키마로 만든 SQLite 파일(새 표·칸이 없음)을 새 서버가 열면 빠진 것만 더한다.
function oldFile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "adg-sqlite-upgrade-"));
  const file = path.join(dir, "old.sqlite3");
  const db = new Database(file);
  db.function("gen_random_uuid", () => crypto.randomUUID());
  db.function("now", () => new Date().toISOString());
  db.exec(fs.readFileSync(SQLITE_SCHEMA_PATH, "utf-8"));
  // 0.8 이전 모양: 기준선 개수 칸·검증 방법 칸이 없다
  db.exec(`DROP INDEX IF EXISTS idx_requirement_baselines_project`);
  db.exec(`ALTER TABLE requirement_baselines DROP COLUMN requirement_count`);
  db.exec(`ALTER TABLE requirement_baselines DROP COLUMN test_count`);
  db.exec(`ALTER TABLE requirement_items DROP COLUMN verification_methods`);
  db.prepare(`INSERT INTO projects (id, name) VALUES ('p1', '예전 프로젝트')`).run();
  db.prepare(`INSERT INTO requirement_baselines (project_id, milestone, name, snapshot) VALUES ('p1', 'SSR', 'SSR 기준선', ?)`).run(JSON.stringify({ requirements: [{ id: "a" }, { id: "b" }], tests: [{ id: "t" }] }));
  db.close();
  return file;
}

describe("SQLite 스키마 보강", () => {
  it("빠진 칸·인덱스를 더하고 기준선 개수를 채운다, 데이터는 그대로", async () => {
    const pool = new SqlitePool(oldFile());
    try {
      const rows = (await pool.query(`SELECT name, requirement_count, test_count FROM requirement_baselines`)).rows;
      expect(rows).toEqual([{ name: "SSR 기준선", requirement_count: 2, test_count: 1 }]);
      const cols = (pool.db.prepare(`SELECT name FROM pragma_table_info('requirement_items')`).all() as { name: string }[]).map((c) => c.name);
      expect(cols).toContain("verification_methods");
      expect(pool.db.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'idx_requirement_baselines_project'`).get()).toBeTruthy();
      // 두 번째로 열면 바꿀 것이 없다
      expect(upgradeSqliteSchema(pool.db)).toEqual([]);
    } finally {
      await pool.end();
    }
  });

  it("기준선 표(종류마다 하나였던 예전 정의)는 다시 만들어 차수로 여러 개를 둘 수 있고, 기존 기록과 연결은 그대로다", async () => {
    const file = oldFile();
    const db = new Database(file);
    db.function("gen_random_uuid", () => crypto.randomUUID());
    db.function("now", () => new Date().toISOString());
    db.function("current_date", () => new Date().toISOString().slice(0, 10));
    db.exec(`DROP INDEX uq_baselines_seq`);
    db.exec(`DROP TABLE baselines`);
    db.exec(`CREATE TABLE baselines (
      id TEXT PRIMARY KEY DEFAULT (gen_random_uuid()),
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      baseline_type TEXT NOT NULL CHECK (baseline_type IN ('FUNCTIONAL','DEVELOPMENT','PRODUCT')),
      approved_date DATE, approving_body TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT (now()),
      UNIQUE (project_id, baseline_type))`);
    db.prepare(`INSERT INTO baselines (id, project_id, baseline_type, approving_body) VALUES ('b1', 'p1', 'DEVELOPMENT', '예전 위원회')`).run();
    db.close();

    const pool = new SqlitePool(file);
    try {
      const row = pool.db.prepare(`SELECT id, baseline_type, approving_body, seq FROM baselines`).get();
      expect(row).toEqual({ id: "b1", baseline_type: "DEVELOPMENT", approving_body: "예전 위원회", seq: 1 });
      pool.db.prepare(`INSERT INTO baselines (project_id, baseline_type, seq) VALUES ('p1', 'DEVELOPMENT', 2)`).run();
      expect(() => pool.db.prepare(`INSERT INTO baselines (project_id, baseline_type, seq) VALUES ('p1', 'DEVELOPMENT', 2)`).run()).toThrow(/UNIQUE/);
      expect(pool.db.pragma("foreign_keys", { simple: true })).toBe(1);
      expect(pool.db.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'baselines__rebuild'`).get()).toBeUndefined();
      expect(upgradeSqliteSchema(pool.db)).toEqual([]);
    } finally {
      await pool.end();
    }
  });

  it("빈 파일은 건드리지 않는다(init_sqlite.js가 만든다)", () => {
    const db = new Database(":memory:");
    expect(upgradeSqliteSchema(db)).toEqual([]);
    expect(db.prepare(`SELECT count(*) AS n FROM sqlite_master`).get()).toEqual({ n: 0 });
    db.close();
  });
});
