import dotenv from "dotenv";
import fs from "fs";
import path from "path";
import { BACKUP_DIR, currentTarget, runBackup, runRestore } from "./backup";
import { errField, log, setLogFormat } from "./logger";

// 사람이 읽는 명령줄 도구라 JSON이 아니라 글로 찍는다.
setLogFormat("text");

// 백업·복구 명령(구현은 backup.ts).
//   npm run backup                        DB + 업로드 폴더를 BACKUP_DIR/날짜-시각/에 담는다
//   npm run backup -- --list              백업 목록
//   npm run restore -- <백업 폴더>         무엇을 되살리는지 보여 주기만 한다
//   npm run restore -- <백업 폴더> --yes   서버를 멈춘 뒤 실제로 되살린다(지금 DB 내용은 백업 시점으로 바뀐다)
dotenv.config({ quiet: true });

async function main([cmd, ...args]: string[]) {
  if (cmd === "backup") {
    if (args.includes("--list")) {
      const dirs = fs.existsSync(BACKUP_DIR) ? fs.readdirSync(BACKUP_DIR).filter((d) => fs.existsSync(path.join(BACKUP_DIR, d, "manifest.json"))).sort() : [];
      if (!dirs.length) log.info(`백업이 없습니다(${BACKUP_DIR}).`);
      for (const d of dirs) {
        const m = JSON.parse(fs.readFileSync(path.join(BACKUP_DIR, d, "manifest.json"), "utf-8"));
        log.info(`${path.join(BACKUP_DIR, d)}  ${m.target ?? m.driver}  v${m.version}  ${m.reason}`);
      }
      return;
    }
    log.info(`대상: ${currentTarget()}`);
    log.info(`백업했습니다: ${await runBackup("manual")}`);
    return;
  }
  if (cmd === "restore") {
    // npm run은 server/에서 실행되므로 상대 경로는 명령을 친 위치(INIT_CWD) 기준으로 푼다.
    const arg = args.find((a) => !a.startsWith("--"));
    const dir = arg && path.resolve(process.env.INIT_CWD ?? process.cwd(), arg);
    if (!dir || !fs.existsSync(path.join(dir, "manifest.json"))) throw new Error("되살릴 백업 폴더(manifest.json이 있는 폴더)를 적으세요. 목록: npm run backup -- --list");
    const m = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf-8"));
    if (!args.includes("--yes")) {
      log.info(`백업 ${dir} (${m.createdAt}, ${m.target ?? m.driver}, v${m.version}, ${m.reason})`);
      log.info(`되살릴 대상: ${currentTarget()}`);
      log.info("되살리면 대상 DB 내용이 백업 시점으로 바뀝니다. 먼저 지금 상태를 같은 백업 폴더 옆에 백업하고, 지금 업로드 폴더는 옆(uploads.before-restore-…)으로 옮겨 둡니다.");
      log.info("서버를 멈춘 뒤 --yes를 붙여 다시 실행하세요.");
      process.exitCode = 1;
      return;
    }
    log.info(`되살릴 대상: ${currentTarget()}`);
    const { safetyBackup, movedUploads } = await runRestore(dir);
    log.info(`되살렸습니다: ${dir}\n복구 직전 상태는 ${safetyBackup}에 백업해 두었습니다.${movedUploads ? `\n지금까지의 업로드 폴더는 ${movedUploads}로 옮겨 두었습니다.` : ""}`);
    return;
  }
  throw new Error("사용법: backupCli.ts backup [--list] | restore <백업 폴더> [--yes]");
}

main(process.argv.slice(2)).catch((err) => {
  log.error("실패", errField(err));
  process.exit(1);
});
