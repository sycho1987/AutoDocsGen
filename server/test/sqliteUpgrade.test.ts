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

  it("문서별 작성자 명단 표가 없던 파일은 표를 더하면서 최신 확정 버전의 명단을 옮기고, 승인 상태·예전 역할을 바꾼다", async () => {
    const file = oldFile();
    const db = new Database(file);
    db.function("gen_random_uuid", () => crypto.randomUUID());
    db.function("now", () => new Date().toISOString());
    db.exec(`DROP TABLE document_signers`);
    db.exec(`INSERT INTO organizations (id, name, org_type) VALUES ('o1', '기관', 'OTHER')`);
    db.exec(`INSERT INTO users (id, org_id, name, email, password_hash, role) VALUES ('u1', 'o1', '승인자', 'a@example.com', 'x', 'APPROVER')`);
    db.exec(`INSERT INTO document_type_templates (code, name_kr, name_en, default_target, standardization_required, display_order) VALUES ('SDD', 'SDD', 'SDD', 1, 1, 1)`);
    db.exec(`INSERT INTO project_documents (id, project_id, document_type_code, status) VALUES ('d1', 'p1', 'SDD', 'APPROVED')`);
    db.exec(`INSERT INTO document_versions (id, project_document_id, version_no, created_at) VALUES ('v1', 'd1', 'Ver 1.0', '2026-01-01T00:00:00Z'), ('v2', 'd1', 'Ver 1.1', '2026-02-01T00:00:00Z')`);
    db.exec(`INSERT INTO document_version_signers (document_version_id, role, name) VALUES ('v1', 'AUTHOR', '옛 작성자'), ('v2', 'AUTHOR', '새 작성자'), ('v2', 'APPROVER', '승인자')`);
    db.close();

    const pool = new SqlitePool(file);
    try {
      const signers = pool.db.prepare(`SELECT role, name FROM document_signers WHERE project_document_id = 'd1' ORDER BY role`).all();
      expect(signers).toEqual([{ role: "APPROVER", name: "승인자" }, { role: "AUTHOR", name: "새 작성자" }]);
      expect(pool.db.prepare(`SELECT status FROM project_documents WHERE id = 'd1'`).get()).toEqual({ status: "DRAFTING" });
      expect(pool.db.prepare(`SELECT role FROM users WHERE id = 'u1'`).get()).toEqual({ role: "REVIEWER" });
      expect(upgradeSqliteSchema(pool.db)).toEqual([]);
    } finally {
      await pool.end();
    }
  });

  it("외부 라이브러리가 디바이스에만 붙어 있던 파일은 프로젝트와 적용 디바이스를 채우고, 프로젝트를 알 수 없는 행은 지운다", async () => {
    const file = oldFile();
    const db = new Database(file);
    db.function("gen_random_uuid", () => crypto.randomUUID());
    db.function("now", () => new Date().toISOString());
    // 탑재 SW 목록 이전 모양: 라이브러리에 프로젝트 칸이 없고 디바이스 하나에만 붙는다
    db.exec(`DROP TABLE external_library_devices`);
    db.exec(`DROP TABLE external_libraries`);
    db.exec(`CREATE TABLE external_libraries (
      id TEXT PRIMARY KEY DEFAULT (gen_random_uuid()), device_id TEXT REFERENCES devices(id) ON DELETE SET NULL, name TEXT NOT NULL, version TEXT,
      library_type TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT (now()))`);
    db.exec(`INSERT INTO devices (id, project_id, name) VALUES ('DEV1', 'p1', '서버')`);
    db.exec(`INSERT INTO external_libraries (id, device_id, name, library_type) VALUES ('l1', 'DEV1', 'Qt', 'COMMERCIAL'), ('l2', NULL, '주인 없음', 'OTHER')`);
    db.close();

    const pool = new SqlitePool(file);
    try {
      expect(pool.db.prepare(`SELECT id, project_id AS p FROM external_libraries ORDER BY id`).all()).toEqual([{ id: "l1", p: "p1" }]);
      expect(pool.db.prepare(`SELECT library_id AS l, device_id AS d FROM external_library_devices`).all()).toEqual([{ l: "l1", d: "DEV1" }]);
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
  it("절 템플릿의 예전 UNIQUE(문서·장절번호)가 남은 파일은 표를 다시 만들어 2022-6호 서식의 같은 번호 절을 넣을 수 있게 한다(자료·id·참조 그대로)", async () => {
    const file = oldFile();
    const db = new Database(file);
    db.function("gen_random_uuid", () => crypto.randomUUID());
    db.function("now", () => new Date().toISOString());
    db.pragma("foreign_keys = OFF");
    // 적용 규정 이전 모양: manual_version 칸이 없고 (문서, 장절번호)가 유일하다
    db.exec(`DROP INDEX IF EXISTS section_templates_version_chapter_uq`);
    db.exec(`DROP TABLE section_templates`);
    db.exec(`CREATE TABLE section_templates (
      id TEXT PRIMARY KEY DEFAULT (gen_random_uuid()), document_type_code TEXT NOT NULL REFERENCES document_type_templates(code) ON DELETE CASCADE,
      parent_section_id TEXT REFERENCES section_templates(id) ON DELETE CASCADE, chapter_no TEXT NOT NULL, title TEXT NOT NULL, order_index INT NOT NULL DEFAULT 0,
      is_common_boilerplate BOOLEAN NOT NULL DEFAULT 0, removed_in_2024_revision BOOLEAN NOT NULL DEFAULT 0, default_block_type TEXT NOT NULL DEFAULT 'TEXT',
      guidance TEXT, requirement_level TEXT NOT NULL DEFAULT 'REQUIRED', na_allowed BOOLEAN NOT NULL DEFAULT 0, content_flexible BOOLEAN NOT NULL DEFAULT 0,
      content_lock TEXT NOT NULL DEFAULT 'NONE', rule_note TEXT, sample_content TEXT,
      UNIQUE (document_type_code, chapter_no))`);
    db.exec(`INSERT INTO document_type_templates (code, name_kr, name_en, default_target, standardization_required, display_order) VALUES ('SRS', 'SRS', 'SRS', 1, 1, 4)`);
    db.exec(`INSERT INTO section_templates (id, document_type_code, chapter_no, title) VALUES ('t1', 'SRS', '1', '개요'), ('t2', 'SRS', '1.1', '적용범위')`);
    db.exec(`UPDATE section_templates SET parent_section_id = 't1' WHERE id = 't2'`);
    db.exec(`INSERT INTO project_documents (id, project_id, document_type_code, status) VALUES ('d1', 'p1', 'SRS', 'PLANNED')`);
    db.exec(`INSERT INTO document_sections (id, project_document_id, template_section_id, chapter_no, title) VALUES ('s1', 'd1', 't2', '1.1', '적용범위')`);
    db.pragma("foreign_keys = ON");
    db.close();

    const pool = new SqlitePool(file);
    try {
      expect(pool.db.prepare(`SELECT id, manual_version AS v, parent_section_id AS p FROM section_templates ORDER BY id`).all()).toEqual([
        { id: "t1", v: "2024-12-26", p: null },
        { id: "t2", v: "2024-12-26", p: "t1" },
      ]);
      pool.db.exec(`INSERT INTO section_templates (manual_version, document_type_code, chapter_no, title) VALUES ('2022-12-02', 'SRS', '1.1', '적용범위')`);
      expect(() => pool.db.exec(`INSERT INTO section_templates (manual_version, document_type_code, chapter_no, title) VALUES ('2022-12-02', 'SRS', '1.1', '중복')`)).toThrow();
      expect(pool.db.prepare(`SELECT template_section_id AS t FROM document_sections WHERE id = 's1'`).get()).toEqual({ t: "t2" });
      expect(pool.db.pragma("foreign_key_check")).toEqual([]);
      expect(upgradeSqliteSchema(pool.db)).toEqual([]);
    } finally {
      await pool.end();
    }
  });
});
