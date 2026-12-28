import dotenv from "dotenv";
import { Client } from "pg";
import { appRoleIfDifferent, describe, runBackup, targetUrl } from "./backup";
import { applyPending, baseline, initEmpty, listMigrations, migrationStatus } from "./migrations";
import { errField, log, setLogFormat } from "./logger";

// 사람이 읽는 명령줄 도구라 JSON이 아니라 글로 찍는다.
setLogFormat("text");

// PostgreSQL 마이그레이션 적용(서버는 시작할 때 확인만 한다, migrations.ts).
//   npm run migrate                       빈 DB면 스키마를 만들고, 아니면 남은 마이그레이션을 적용(적용 전에 백업)
//   npm run migrate -- --status           적용한 것·남은 것만 보여 준다
//   npm run migrate -- --baseline <이름>  기록 표가 없는 기존 DB: <이름>까지 적용한 것으로 적는다
//   npm run migrate -- --no-backup        백업을 건너뛴다(직접 백업한 경우)
// 연결은 MIGRATE_DATABASE_URL(관리자 계정, 없으면 DATABASE_URL). 관리자 계정이면 앱 계정으로 SET ROLE 해서
// 새로 생기는 표(schema_migrations 포함)가 앱 계정 소유가 되게 한다(서버가 앱 계정으로 읽고 쓸 수 있게).
dotenv.config({ quiet: true });

async function main(args: string[]) {
  if (process.env.DB_DRIVER === "sqlite") {
    log.info("SQLite는 마이그레이션을 쓰지 않습니다(서버가 파일을 열 때 빠진 표·칸을 스스로 더합니다).");
    return;
  }
  const url = targetUrl();
  log.info(`대상: PostgreSQL ${describe(url)}`);
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const appRole = await appRoleIfDifferent(client);
    if (appRole) {
      await client.query(`SET ROLE "${appRole.replace(/"/g, '""')}"`);
      log.info(`앱 계정(${appRole}) 권한으로 적용합니다.`);
    }
    const all = listMigrations();
    const status = await migrationStatus(client, all);
    if (args.includes("--status")) {
      if (!status.hasSchema) log.info("빈 DB입니다.");
      else if (!status.tracked) log.info("적용 기록(schema_migrations)이 없습니다. --baseline <이름>으로 만드세요.");
      else log.info(`적용함 ${status.applied.length}개(마지막 ${status.applied.at(-1) ?? "-"}), 남음 ${status.pending.length}개${status.pending.length ? `: ${status.pending.join(", ")}` : ""}`);
      return;
    }
    const at = args.indexOf("--baseline");
    if (at >= 0) {
      const upTo = args[at + 1];
      if (!upTo) throw new Error("--baseline 뒤에 마이그레이션 이름을 적으세요(예: 016_remove_classification).");
      if (!status.hasSchema) throw new Error("빈 DB입니다. --baseline 없이 npm run migrate로 스키마를 만드세요.");
      const names = await baseline(client, upTo, all);
      log.info(`적용 기록을 만들었습니다: ${names.length}개(마지막 ${upTo}).`);
      return;
    }
    if (!status.hasSchema) {
      await initEmpty(client, all);
      log.info(`빈 DB에 스키마를 만들고 마이그레이션 ${all.length}개를 적용한 것으로 적었습니다.`);
      return;
    }
    if (!status.tracked) throw new Error("적용 기록(schema_migrations)이 없습니다. 이 DB에 마지막으로 적용한 마이그레이션을 확인해 --baseline <이름>으로 기록을 만드세요.");
    if (!status.pending.length) {
      log.info("적용할 마이그레이션이 없습니다.");
      return;
    }
    if (!args.includes("--no-backup")) log.info(`백업했습니다: ${await runBackup(`migrate ${status.pending.join(",")}`)}`);
    await applyPending(client, (m) => log.info(`적용: ${m}`), all);
    log.info("마이그레이션을 모두 적용했습니다.");
  } finally {
    await client.end();
  }
}

main(process.argv.slice(2)).catch((err) => {
  log.error("실패", errField(err));
  process.exit(1);
});
