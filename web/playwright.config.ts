import { defineConfig } from "@playwright/test";

// E2E는 같은 시험을 PostgreSQL(메인, 포트 3101)과 SQLite(Windows 설치판용, 포트 3103) 서버에서 한 번씩 돌린다.
// 서버마다 실행할 때 새로 만드는 임시 DB를 쓴다(server/scripts/test_db.js, 개발 서버·개발 DB와 섞이지 않는다).
// PostgreSQL 임시 DB는 관리자 연결(TEST_PG_ADMIN_URL, 기본 postgres://localhost:5432/postgres)로 만든다. 하나만 돌리려면 --project=pg 또는 --project=sqlite.
// 웹 빌드(web/dist)와 서버 빌드(server/dist)가 필요하다 — `npm run test:e2e`가 먼저 빌드한다.
// 브라우저는 새로 내려받지 않고 설치된 Google Chrome을 쓴다(없으면 `npx playwright install chromium` 후 `PW_CHANNEL=` 빈 값으로 실행한다).
const SERVERS = { pg: 3101, sqlite: 3103 } as const;

export default defineConfig({
  testDir: "e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    channel: process.env.PW_CHANNEL === "" ? undefined : (process.env.PW_CHANNEL ?? "chrome"), // PW_CHANNEL= (빈 값)이면 Playwright가 내려받은 Chromium
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: Object.entries(SERVERS).map(([name, port]) => ({ name, use: { baseURL: `http://localhost:${port}` } })),
  webServer: Object.entries(SERVERS).map(([db, port]) => ({
    command: "node e2e/start-server.mjs",
    url: `http://localhost:${port}/health`,
    timeout: 120_000,
    reuseExistingServer: false,
    env: { E2E_PORT: String(port), E2E_DB: db },
  })),
});
