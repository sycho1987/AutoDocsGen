// E2E용 서버: 임시 SQLite DB를 만들고(스키마 + 시드) web/dist를 함께 서빙하는 서버를 띄운다.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverDir = path.resolve(here, "..", "..", "server");
const webDist = path.resolve(here, "..", "dist");
const port = process.env.E2E_PORT ?? "3101";
const dbPath = path.join(os.tmpdir(), `autodocsgen-e2e-${process.pid}.sqlite3`);
const uploadDir = path.join(os.tmpdir(), `autodocsgen-e2e-uploads-${process.pid}`);

function must(cmd, args, env = {}) {
  const r = spawnSync(cmd, args, { cwd: serverDir, env: { ...process.env, ...env }, encoding: "utf-8" });
  if (r.status !== 0) {
    console.error(r.stdout, r.stderr);
    process.exit(1);
  }
}

if (!fs.existsSync(path.join(serverDir, "dist", "app.js"))) {
  console.error("server/dist가 없습니다. `npm --prefix ../server run build`를 먼저 실행하세요.");
  process.exit(1);
}
if (!fs.existsSync(path.join(webDist, "index.html"))) {
  console.error("web/dist가 없습니다. `npm run build`를 먼저 실행하세요.");
  process.exit(1);
}

must("node", ["scripts/init_sqlite.js", dbPath]);
must("node", ["-r", "ts-node/register/transpile-only", "src/seed.ts"], { DB_DRIVER: "sqlite", SQLITE_PATH: dbPath });

const child = spawn("node", ["dist/app.js"], {
  cwd: serverDir,
  stdio: "inherit",
  env: {
    ...process.env,
    DB_DRIVER: "sqlite",
    SQLITE_PATH: dbPath,
    UPLOAD_DIR: uploadDir,
    WEB_DIST_DIR: webDist,
    PORT: port,
    JWT_SECRET: "e2e-secret",
    CORS_ORIGIN: `http://localhost:${port}`,
  },
});

function shutdown() {
  child.kill("SIGTERM");
  try { fs.unlinkSync(dbPath); } catch {}
  try { fs.rmSync(uploadDir, { recursive: true, force: true }); } catch {}
}
process.on("SIGTERM", () => { shutdown(); process.exit(0); });
process.on("SIGINT", () => { shutdown(); process.exit(0); });
child.on("exit", (code) => { try { fs.unlinkSync(dbPath); } catch {} process.exit(code ?? 0); });
