// Windows 설치 파일(Inno Setup)을 만든다. GitHub Actions(windows-latest)에서 돌리는 것을 기준으로 한다.
//   node packaging/windows/build.mjs                 전체: 빌드 → 데모 DB → 스테이징 → Node 번들 → 설치 파일
//   node packaging/windows/build.mjs --stage-only    설치 파일을 만들지 않고 스테이징까지(다른 OS에서 점검할 때)
//   --skip-install   npm ci를 건너뛴다(이미 설치했을 때)
// 결과: packaging/windows/out/AutoDocsGen-Setup-<버전>.exe, 스테이징은 out/stage/app
//
// 주의
//  - better-sqlite3는 네이티브 모듈이라 실행하는 Node와 같은 ABI로 받는다. 그래서 빌드 Node 버전은 번들 Node(NODE_VERSION)와 같아야 한다.
//  - 번들 Node는 공식 배포본을 받아 아래 고정 SHA-256과 대조한다(다르면 중단).
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

export const NODE_VERSION = "v24.22.1";
const NODE_ZIP = `node-${NODE_VERSION}-win-x64.zip`;
const NODE_ZIP_SHA256 = "d2046d28c2c3dcd211ac5145c0bf30e2047ef9dfb306693c8c6e2eccd8b95fa5";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const serverDir = path.join(root, "server");
const webDir = path.join(root, "web");
const outDir = path.join(here, "out");
const stageDir = path.join(outDir, "stage", "app");
const args = new Set(process.argv.slice(2));
const stageOnly = args.has("--stage-only");
const isWin = process.platform === "win32";
const npm = isWin ? "npm.cmd" : "npm";

function log(msg) {
  console.log(`[build] ${msg}`);
}

function run(cmd, cmdArgs, opts = {}) {
  log(`${cmd} ${cmdArgs.join(" ")}${opts.cwd ? `  (${path.relative(root, opts.cwd) || "."})` : ""}`);
  const r = spawnSync(cmd, cmdArgs, { stdio: "inherit", shell: isWin && cmd.endsWith(".cmd"), ...opts, env: { ...process.env, ...opts.env } });
  if (r.status !== 0) throw new Error(`${cmd} ${cmdArgs.join(" ")} 실패(${r.status})`);
}

function copyDir(src, dest, filter = () => true) {
  fs.cpSync(src, dest, { recursive: true, filter });
}

/** 설치 파일 버전: server/package.json의 버전 + 빌드 번호(GitHub Actions 실행 번호, 없으면 0). Inno Setup의 숫자 버전 형식에 맞춘다. */
function appVersion() {
  const base = JSON.parse(fs.readFileSync(path.join(serverDir, "package.json"), "utf-8")).version;
  return `${base}.${process.env.GITHUB_RUN_NUMBER ?? "0"}`;
}

async function waitForHealth(url, ms = 60_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // 아직 뜨는 중
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`서버가 ${ms / 1000}초 안에 뜨지 않았습니다: ${url}`);
}

/** 1) 의존성 설치와 빌드 */
function buildAll() {
  if (process.version !== NODE_VERSION) {
    const msg = `빌드 Node(${process.version})가 번들 Node(${NODE_VERSION})와 다릅니다. better-sqlite3 바이너리가 맞지 않을 수 있습니다.`;
    if (!stageOnly) throw new Error(msg);
    log(`경고: ${msg}`);
  }
  if (!args.has("--skip-install")) {
    run(npm, ["ci", "--no-audit", "--no-fund"], { cwd: serverDir });
    run(npm, ["ci", "--no-audit", "--no-fund"], { cwd: webDir, env: { PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: "1" } });
  }
  run(npm, ["run", "build"], { cwd: serverDir });
  run(npm, ["run", "build"], { cwd: webDir });
}

/** 2) 지금 버전의 데모 데이터: 빈 DB → 시드 → 서버를 잠깐 띄워 "산출물 검증용" 프로젝트를 만든다(도식 렌더링에 Chrome/Edge 필요). */
async function buildDemoData(demoDir) {
  fs.rmSync(demoDir, { recursive: true, force: true });
  fs.mkdirSync(demoDir, { recursive: true });
  const dbPath = path.join(demoDir, "autodocsgen.sqlite3");
  const uploadDir = path.join(demoDir, "uploads");
  const env = { DB_DRIVER: "sqlite", SQLITE_PATH: dbPath, UPLOAD_DIR: uploadDir };
  run("node", ["scripts/init_sqlite.js", dbPath], { cwd: serverDir });
  run("node", ["-r", "ts-node/register/transpile-only", "src/seed.ts"], { cwd: serverDir, env });

  const port = String(3190 + Math.floor(Math.random() * 20));
  const base = `http://127.0.0.1:${port}`;
  log(`데모용 임시 서버: ${base}`);
  const server = spawn("node", ["dist/app.js"], {
    cwd: serverDir,
    stdio: "inherit",
    env: { ...process.env, ...env, PORT: port, JWT_SECRET: crypto.randomBytes(32).toString("hex"), CORS_ORIGIN: base },
  });
  try {
    await waitForHealth(`${base}/health`);
    run("node", ["-r", "ts-node/register/transpile-only", "scripts/seed_demo_project.ts"], { cwd: serverDir, env: { API_BASE: base } });
  } finally {
    server.kill();
    await new Promise((r) => server.once("exit", r));
  }
  // 내보내기 결과·임시 파일은 넣지 않는다(그림 등 업로드한 자산만 남긴다).
  for (const d of ["exports", "tmp"]) fs.rmSync(path.join(uploadDir, d), { recursive: true, force: true });
  for (const f of ["autodocsgen.sqlite3-wal", "autodocsgen.sqlite3-shm"]) fs.rmSync(path.join(demoDir, f), { force: true });
}

/** 3) 설치될 파일을 모은다: 서버(dist·assets·운영 의존성), 웹(dist), 런처, 데모 데이터 */
function stageFiles() {
  fs.rmSync(path.join(outDir, "stage"), { recursive: true, force: true });
  fs.mkdirSync(stageDir, { recursive: true });
  const s = path.join(stageDir, "server");
  copyDir(path.join(serverDir, "dist"), path.join(s, "dist"));
  copyDir(path.join(serverDir, "assets"), path.join(s, "assets"));
  for (const f of ["package.json", "package-lock.json"]) fs.copyFileSync(path.join(serverDir, f), path.join(s, f));
  run(npm, ["ci", "--omit=dev", "--no-audit", "--no-fund"], { cwd: s });
  copyDir(path.join(webDir, "dist"), path.join(stageDir, "web", "dist"));
  copyDir(path.join(here, "launcher"), path.join(stageDir, "launcher"));
  fs.writeFileSync(path.join(stageDir, "VERSION"), `${appVersion()}\n`);
}

/** 4) 공식 Node(Windows x64)를 받아 SHA-256을 확인하고 node.exe와 라이선스만 넣는다. */
async function bundleNode() {
  const cache = path.join(outDir, "cache");
  fs.mkdirSync(cache, { recursive: true });
  const zipPath = path.join(cache, NODE_ZIP);
  if (!fs.existsSync(zipPath)) {
    const url = `https://nodejs.org/dist/${NODE_VERSION}/${NODE_ZIP}`;
    log(`내려받기: ${url}`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Node 내려받기 실패(${res.status})`);
    fs.writeFileSync(zipPath, Buffer.from(await res.arrayBuffer()));
  }
  const data = fs.readFileSync(zipPath);
  const sha = crypto.createHash("sha256").update(data).digest("hex");
  if (sha !== NODE_ZIP_SHA256) {
    fs.rmSync(zipPath, { force: true });
    throw new Error(`Node 배포본의 SHA-256이 다릅니다: ${sha}`);
  }
  // zip 해제는 저장소에 이미 있는 jszip으로 한다(운영체제의 압축 도구에 기대지 않는다).
  const JSZip = createRequire(path.join(serverDir, "package.json"))("jszip");
  const zip = await JSZip.loadAsync(data);
  const prefix = `node-${NODE_VERSION}-win-x64/`;
  const nodeDir = path.join(stageDir, "node");
  fs.mkdirSync(nodeDir, { recursive: true });
  for (const name of ["node.exe", "LICENSE"]) {
    const entry = zip.file(prefix + name);
    if (!entry) throw new Error(`Node 배포본에 ${name}이 없습니다.`);
    fs.writeFileSync(path.join(nodeDir, name), await entry.async("nodebuffer"));
  }
  log(`번들 Node ${NODE_VERSION} (SHA-256 확인)`);
}

/** 5) Inno Setup으로 설치 파일을 만든다. */
function compileInstaller() {
  const candidates = [
    process.env.ISCC_PATH,
    "C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe",
    "C:\\Program Files\\Inno Setup 6\\ISCC.exe",
    path.join(os.homedir(), "AppData", "Local", "Programs", "Inno Setup 6", "ISCC.exe"),
  ].filter(Boolean);
  const iscc = candidates.find((p) => fs.existsSync(p));
  if (!iscc) throw new Error("Inno Setup(ISCC.exe)을 찾을 수 없습니다. ISCC_PATH로 지정하세요.");
  run(iscc, [`/DAppVersion=${appVersion()}`, `/DStageDir=${stageDir}`, `/O${outDir}`, path.join(here, "AutoDocsGen.iss")]);
}

async function main() {
  if (!isWin && !stageOnly) throw new Error("설치 파일은 Windows에서만 만들 수 있습니다(--stage-only로 스테이징만 점검할 수 있음).");
  buildAll();
  stageFiles();
  await buildDemoData(path.join(stageDir, "demo"));
  await bundleNode();
  if (stageOnly) {
    log(`스테이징 완료: ${stageDir}`);
    return;
  }
  compileInstaller();
  log(`설치 파일: ${path.join(outDir, `AutoDocsGen-Setup-${appVersion()}.exe`)}`);
}

main().catch((err) => {
  console.error(`[build] 실패: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
