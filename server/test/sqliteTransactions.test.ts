import { describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { SqlitePool } from "../src/db-sqlite";

// SQLite 어댑터: 트랜잭션은 한 번에 하나만 열린다(다른 요청의 BEGIN이 열린 트랜잭션 안에서 실패하지 않게).
describe("SQLite 트랜잭션 직렬화", () => {
  it("두 트랜잭션이 겹쳐도 차례로 실행되고 둘 다 커밋된다", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sqlite-tx-"));
    const pool = new SqlitePool(path.join(dir, "t.db"));
    try {
      await pool.query("CREATE TABLE IF NOT EXISTS tx_probe (v TEXT)");
      const run = async (v: string, pause: number) => {
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          await client.query("INSERT INTO tx_probe (v) VALUES ($1)", [v]);
          await new Promise((r) => setTimeout(r, pause)); // 이 사이에 다른 요청이 끼어든다
          await client.query("COMMIT");
        } catch (err) {
          await client.query("ROLLBACK");
          throw err;
        } finally {
          client.release();
        }
      };
      await Promise.all([run("a", 30), run("b", 0), pool.query("SELECT 1")]);
      const rows = (await pool.query("SELECT v FROM tx_probe ORDER BY v")).rows.map((r) => r.v);
      expect(rows).toEqual(["a", "b"]);
    } finally {
      await pool.end();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
