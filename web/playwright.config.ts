import { defineConfig } from "@playwright/test";

// E2E는 별도 포트(3101)에 임시 SQLite DB로 서버를 띄워 실행한다(개발 서버·개발 DB와 섞이지 않는다).
// 웹 빌드(web/dist)와 서버 빌드(server/dist)가 필요하다 — `npm run test:e2e`가 먼저 빌드한다.
// 브라우저는 새로 내려받지 않고 설치된 Google Chrome을 쓴다(없으면 `npx playwright install chromium` 후 channel 줄을 지운다).
const PORT = 3101;

export default defineConfig({
  testDir: "e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    channel: "chrome",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "node e2e/start-server.mjs",
    url: `http://localhost:${PORT}/health`,
    timeout: 60_000,
    reuseExistingServer: false,
    env: { E2E_PORT: String(PORT) },
  },
});
