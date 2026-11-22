import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";

const root = path.join(__dirname, "..");

function testDb(cmd: "create" | "drop" | "sweep") {
  const kind = process.env.AUTODOCSGEN_TEST_DB_KIND!;
  const name = process.env.AUTODOCSGEN_TEST_DB_NAME!;
  const r = spawnSync("node", ["scripts/test_db.js", cmd, ...(cmd === "sweep" ? [] : [kind, name])], { cwd: root, encoding: "utf-8" });
  if (r.status !== 0) throw new Error(`임시 ${kind} DB ${cmd} 실패:\n${r.stdout}\n${r.stderr}`);
}

export function setup() {
  testDb("sweep"); // 강제 종료된 이전 실행이 남긴 임시 DB
  testDb("create");
}

export function teardown() {
  testDb("drop");
  const uploads = process.env.AUTODOCSGEN_TEST_UPLOADS;
  if (uploads) fs.rmSync(uploads, { recursive: true, force: true });
}
