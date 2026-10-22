import { spawn, spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { describe, expect, it } from "vitest";
import { CHROME_PATH } from "../src/services/chrome";

// 서버 프로세스는 종료 신호(SIGTERM)를 받으면 끝나야 한다.
// puppeteer가 렌더링용 Chrome을 띄울 때 자기 SIGTERM 처리기를 달아 Node의 기본 종료가 막히던 문제의 회귀 시험이다
// (Windows 설치판 빌드에서 데모용 임시 서버가 끝나지 않아 발견). Windows는 신호가 없어 이 시험을 건너뛴다.
const serverDir = path.join(__dirname, "..");

describe.skipIf(!CHROME_PATH || process.platform === "win32")("서버 종료", () => {
  it("렌더링용 Chrome을 띄운 뒤에도 SIGTERM을 받으면 5초 안에 끝난다", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "autodocsgen-shutdown-"));
    const env = { ...process.env, DB_DRIVER: "sqlite", SQLITE_PATH: path.join(dir, "db.sqlite3"), UPLOAD_DIR: path.join(dir, "uploads") };
    expect(spawnSync("node", ["scripts/init_sqlite.js", env.SQLITE_PATH], { cwd: serverDir, env }).status).toBe(0);
    expect(spawnSync("node", ["-r", "ts-node/register/transpile-only", "src/seed.ts"], { cwd: serverDir, env }).status).toBe(0);
    const port = String(3300 + Math.floor(Math.random() * 200));
    const base = `http://127.0.0.1:${port}`;
    const server = spawn("node", ["-r", "ts-node/register/transpile-only", "src/app.ts"], {
      cwd: serverDir,
      env: { ...env, PORT: port, HOST: "127.0.0.1", JWT_SECRET: "shutdown-test-secret-0123456789abcdef", CORS_ORIGIN: base },
      stdio: "ignore",
    });
    const exited = new Promise<number | null>((resolve) => server.once("exit", (code) => resolve(code)));
    try {
      for (let i = 0; i < 120; i++) {
        if (await fetch(`${base}/health`).then((r) => r.ok).catch(() => false)) break;
        await new Promise((r) => setTimeout(r, 250));
      }
      // 양식 예시 도식을 PNG로 받아 서버 안에서 렌더링용 Chrome이 뜨게 한다.
      const login = await (await fetch(`${base}/api/v1/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "dev@autodocsgen.local", password: "dev1234" }) })).json();
      const H = { authorization: `Bearer ${login.accessToken}`, "content-type": "application/json" };
      const project = await (await fetch(`${base}/api/v1/projects`, { method: "POST", headers: H, body: JSON.stringify({ name: "종료 시험" }) })).json();
      await fetch(`${base}/api/v1/projects/${project.id}/documents`, { method: "PUT", headers: H, body: JSON.stringify([{ documentTypeCode: "SDD", status: "PLANNED" }]) });
      const list = (await (await fetch(`${base}/api/v1/projects/${project.id}/diagrams`, { headers: H })).json()) as { blockId: string }[];
      const png = await fetch(`${base}/api/v1/blocks/${list[0].blockId}/diagram-image?format=png`, { headers: H });
      expect(png.status).toBe(200);

      server.kill("SIGTERM");
      const code = await Promise.race([exited, new Promise<"timeout">((r) => setTimeout(() => r("timeout"), 5000))]);
      expect(code).not.toBe("timeout");
    } finally {
      if (server.exitCode === null) server.kill("SIGKILL");
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
