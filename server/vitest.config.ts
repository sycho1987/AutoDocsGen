import os from "os";
import path from "path";
import { defineConfig } from "vitest/config";

// 테스트는 PostgreSQL 없이 임시 SQLite 파일에서 돈다(globalSetup이 스키마 적용 + 시드). 프로세스마다 별도 파일을 쓴다.
const dbPath = path.join(os.tmpdir(), `autodocsgen-test-${process.pid}.sqlite3`);
const uploadDir = path.join(os.tmpdir(), `autodocsgen-test-uploads-${process.pid}`);
process.env.AUTODOCSGEN_TEST_UPLOADS = uploadDir;
process.env.AUTODOCSGEN_TEST_DB = dbPath;

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: ["test/globalSetup.ts"],
    env: { UPLOAD_DIR: uploadDir, LOGIN_RATE_MAX: "100000", HEAVY_RATE_MAX: "100000", DB_DRIVER: "sqlite", SQLITE_PATH: dbPath, JWT_SECRET: "test-secret", NODE_ENV: "test" },
    // 같은 SQLite 파일을 함께 쓰므로 파일 단위로 순서대로 실행한다.
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
