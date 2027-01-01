// AutoDocsGen 설치판 런처. 설치 폴더의 node\node.exe로 실행한다(시작 메뉴 바로가기).
//   node launcher.js start [--no-browser]   서버를 창 없이 띄우고 브라우저를 연다(이미 떠 있으면 브라우저만)
//   node launcher.js stop                   서버를 끈다
//   node launcher.js reset-demo             서버를 끄고, 지금 데이터를 backup-날짜 폴더로 옮긴 뒤 설치 때의 데모 데이터로 되돌린다
//   node launcher.js status                 실행 여부와 주소·데이터 폴더를 보여 준다
//
// 데이터(DB·업로드·설정·로그)는 설치 폴더가 아니라 사용자 폴더에 둔다: %LOCALAPPDATA%\AutoDocsGen
// (AUTODOCSGEN_DATA로 바꿀 수 있다). 처음 실행할 때 설치 폴더의 demo\를 복사하고, 이후 실행·업데이트에서는 건드리지 않는다.
"use strict";
const { spawn } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");

const APP_DIR = path.resolve(__dirname, "..");
const IS_WIN = process.platform === "win32";
const DATA_DIR =
  process.env.AUTODOCSGEN_DATA ||
  (IS_WIN ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "AutoDocsGen") : path.join(os.homedir(), ".local", "share", "AutoDocsGen"));
const DB_FILE = path.join(DATA_DIR, "autodocsgen.sqlite3");
const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
// 일반보고서 서식(내부 규정이라 설치 파일에 없다). 업데이트 때 설치 폴더는 지워지므로 데이터 폴더에서 읽는다.
const REPORT_FORM_DIR = path.join(DATA_DIR, "report-form");
const CONFIG_FILE = path.join(DATA_DIR, "config.json");
const PID_FILE = path.join(DATA_DIR, "server.pid");
const LOG_DIR = path.join(DATA_DIR, "logs");
const LOG_FILE = path.join(LOG_DIR, "server.log");
const LOG_MAX_BYTES = 5 * 1024 * 1024;

function appVersion() {
  try {
    return fs.readFileSync(path.join(APP_DIR, "VERSION"), "utf-8").trim();
  } catch {
    return "dev";
  }
}

/** 설정(포트·JWT 비밀키)을 읽고, 없으면 만든다. 비밀키는 설치마다 임의로 만들어 설치 파일에 들어 있지 않다. */
function loadConfig() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  let cfg = {};
  try {
    cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf-8"));
  } catch {
    // 처음 실행
  }
  let changed = false;
  if (!Number.isInteger(cfg.port) || cfg.port < 1 || cfg.port > 65535) {
    cfg.port = 3001;
    changed = true;
  }
  if (typeof cfg.jwtSecret !== "string" || cfg.jwtSecret.length < 32) {
    cfg.jwtSecret = crypto.randomBytes(48).toString("hex");
    changed = true;
  }
  if (changed) fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  return cfg;
}

/** 데이터가 없으면 설치 때의 데모 데이터(설치한 버전으로 만든 데모 프로젝트 "해안감시체계 시연")를 복사한다. */
function ensureData() {
  if (fs.existsSync(DB_FILE)) return false;
  const demo = path.join(APP_DIR, "demo");
  if (!fs.existsSync(path.join(demo, "autodocsgen.sqlite3"))) throw new Error(`데모 데이터가 없습니다: ${demo}`);
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.copyFileSync(path.join(demo, "autodocsgen.sqlite3"), DB_FILE);
  if (fs.existsSync(path.join(demo, "uploads"))) fs.cpSync(path.join(demo, "uploads"), UPLOAD_DIR, { recursive: true });
  fs.writeFileSync(path.join(DATA_DIR, "data-version.txt"), `${appVersion()}\n`);
  return true;
}

function readPid() {
  try {
    const pid = Number(fs.readFileSync(PID_FILE, "utf-8").trim());
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function health(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port, path: "/health", timeout: 2000 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function waitHealthy(port, ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await health(port)) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

function openBrowser(url) {
  const cmd = IS_WIN ? "cmd" : process.platform === "darwin" ? "open" : "xdg-open";
  const cmdArgs = IS_WIN ? ["/c", "start", "", url] : [url];
  try {
    spawn(cmd, cmdArgs, { detached: true, stdio: "ignore", windowsHide: true }).unref();
  } catch {
    console.log(`브라우저에서 여세요: ${url}`);
  }
}

/** 오류를 사용자에게 보이게 한다(바로가기는 창이 최소화되어 있으므로 로그를 메모장으로 연다). */
function showProblem(message) {
  fs.mkdirSync(LOG_DIR, { recursive: true });
  fs.appendFileSync(LOG_FILE, `\n[${new Date().toISOString()}] 런처: ${message}\n`);
  console.error(message);
  if (IS_WIN && !process.argv.includes("--no-browser")) spawn("notepad.exe", [LOG_FILE], { detached: true, stdio: "ignore" }).unref();
}

async function start() {
  const cfg = loadConfig();
  const url = `http://localhost:${cfg.port}`;
  const noBrowser = process.argv.includes("--no-browser");
  const pid = readPid();
  if (pid && isAlive(pid) && (await health(cfg.port))) {
    console.log(`이미 실행 중입니다: ${url}`);
    if (!noBrowser) openBrowser(url);
    return;
  }
  if (await health(cfg.port)) {
    showProblem(`포트 ${cfg.port}을(를) 다른 프로그램이 쓰고 있습니다. ${CONFIG_FILE}의 port를 바꾼 뒤 다시 시작하세요.`);
    process.exitCode = 1;
    return;
  }
  const firstRun = ensureData();
  fs.mkdirSync(LOG_DIR, { recursive: true });
  try {
    if (fs.statSync(LOG_FILE).size > LOG_MAX_BYTES) fs.renameSync(LOG_FILE, `${LOG_FILE}.1`);
  } catch {
    // 로그가 아직 없다
  }
  const out = fs.openSync(LOG_FILE, "a");
  fs.writeSync(out, `\n[${new Date().toISOString()}] AutoDocsGen ${appVersion()} 시작 (데이터 ${DATA_DIR})\n`);
  const child = spawn(process.execPath, [path.join(APP_DIR, "server", "dist", "app.js")], {
    cwd: path.join(APP_DIR, "server"),
    detached: true,
    windowsHide: true,
    stdio: ["ignore", out, out],
    env: {
      ...process.env,
      NODE_ENV: "production",
      JWT_SECRET: cfg.jwtSecret,
      DB_DRIVER: "sqlite",
      SQLITE_PATH: DB_FILE,
      UPLOAD_DIR,
      REPORT_FORM_DIR,
      WEB_DIST_DIR: path.join(APP_DIR, "web", "dist"),
      PORT: String(cfg.port),
      HOST: "127.0.0.1", // 이 PC에서만 접속(다른 PC에 열지 않는다)
      CORS_ORIGIN: `${url},http://127.0.0.1:${cfg.port}`,
    },
  });
  fs.writeFileSync(PID_FILE, String(child.pid));
  child.unref();
  if (!(await waitHealthy(cfg.port, 60_000))) {
    showProblem(`서버가 60초 안에 뜨지 않았습니다. 로그를 확인하세요: ${LOG_FILE}`);
    process.exitCode = 1;
    return;
  }
  console.log(`AutoDocsGen ${appVersion()}: ${url}${firstRun ? " (데모 데이터로 처음 시작)" : ""}`);
  if (!noBrowser) openBrowser(url);
}

async function stop() {
  const pid = readPid();
  if (pid && isAlive(pid)) {
    process.kill(pid);
    const until = Date.now() + 10_000;
    while (isAlive(pid) && Date.now() < until) await new Promise((r) => setTimeout(r, 200));
    console.log("AutoDocsGen 서버를 껐습니다.");
  } else {
    console.log("실행 중인 AutoDocsGen 서버가 없습니다.");
  }
  fs.rmSync(PID_FILE, { force: true });
}

async function resetDemo() {
  await stop();
  if (fs.existsSync(DB_FILE)) {
    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
    const backup = path.join(DATA_DIR, `backup-${stamp}`);
    fs.mkdirSync(backup, { recursive: true });
    for (const name of ["autodocsgen.sqlite3", "autodocsgen.sqlite3-wal", "autodocsgen.sqlite3-shm", "uploads", "data-version.txt"]) {
      const p = path.join(DATA_DIR, name);
      if (fs.existsSync(p)) fs.renameSync(p, path.join(backup, name));
    }
    console.log(`지금 데이터를 옮겨 두었습니다: ${backup}`);
  }
  ensureData();
  console.log("설치 때의 데모 데이터로 되돌렸습니다. 다시 시작하세요.");
}

async function status() {
  const cfg = loadConfig();
  const pid = readPid();
  const up = await health(cfg.port);
  console.log(`버전 ${appVersion()} · ${up ? "실행 중" : "꺼짐"} · http://localhost:${cfg.port} · 데이터 ${DATA_DIR}${pid ? ` · pid ${pid}` : ""}`);
}

const commands = { start, stop, "reset-demo": resetDemo, status };
const cmd = process.argv[2] || "start";
if (!commands[cmd]) {
  console.error(`사용법: node launcher.js [${Object.keys(commands).join("|")}]`);
  process.exit(2);
}
commands[cmd]().catch((err) => {
  showProblem(err && err.stack ? err.stack : String(err));
  process.exitCode = 1;
});
