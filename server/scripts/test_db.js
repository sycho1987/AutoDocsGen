// 시험·e2e·매뉴얼 캡처가 쓰는 임시 DB를 만들고(스키마 + 시드) 지운다. 개발 DB는 건드리지 않는다.
// 사용법:
//   node scripts/test_db.js create pg|sqlite <이름>   → 서버에 줄 환경 변수를 JSON 한 줄로 출력
//   node scripts/test_db.js drop   pg|sqlite <이름>
//   node scripts/test_db.js sweep                      → 만든 프로세스가 끝났는데 남은 임시 DB·파일·업로드 폴더를 지운다
// 임시 DB 이름은 autodocsgen_<test|e2e|manual>_…_<프로세스 번호>다. 시험 도구가 강제 종료하면 drop이 불리지 않으므로 다음 실행이 sweep으로 정리한다.
// PostgreSQL은 관리자 연결(TEST_PG_ADMIN_URL, 기본 postgres://localhost:5432/postgres)로 <이름> DB를 만든다.
// 앱 계정에는 DB를 만들 권한이 없으므로 관리자 계정이 필요하다. SQLite는 운영체제 임시 폴더의 <이름>.sqlite3 파일이다.
const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { Client } = require("pg");

const serverDir = path.join(__dirname, "..");
const ADMIN_URL = process.env.TEST_PG_ADMIN_URL ?? "postgres://localhost:5432/postgres";

const [cmd, kind, name] = process.argv.slice(2);
const TEMP_NAME = /^autodocsgen_(?:test|e2e|manual)_(?:\w+_)?(\d+)$/;
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
};
async function sweep() {
  // 임시 폴더의 SQLite 파일(-wal·-shm 포함)과 업로드 폴더(autodocsgen-<test|e2e|manual>-uploads-<pid>)
  const TEMP_FILE = /^autodocsgen[-_](?:test|e2e|manual)[-_](?:[a-z]+[-_])?(\d+)(?:\.sqlite3(?:-wal|-shm)?)?$/;
  for (const f of fs.readdirSync(os.tmpdir())) {
    const pid = TEMP_FILE.exec(f)?.[1];
    if (pid && !alive(Number(pid))) fs.rmSync(path.join(os.tmpdir(), f), { recursive: true, force: true });
  }
  let rows = [];
  try {
    const c = new Client({ connectionString: ADMIN_URL });
    await c.connect();
    rows = (await c.query(`SELECT datname FROM pg_database WHERE datname LIKE 'autodocsgen\\_%'`)).rows;
    await c.end();
  } catch {
    return; // PostgreSQL이 없는 PC(SQLite만 쓰는 경우)
  }
  for (const { datname } of rows) {
    const pid = TEMP_NAME.exec(datname)?.[1];
    if (pid && !alive(Number(pid))) await admin(`DROP DATABASE IF EXISTS ${datname} WITH (FORCE)`);
  }
}

const dbUrl = () => {
  const u = new URL(ADMIN_URL);
  u.pathname = `/${name}`;
  return u.toString();
};
const sqlitePath = () => path.join(os.tmpdir(), `${name}.sqlite3`);

async function admin(sql) {
  const c = new Client({ connectionString: ADMIN_URL });
  await c.connect();
  try {
    await c.query(sql);
  } finally {
    await c.end();
  }
}

function seed(env) {
  const r = spawnSync("node", ["-r", "ts-node/register/transpile-only", "src/seed.ts"], { cwd: serverDir, env: { ...process.env, ...env }, encoding: "utf-8" });
  if (r.status !== 0) throw new Error(`시드 실패:\n${r.stdout}\n${r.stderr}`);
}

async function main() {
  if (kind === "sqlite") {
    if (cmd === "drop") {
      for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(sqlitePath() + suffix, { force: true });
      return;
    }
    const r = spawnSync("node", ["scripts/init_sqlite.js", sqlitePath()], { cwd: serverDir, encoding: "utf-8" });
    if (r.status !== 0) throw new Error(r.stdout + r.stderr);
    const env = { DB_DRIVER: "sqlite", SQLITE_PATH: sqlitePath() };
    seed(env);
    return console.log(JSON.stringify(env));
  }
  await admin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  if (cmd === "drop") return;
  await admin(`CREATE DATABASE ${name}`);
  const env = { DB_DRIVER: "pg", DATABASE_URL: dbUrl() };
  // 운영과 같은 길로 만든다: 빈 DB에 스키마를 넣고 마이그레이션을 모두 적용한 것으로 적는다(src/migrate.ts).
  // MIGRATE_DATABASE_URL도 임시 DB로 덮어 .env의 값이 개발 DB를 가리켜도 건드리지 않는다.
  const m = spawnSync("node", ["-r", "ts-node/register/transpile-only", "src/migrate.ts"], { cwd: serverDir, env: { ...process.env, ...env, MIGRATE_DATABASE_URL: dbUrl() }, encoding: "utf-8" });
  if (m.status !== 0) throw new Error(`스키마 만들기 실패:\n${m.stdout}\n${m.stderr}`);
  seed(env);
  console.log(JSON.stringify(env));
}

if (cmd === "sweep") {
  sweep().catch((e) => {
    console.error(e.message ?? e);
    process.exit(1);
  });
} else if (!["create", "drop"].includes(cmd) || !["pg", "sqlite"].includes(kind) || !/^[a-z0-9_]+$/.test(name ?? "")) {
  console.error("사용법: node scripts/test_db.js create|drop pg|sqlite <이름(영문 소문자·숫자·_)> | sweep");
  process.exit(2);
} else {
  main().catch((e) => {
    console.error(e.message ?? e);
    process.exit(1);
  });
}
