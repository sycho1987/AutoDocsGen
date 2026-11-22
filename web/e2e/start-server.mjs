// E2E용 서버: 임시 DB(E2E_DB=pg|sqlite)를 만들고(스키마 + 시드) web/dist를 함께 서빙하는 서버를 띄운다.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverDir = path.resolve(here, "..", "..", "server");
const webDist = path.resolve(here, "..", "dist");
const port = process.env.E2E_PORT ?? "3101";
const kind = process.env.E2E_DB === "sqlite" ? "sqlite" : "pg";
const dbName = `autodocsgen_e2e_${kind}_${process.pid}`;
const uploadDir = path.join(os.tmpdir(), `autodocsgen-e2e-uploads-${process.pid}`);

function must(cmd, args, env = {}) {
  const r = spawnSync(cmd, args, { cwd: serverDir, env: { ...process.env, ...env }, encoding: "utf-8" });
  if (r.status !== 0) {
    console.error(r.stdout, r.stderr);
    process.exit(1);
  }
  return r.stdout;
}

if (!fs.existsSync(path.join(serverDir, "dist", "app.js"))) {
  console.error("server/dist가 없습니다. `npm --prefix ../server run build`를 먼저 실행하세요.");
  process.exit(1);
}
if (!fs.existsSync(path.join(webDist, "index.html"))) {
  console.error("web/dist가 없습니다. `npm run build`를 먼저 실행하세요.");
  process.exit(1);
}

must("node", ["scripts/test_db.js", "sweep"]); // Playwright는 서버를 강제 종료하므로 이전 실행의 임시 DB는 여기서 정리한다
const dbEnv = JSON.parse(must("node", ["scripts/test_db.js", "create", kind, dbName]));
const dropDb = () => spawnSync("node", ["scripts/test_db.js", "drop", kind, dbName], { cwd: serverDir });

const child = spawn("node", ["dist/app.js"], {
  cwd: serverDir,
  stdio: "inherit",
  env: {
    ...process.env,
    ...dbEnv,
    UPLOAD_DIR: uploadDir,
    WEB_DIST_DIR: webDist,
    PORT: port,
    JWT_SECRET: "e2e-secret",
    CORS_ORIGIN: `http://localhost:${port}`,
  },
});

function shutdown() {
  child.kill("SIGTERM");
  dropDb();
  try { fs.rmSync(uploadDir, { recursive: true, force: true }); } catch {}
}
process.on("SIGTERM", () => { shutdown(); process.exit(0); });
process.on("SIGINT", () => { shutdown(); process.exit(0); });
child.on("exit", (code) => { dropDb(); process.exit(code ?? 0); });
