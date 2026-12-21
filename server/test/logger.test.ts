import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errField, log, requestId, sanitize } from "../src/logger";
import { loginClient } from "./helpers";
import { testServer } from "./server";

// 서버 로그는 한 줄 JSON이고, 요청 id가 응답 머리글과 같으며, 비밀번호·토큰·키를 남기지 않는다.

/** 이 동안 stdout·stderr로 나간 글을 모은다 */
function capture() {
  const out: string[] = [];
  const grab = (chunk: unknown) => {
    out.push(String(chunk));
    return true;
  };
  const spies = [vi.spyOn(process.stdout, "write").mockImplementation(grab as never), vi.spyOn(process.stderr, "write").mockImplementation(grab as never)];
  return { text: () => out.join(""), lines: () => out.join("").split("\n").filter(Boolean), restore: () => spies.forEach((s) => s.mockRestore()) };
}

afterEach(() => vi.restoreAllMocks());

describe("구조화 로그", () => {
  it("한 줄에 JSON 하나(time·level·msg·필드), 오류는 이름·메시지로", () => {
    const c = capture();
    log.warn("시험 경고", { docId: "d1", ...errField(new Error("깨짐")) });
    c.restore();
    const line = JSON.parse(c.lines().at(-1)!);
    expect(line).toMatchObject({ level: "warn", msg: "시험 경고", docId: "d1", err: { name: "Error", message: "깨짐" } });
    expect(new Date(line.time).toString()).not.toBe("Invalid Date");
    expect(line.err.stack).toBeUndefined(); // 스택은 error 수준에만
  });

  it("비밀번호·토큰·키 이름의 필드는 깊이 들어 있어도 가린다", () => {
    const v = sanitize({ user: { email: "a@b.c", password: "p1", newPassword: "p2" }, accessToken: "t", headers: { Authorization: "Bearer x" }, apiKey: "k", llm: { api_key: "k2" } }) as Record<string, any>;
    expect(JSON.stringify(v)).not.toMatch(/p1|p2|"t"|Bearer|"k"|k2/);
    expect(v.user.email).toBe("a@b.c");
    expect(v.user.password).toBe("[redacted]");
  });

  it("요청마다 X-Request-Id를 붙이고 그 요청의 로그에 같은 reqId가 남는다(들어온 값은 쓰지 않음)", async () => {
    const app = express();
    app.use(requestId);
    app.get("/x", (_req, res) => {
      log.info("요청 안에서");
      res.json({});
    });
    const c = capture();
    const res = await request(app).get("/x").set("X-Request-Id", "forged-id").expect(200);
    c.restore();
    const id = res.headers["x-request-id"];
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(id).not.toBe("forged-id");
    expect(c.lines().map((l) => JSON.parse(l)).find((l) => l.msg === "요청 안에서")?.reqId).toBe(id);
  });

  it("API 응답에도 X-Request-Id가 있다", async () => {
    const res = await request(testServer).get("/health").expect(200);
    expect(res.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("로그인 실패·비밀번호 변경 실패·주소의 값이 있어도 비밀번호·토큰이 로그에 나오지 않는다", async () => {
    const api = await loginClient();
    const secret = "Wrong-Pass-Secret-9876";
    const c = capture();
    try {
      await request(testServer).post("/api/v1/auth/login").send({ email: "nobody@example.com", password: secret });
      await api.post("/auth/change-password", { currentPassword: secret, newPassword: `${secret}-new` });
      await api.get(`/projects/${"0".repeat(8)}-0000-0000-0000-000000000000/requirements?x=${secret}`);
    } finally {
      c.restore();
    }
    const text = c.text();
    for (const s of [secret, api.token]) expect(text).not.toContain(s);
  });
});
