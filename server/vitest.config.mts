import os from "os";
import path from "path";
import { defineConfig } from "vitest/config";

// 시험은 실행마다 새로 만드는 임시 DB에서 돈다(globalSetup이 scripts/test_db.js로 스키마 적용 + 시드, 끝나면 지운다).
// `vitest run --mode pg`(기본, 메인 DB)와 `--mode sqlite`(Windows 데모용)를 고른다. `npm test`는 둘 다 돌린다.
export default defineConfig(({ mode }) => {
  const kind = mode === "sqlite" ? "sqlite" : "pg";
  const name = `autodocsgen_test_${kind}_${process.pid}`;
  const uploadDir = path.join(os.tmpdir(), `autodocsgen-test-uploads-${process.pid}`);
  process.env.AUTODOCSGEN_TEST_DB_KIND = kind;
  process.env.AUTODOCSGEN_TEST_DB_NAME = name;
  process.env.AUTODOCSGEN_TEST_UPLOADS = uploadDir;
  const dbEnv =
    kind === "sqlite"
      ? { DB_DRIVER: "sqlite", SQLITE_PATH: path.join(os.tmpdir(), `${name}.sqlite3`) }
      : { DB_DRIVER: "pg", DATABASE_URL: Object.assign(new URL(process.env.TEST_PG_ADMIN_URL ?? "postgres://localhost:5432/postgres"), { pathname: `/${name}` }).toString() };
  return {
    test: {
      include: ["test/**/*.test.ts"],
      globalSetup: ["test/globalSetup.ts"],
      env: { UPLOAD_DIR: uploadDir, LOGIN_RATE_MAX: "100000", HEAVY_RATE_MAX: "100000", JWT_SECRET: "test-secret", NODE_ENV: "test", ...dbEnv },
      // 같은 DB를 함께 쓰므로 파일 단위로 순서대로 실행한다.
      fileParallelism: false,
      testTimeout: 60_000,
      hookTimeout: 60_000,
    },
  };
});
