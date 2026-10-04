import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";

const root = path.join(__dirname, "..");

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv) {
  const r = spawnSync(cmd, args, { cwd: root, env: { ...process.env, ...env }, encoding: "utf-8" });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} 실패:\n${r.stdout}\n${r.stderr}`);
}

export function setup() {
  const dbPath = process.env.AUTODOCSGEN_TEST_DB!;
  run("node", ["scripts/init_sqlite.js", dbPath], {});
  run("node", ["-r", "ts-node/register/transpile-only", "src/seed.ts"], { DB_DRIVER: "sqlite", SQLITE_PATH: dbPath });
}

export function teardown() {
  const dbPath = process.env.AUTODOCSGEN_TEST_DB;
  if (dbPath && fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
  const uploads = process.env.AUTODOCSGEN_TEST_UPLOADS;
  if (uploads) fs.rmSync(uploads, { recursive: true, force: true });
}
