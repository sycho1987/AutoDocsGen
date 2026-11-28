import Database from "better-sqlite3";
import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";
import { Client } from "pg";

// 백업·복구: DB와 업로드 폴더(이미지·내보낸 파일)를 한 폴더에 함께 담는다. 둘이 같은 시점이어야 문서의 이미지가 맞는다.
//   백업 폴더: BACKUP_DIR(기본 저장소의 backups/)/YYYYMMDD-HHMMSS/ — manifest.json, db.dump(PostgreSQL) 또는 db.sqlite3, uploads/
// 백업에는 문서 내용·비밀번호 해시·감사 기록이 들어 있으므로 소유자만 읽을 수 있게 만든다(폴더 700, 파일 600).
// PostgreSQL은 pg_dump/pg_restore(PATH에 있어야 한다), SQLite는 better-sqlite3의 온라인 백업을 쓴다.
// 복구는 서버를 멈춘 뒤에 하고, 덮어쓰기 전에 지금 상태를 먼저 백업한다(잘못 고른 백업에서 돌아올 수 있게).
// 이 설치가 만든 신뢰된 백업만 되살린다(덤프의 SQL을 연결 계정 권한으로 실행한다). 기관 사이 이전은 프로젝트 이전 파일로 한다.

const SERVER_DIR = path.resolve(__dirname, "..");
export const BACKUP_DIR = process.env.BACKUP_DIR || path.resolve(SERVER_DIR, "..", "backups");
// services/uploads.ts와 같은 규칙(그 모듈은 불러올 때 폴더를 만들고 다른 의존성을 끌고 오므로 여기서 따로 정한다)
const uploadDir = () => process.env.UPLOAD_DIR || path.join(SERVER_DIR, "uploads");
/** 업로드 폴더 중 담는 것(tmp는 처리 중 임시 파일이라 뺀다) */
const UPLOAD_PARTS = ["assets", "exports"];

const isSqlite = () => process.env.DB_DRIVER === "sqlite";
const sqlitePath = () => path.resolve(process.env.SQLITE_PATH || "./autodocsgen.sqlite3");

/**
 * 마이그레이션·백업·복구가 연결할 PostgreSQL. MIGRATE_DATABASE_URL(표를 고칠 수 있는 계정)이 있으면 그것, 없으면 DATABASE_URL.
 * 둘 다 있는데 서로 다른 DB를 가리키면 거절한다(셸에서 준 DATABASE_URL과 .env의 MIGRATE_DATABASE_URL이 엇갈려 엉뚱한 DB를 덮어쓰지 않게).
 */
export function targetUrl(): string {
  const migrate = process.env.MIGRATE_DATABASE_URL;
  const app = process.env.DATABASE_URL;
  const url = migrate || app;
  if (!url) throw new Error("DATABASE_URL(또는 MIGRATE_DATABASE_URL)이 없습니다.");
  if (migrate && app) {
    const a = parseTarget(migrate);
    const b = parseTarget(app);
    if (a && b && (a.host !== b.host || a.port !== b.port || a.database !== b.database))
      throw new Error(`MIGRATE_DATABASE_URL(${describe(migrate)})과 DATABASE_URL(${describe(app)})이 서로 다른 DB를 가리킵니다. 같은 DB로 맞추세요.`);
  }
  return url;
}

interface Target {
  user: string;
  password: string;
  host: string;
  port: string;
  database: string;
}
/** postgres:// 주소를 나눈다. 소켓 형식처럼 URL로 읽을 수 없으면 null(그때는 주소를 그대로 넘긴다). */
function parseTarget(url: string): Target | null {
  try {
    const u = new URL(url);
    return {
      user: decodeURIComponent(u.username),
      password: decodeURIComponent(u.password),
      host: u.searchParams.get("host") || u.hostname || "localhost",
      port: u.port || "5432",
      database: decodeURIComponent(u.pathname.replace(/^\//, "")),
    };
  } catch {
    return null;
  }
}
/** 비밀번호를 뺀 대상 표시(user@host:port/db) */
export function describe(url: string): string {
  const t = parseTarget(url);
  return t ? `${t.user || "(기본 사용자)"}@${t.host}:${t.port}/${t.database}` : "(주소를 해석하지 못함)";
}

/** pg_dump/pg_restore에 넘길 연결: 비밀번호는 명령줄 인자(다른 사용자에게 보일 수 있다)가 아니라 환경 변수로 */
function pgConnection(url: string): { args: string[]; env: NodeJS.ProcessEnv } {
  const t = parseTarget(url);
  if (!t) return { args: [`--dbname=${url}`], env: { ...process.env } };
  const env: NodeJS.ProcessEnv = { ...process.env, PGHOST: t.host, PGPORT: t.port, PGDATABASE: t.database };
  if (t.user) env.PGUSER = t.user;
  if (t.password) env.PGPASSWORD = t.password;
  // pg_restore는 --dbname이 꼭 있어야 한다(DB 이름만, 비밀번호는 환경 변수로)
  return { args: [`--dbname=${t.database}`], env };
}

/**
 * 관리자 계정(MIGRATE_DATABASE_URL)으로 연결했을 때 앱 계정 이름(DATABASE_URL로 접속해 확인). 같은 계정이거나 하나뿐이면 null.
 * 마이그레이션·복구가 만든 표가 앱 계정 소유가 되도록 쓴다(SET ROLE, pg_restore --role).
 */
export async function appRoleIfDifferent(admin: Client): Promise<string | null> {
  if (!process.env.MIGRATE_DATABASE_URL || !process.env.DATABASE_URL) return null;
  const app = new Client({ connectionString: process.env.DATABASE_URL });
  await app.connect();
  try {
    const appUser = String((await app.query(`SELECT current_user AS u`)).rows[0].u);
    const adminUser = String((await admin.query(`SELECT current_user AS u`)).rows[0].u);
    return appUser === adminUser ? null : appUser;
  } finally {
    await app.end();
  }
}

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv) {
  const r = spawnSync(cmd, args, { env, encoding: "utf-8" });
  if (r.error) throw new Error(`${cmd}를 실행하지 못했습니다(${r.error.message}). PostgreSQL 클라이언트 도구가 PATH에 있어야 합니다.`);
  if (r.status !== 0) throw new Error(`${cmd} 실패:\n${r.stderr || r.stdout}`);
}

const stamp = (d = new Date()) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

/** 소유자만 읽고 쓰게(umask 077) 하는 동안 fn을 실행한다. 자식 프로세스(pg_dump)도 같은 umask를 물려받는다. */
async function privately<T>(fn: () => Promise<T>): Promise<T> {
  const old = process.umask(0o077);
  try {
    return await fn();
  } finally {
    process.umask(old);
  }
}

/** 업로드 폴더 복사(심볼릭 링크는 건너뛴다: 백업 밖의 파일을 끌어들이지 않게) */
const copyTree = (from: string, to: string) => fs.cpSync(from, to, { recursive: true, filter: (src) => !fs.lstatSync(src).isSymbolicLink() });

export interface Manifest {
  createdAt: string;
  driver: "pg" | "sqlite";
  /** 백업한 대상(비밀번호 없음) */
  target: string;
  /** 백업할 때의 앱 버전 */
  version: string;
  /** 백업한 이유(수동, 마이그레이션 전 등) */
  reason: string;
}

/** 지금 설정이 가리키는 DB(비밀번호 없음) */
export const currentTarget = () => (isSqlite() ? `SQLite ${sqlitePath()}` : `PostgreSQL ${describe(targetUrl())}`);

/** 백업을 만들고 폴더 경로를 돌려준다. */
export function runBackup(reason = "manual", root = BACKUP_DIR): Promise<string> {
  return privately(async () => {
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    let dir = path.join(root, stamp());
    for (let i = 2; fs.existsSync(dir); i++) dir = path.join(root, `${stamp()}-${i}`);
    fs.mkdirSync(dir, { mode: 0o700 });
    try {
      if (isSqlite()) {
        const db = new Database(sqlitePath(), { readonly: true, fileMustExist: true });
        try {
          await db.backup(path.join(dir, "db.sqlite3"));
        } finally {
          db.close();
        }
      } else {
        const c = pgConnection(targetUrl());
        run("pg_dump", ["--format=custom", "--no-owner", `--file=${path.join(dir, "db.dump")}`, ...c.args], c.env);
      }
      for (const part of UPLOAD_PARTS) {
        const from = path.join(uploadDir(), part);
        if (fs.existsSync(from)) copyTree(from, path.join(dir, "uploads", part));
      }
      const version = JSON.parse(fs.readFileSync(path.join(SERVER_DIR, "package.json"), "utf-8")).version as string;
      const manifest: Manifest = { createdAt: new Date().toISOString(), driver: isSqlite() ? "sqlite" : "pg", target: currentTarget(), version, reason };
      fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
      return dir;
    } catch (err) {
      fs.rmSync(dir, { recursive: true, force: true }); // 반쯤 만든 백업은 남기지 않는다
      throw err;
    }
  });
}

export interface RestoreResult {
  /** 덮어쓰기 전에 지금 상태를 담은 백업 */
  safetyBackup: string;
  /** 지금까지의 업로드 폴더를 옮겨 둔 곳 */
  movedUploads: string | null;
}

/**
 * 백업 폴더에서 DB와 업로드 폴더를 되살린다. 서버를 멈춘 뒤에 부른다.
 * 먼저 지금 상태를 같은 백업 폴더 옆(safetyRoot)에 백업하고, PostgreSQL은 다른 연결(실행 중인 서버)이 있으면 거절한다.
 */
export async function runRestore(dir: string, safetyRoot = path.dirname(dir)): Promise<RestoreResult> {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf-8")) as Manifest;
  const driver = isSqlite() ? "sqlite" : "pg";
  if (manifest.driver !== driver) throw new Error(`이 백업은 ${manifest.driver} 백업인데 지금 설정은 ${driver}입니다(DB_DRIVER).`);

  if (driver === "sqlite") {
    const source = path.join(dir, "db.sqlite3");
    const check = new Database(source, { readonly: true, fileMustExist: true }); // 원본이 SQLite로 열리는지 먼저 확인
    check.prepare(`SELECT count(*) FROM sqlite_master`).get();
    check.close();
    const safetyBackup = await runBackup("before-restore", safetyRoot);
    const target = sqlitePath();
    const temp = `${target}.restoring`;
    fs.copyFileSync(source, temp);
    for (const suffix of ["-wal", "-shm"]) fs.rmSync(target + suffix, { force: true });
    fs.renameSync(temp, target);
    return { safetyBackup, movedUploads: restoreUploads(dir) };
  }

  const url = targetUrl();
  const dump = path.join(dir, "db.dump");
  if (!fs.existsSync(dump)) throw new Error(`${dump}가 없습니다.`);
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const others = Number(
      (await client.query(`SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()`)).rows[0].n
    );
    if (others > 0) throw new Error(`이 DB에 다른 연결이 ${others}개 있습니다. 서버를 멈춘 뒤 다시 실행하세요.`);
    const appRole = await appRoleIfDifferent(client);
    const safetyBackup = await runBackup("before-restore", safetyRoot);
    // 백업 뒤에 생긴 표(마이그레이션이 더한 것)가 남아 있으면 덤프의 표를 지우지 못하므로 스키마째 비우고 되살린다.
    await client.query("BEGIN");
    await client.query(`DROP SCHEMA public CASCADE`);
    await client.query(`CREATE SCHEMA public`);
    if (appRole) await client.query(`ALTER SCHEMA public OWNER TO "${appRole.replace(/"/g, '""')}"`);
    await client.query("COMMIT");
    const c = pgConnection(url);
    try {
      run("pg_restore", ["--no-owner", "--single-transaction", ...(appRole ? [`--role=${appRole}`] : []), ...c.args, dump], c.env);
    } catch (err) {
      throw new Error(`${err instanceof Error ? err.message : err}\nDB가 비어 있을 수 있습니다. 복구 직전 상태는 ${safetyBackup}에 있습니다.`);
    }
    return { safetyBackup, movedUploads: restoreUploads(dir) };
  } finally {
    await client.end();
  }
}

/** 업로드 폴더를 백업 것으로 바꾼다. 지금 것은 지우지 않고 옆으로 옮겨 둔 경로를 돌려준다. */
function restoreUploads(dir: string): string | null {
  const uploads = uploadDir();
  let moved: string | null = null;
  if (UPLOAD_PARTS.some((p) => fs.existsSync(path.join(uploads, p)))) {
    moved = `${uploads}.before-restore-${stamp()}`;
    fs.mkdirSync(moved, { recursive: true, mode: 0o700 });
    for (const part of UPLOAD_PARTS) {
      const cur = path.join(uploads, part);
      if (fs.existsSync(cur)) fs.renameSync(cur, path.join(moved, part));
    }
  }
  for (const part of UPLOAD_PARTS) {
    const from = path.join(dir, "uploads", part);
    const to = path.join(uploads, part);
    if (fs.existsSync(from)) copyTree(from, to);
    else fs.mkdirSync(to, { recursive: true });
  }
  return moved;
}
