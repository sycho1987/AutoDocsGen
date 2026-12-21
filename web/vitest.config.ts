import { defineConfig } from "vitest/config";

// 웹 단위 시험: 화면 없이 도는 순수 함수(src/**/*.test.ts). 화면 흐름은 Playwright(e2e/)가 본다.
export default defineConfig({
  test: { include: ["src/**/*.test.ts"], environment: "node" },
});
