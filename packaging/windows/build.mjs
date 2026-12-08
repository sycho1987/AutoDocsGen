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

// 한글 문서 가져오기에 쓰는 rhwp 명령줄 도구(MIT). server/scripts/install_rhwp.sh의 기본 버전과 맞춘다.
// 서버는 server/tools/rhwp-<버전>/rhwp/rhwp.exe를 자동으로 찾는다(services/rhwp.ts의 findRhwp).
export const RHWP_VERSION = "v0.8.7";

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
  // tsc는 지난 빌드의 파일(지운 소스의 .js)을 남기므로 서버 빌드 폴더를 비우고 빌드한다(웹은 vite가 비운다).
  fs.rmSync(path.join(serverDir, "dist"), { recursive: true, force: true });
  run(npm, ["run", "build"], { cwd: serverDir });
  run(npm, ["run", "build"], { cwd: webDir });
}

/** 2) 지금 버전의 데모 데이터: 빈 DB → 시드 → 서버를 잠깐 띄워 데모 프로젝트("해안감시체계 시연", server/src/demo/demoProject.ts)를 만든다(도식 렌더링에 Chrome/Edge 필요). */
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
  // 서버가 SQLite 파일을 열 때 이 스키마와 비교해 빠진 표·칸을 더한다(sqliteUpgrade.ts: server/dist 기준 ../../db). 업데이트 설치 후 기존 데이터에 필요하다.
  fs.mkdirSync(path.join(stageDir, "db"), { recursive: true });
  fs.copyFileSync(path.join(root, "db", "schema.sqlite.sql"), path.join(stageDir, "db", "schema.sqlite.sql"));
  for (const f of ["package.json", "package-lock.json"]) fs.copyFileSync(path.join(serverDir, f), path.join(s, f));
  // 서버가 따로 실행하는 스크립트(services/sourceText.ts: server/dist 기준 ../../scripts/pdf_text.mjs — 원문 PDF 읽기)
  fs.mkdirSync(path.join(s, "scripts"), { recursive: true });
  for (const f of ["pdf_text.mjs"]) fs.copyFileSync(path.join(serverDir, "scripts", f), path.join(s, "scripts", f));
  run(npm, ["ci", "--omit=dev", "--no-audit", "--no-fund"], { cwd: s });
  copyDir(path.join(webDir, "dist"), path.join(stageDir, "web", "dist"));
  copyDir(path.join(here, "launcher"), path.join(stageDir, "launcher"));
  // 바로 가기·설치 파일·제거 목록의 아이콘(국방과학연구소 엠블럼, make_icon.py로 만든다)
  fs.copyFileSync(path.join(here, "assets", "AutoDocsGen.ico"), path.join(stageDir, "AutoDocsGen.ico"));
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

/**
 * 4-1) rhwp(Windows x64)를 릴리스에서 받아 릴리스의 SHA256SUMS.txt와 대조하고 rhwp.exe와 라이선스를 넣는다.
 * GitHub CLI(gh)로 받는다(GitHub Actions에는 설치되어 있고 GH_TOKEN이 필요). RHWP_WIN_ZIP에 미리 받은 zip 경로를 주면 그것을 쓴다.
 * 없으면 설치판에서 한글 문서 가져오기만 안내 문구가 나오므로, 설치 파일을 만들 때는 반드시 넣는다(--stage-only에서는 건너뛸 수 있다).
 */
async function bundleRhwp() {
  const cache = path.join(outDir, "cache", `rhwp-${RHWP_VERSION}`);
  fs.mkdirSync(cache, { recursive: true });
  let zipPath = process.env.RHWP_WIN_ZIP;
  if (!zipPath) {
    const pattern = `rhwp-${RHWP_VERSION}-windows-*.zip`;
    const r = spawnSync("gh", ["release", "download", RHWP_VERSION, "-R", "edwardkim/rhwp", "-p", pattern, "-p", "SHA256SUMS.txt", "-D", cache, "--clobber"], { stdio: "inherit" });
    if (r.status !== 0) {
      if (stageOnly) {
        log("rhwp를 받지 못해 건너뜁니다(--stage-only). 설치 파일에는 반드시 넣어야 합니다.");
        return;
      }
      throw new Error("rhwp 릴리스를 받지 못했습니다(gh와 GH_TOKEN 확인, 또는 RHWP_WIN_ZIP 지정).");
    }
    const zips = fs.readdirSync(cache).filter((n) => /^rhwp-.*windows.*\.zip$/i.test(n) && /x86_64|x64|amd64/i.test(n));
    if (zips.length !== 1) throw new Error(`rhwp Windows x64 zip을 하나로 정할 수 없습니다: ${zips.join(", ") || "없음"}`);
    zipPath = path.join(cache, zips[0]);
    const sums = fs.readFileSync(path.join(cache, "SHA256SUMS.txt"), "utf-8");
    const expected = sums.split(/\r?\n/).map((l) => l.trim().split(/\s+/)).find((p) => p[1]?.replace(/^\*/, "") === zips[0])?.[0];
    const actual = crypto.createHash("sha256").update(fs.readFileSync(zipPath)).digest("hex");
    if (!expected || expected.toLowerCase() !== actual) throw new Error(`rhwp 배포본의 SHA-256이 맞지 않습니다(기대 ${expected ?? "없음"}, 실제 ${actual}).`);
  }
  const JSZip = createRequire(path.join(serverDir, "package.json"))("jszip");
  const zip = await JSZip.loadAsync(fs.readFileSync(zipPath));
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
  const exe = names.filter((n) => /(^|\/)rhwp\.exe$/i.test(n));
  if (exe.length !== 1) throw new Error(`rhwp zip에서 rhwp.exe를 하나로 정할 수 없습니다: ${exe.join(", ") || "없음"}`);
  const dest = path.join(stageDir, "server", "tools", `rhwp-${RHWP_VERSION}`, "rhwp");
  fs.mkdirSync(dest, { recursive: true });
  fs.writeFileSync(path.join(dest, "rhwp.exe"), await zip.file(exe[0]).async("nodebuffer"));
  for (const n of names.filter((n) => /(^|\/)(LICENSE|COPYING|NOTICE|THIRD_PARTY)[^/]*$/i.test(n))) fs.writeFileSync(path.join(dest, path.basename(n)), await zip.file(n).async("nodebuffer"));
  log(`번들 rhwp ${RHWP_VERSION} (${path.basename(zipPath)})`);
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
  await bundleRhwp();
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
