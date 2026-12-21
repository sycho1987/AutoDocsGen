import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

// PostgreSQL(db/schema.sql, 메인)과 SQLite(db/schema.sqlite.sql, Windows 설치판용)의 구조가 같은지 확인한다.
// 표·칸·인덱스·트리거 이름과, PostgreSQL 열거형(ENUM)과 SQLite CHECK (… IN (…))의 허용 값을 비교한다.
// 한쪽에만 칸을 더하면 이 시험이 실패한다. 칸 형식(UUID↔TEXT 등)은 DB마다 달라서 비교하지 않는다.
const read = (f: string) => fs.readFileSync(path.join(__dirname, "..", "..", "db", f), "utf-8").replace(/--[^\n]*/g, "");
const pg = read("schema.sql");
const lite = read("schema.sqlite.sql");

const CONSTRAINT_WORDS = new Set(["PRIMARY", "UNIQUE", "CHECK", "FOREIGN", "CONSTRAINT"]);

/** 표 이름 → { 칸 이름 → 칸 정의 } */
function tables(sql: string): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  for (const m of sql.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?(\w+) \(([\s\S]*?)\n\);/g)) {
    const cols = new Map<string, string>();
    for (const line of m[2].split("\n")) {
      const t = line.trim();
      const name = /^(\w+)\s/.exec(t)?.[1];
      if (name && !CONSTRAINT_WORDS.has(name.toUpperCase())) cols.set(name, t);
    }
    out.set(m[1], cols);
  }
  return out;
}
const names = (sql: string, re: RegExp) => [...sql.matchAll(re)].map((m) => m[1]).sort();
const pgEnums = new Map([...pg.matchAll(/CREATE TYPE (\w+) AS ENUM \(([^)]*)\)/g)].map((m) => [m[1], m[2].match(/'[^']*'/g)!.join(",")]));

describe("PostgreSQL·SQLite 스키마 대조", () => {
  const P = tables(pg);
  const S = tables(lite);

  it("표와 칸이 같다", () => {
    expect([...S.keys()].sort()).toEqual([...P.keys()].sort());
    for (const [t, cols] of P) expect([...S.get(t)!.keys()].sort(), t).toEqual([...cols.keys()].sort());
  });

  it("인덱스와 updated_at 트리거가 같다", () => {
    const idx = /CREATE (?:UNIQUE )?INDEX (?:IF NOT EXISTS )?(\w+)/g;
    expect(names(lite, idx)).toEqual(names(pg, idx));
    const trg = /CREATE TRIGGER (\w+)/g;
    expect(names(lite, trg)).toEqual(names(pg, trg));
  });

  it("PostgreSQL 열거형 칸은 SQLite에서 같은 값만 받는 CHECK다", () => {
    let checked = 0;
    for (const [t, cols] of P) {
      for (const [c, def] of cols) {
        const type = /^\w+\s+(\w+)/.exec(def)![1];
        const values = pgEnums.get(type);
        if (!values) continue;
        const allowed = new RegExp(`CHECK \\(${c} IN \\(([^)]*)\\)\\)`).exec(S.get(t)!.get(c)!)?.[1].replace(/\s/g, "");
        expect(allowed, `${t}.${c}`).toBe(values);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(15);
  });
});
