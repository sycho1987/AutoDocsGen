// Windows 설치판용 SQLite 파일을 db/schema.sqlite.sql로 초기화한다.
// 사용법: node scripts/init_sqlite.js [sqlite 파일 경로]  (기본값: ./autodocsgen.sqlite3)
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const Database = require("better-sqlite3");

const filePath = process.argv[2] ?? path.join(__dirname, "..", "autodocsgen.sqlite3");
if (fs.existsSync(filePath)) fs.unlinkSync(filePath);

const db = new Database(filePath);
db.pragma("foreign_keys = ON");
db.function("gen_random_uuid", () => crypto.randomUUID());
db.function("now", () => new Date().toISOString());

const schemaPath = path.join(__dirname, "..", "..", "db", "schema.sqlite.sql");
const schema = fs.readFileSync(schemaPath, "utf-8");
db.exec(schema);
db.close();

console.log(`SQLite schema applied: ${filePath}`);
