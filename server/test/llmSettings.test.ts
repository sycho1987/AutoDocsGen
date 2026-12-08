import http from "http";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { pool } from "../src/db";
import { openAiChat, parseJsonReply } from "../src/services/llmClient";
import { activeLlm } from "../src/services/llmSettings";
import { Api, loginClient, uniq } from "./helpers";
import { testServer } from "./server";

// 가짜 OpenAI 호환 서버. 받은 요청을 기록하고 mode에 따라 답한다.
type Seen = { url: string; auth?: string; body: any };
const KEY = "sk-test-secret-0001";

describe("LLM 설정(OpenAI 호환)", () => {
  let admin: Api;
  let fake: http.Server;
  let baseUrl: string;
  let seen: Seen[] = [];
  let closed = 0;
  let mode: "ok" | "no-schema" | "denied" | "redirect" | "fenced" | "stream" | "blank" = "ok";

  beforeAll(async () => {
    fake = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const body = raw ? JSON.parse(raw) : undefined;
        seen.push({ url: req.url!, auth: req.headers.authorization, body });
        const send = (status: number, json: unknown) => {
          res.writeHead(status, { "content-type": "application/json" });
          res.end(JSON.stringify(json));
        };
        if (mode === "redirect") {
          res.writeHead(307, { location: `${baseUrl}/elsewhere` });
          return res.end();
        }
        if (mode === "denied") return send(401, { error: { message: `bad key ${KEY}` } });
        if (req.url === "/v1/models") return send(200, { data: [{ id: "model-b" }, { id: "model-a" }] });
        if (mode === "no-schema" && body.response_format) return send(400, { error: { message: "response_format unsupported" } });
        if (mode === "stream" || (mode === "blank" && body.response_format)) {
          res.writeHead(200, { "content-type": "text/event-stream" });
          const piece = (content: string) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
          if (mode === "stream") {
            // 글자 가운데서 끊어 보내도 이어 붙인다
            const bytes = Buffer.from(piece('{"answer":') + piece('"확인"}') + "data: [DONE]\n\n");
            const cut = bytes.indexOf(Buffer.from("확")) + 1;
            res.write(bytes.subarray(0, cut));
            return void setTimeout(() => res.end(bytes.subarray(cut)), 20);
          }
          const timer = setInterval(() => res.write(piece("\n  ".repeat(20))), 2);
          return void res.on("close", () => {
            clearInterval(timer);
            closed++;
          });
        }
        send(200, { choices: [{ message: { content: mode === "fenced" ? '```json\n{"answer":"확인"}\n```' : '{"answer":"확인"}' } }] });
      });
    });
    await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
    baseUrl = `http://127.0.0.1:${(fake.address() as { port: number }).port}/v1`;
    admin = await loginClient();
  });
  afterEach(async () => {
    mode = "ok";
    seen = [];
    await pool.query(`DELETE FROM llm_settings`);
  });
  afterAll(() => void fake.close());

  it("저장한 키는 암호화되고 응답·감사 로그에 나오지 않으며, 호출할 때만 쓴다", async () => {
    const before = await admin.get("/llm-settings").expect(200);
    expect(before.body).toMatchObject({ configured: false, hasApiKey: false });
    const put = await admin.put("/llm-settings", { baseUrl: `${baseUrl}/`, model: "model-a", apiKey: KEY }).expect(200);
    expect(put.body).toMatchObject({ configured: true, baseUrl, model: "model-a", hasApiKey: true });
    expect(JSON.stringify(put.body)).not.toContain(KEY);
    const row = (await pool.query(`SELECT * FROM llm_settings`)).rows[0];
    expect(row.api_key_enc).toBeTruthy();
    expect(JSON.stringify(row)).not.toContain(KEY);
    const log = (await admin.get("/audit-logs?action=LLM_SETTINGS_UPDATED").expect(200)).body;
    expect(log.length).toBeGreaterThan(0);
    expect(JSON.stringify(log)).not.toContain(KEY);

    const llm = await activeLlm();
    expect(llm).toMatchObject({ model: "model-a", remoteHost: null });
    await llm.chat([{ role: "user", content: "안녕" }], { type: "object", properties: { a: { type: "object", properties: {} } } });
    expect(seen[0]).toMatchObject({ url: "/v1/chat/completions", auth: `Bearer ${KEY}` });
    expect(seen[0].body.response_format).toMatchObject({ type: "json_schema", json_schema: { strict: true, schema: { additionalProperties: false, properties: { a: { additionalProperties: false } } } } });
    // 받지 않는 모델이 있는 값은 보내지 않는다
    expect(Object.keys(seen[0].body).sort()).toEqual(["messages", "model", "response_format", "stream"]);
  });

  it("키를 생략하면 같은 서버에서만 저장된 키를 쓰고, 서버가 바뀌면 다시 입력해야 한다", async () => {
    await admin.put("/llm-settings", { baseUrl, model: "model-a", apiKey: KEY }).expect(200);
    await admin.put("/llm-settings", { baseUrl, model: "model-b" }).expect(200);
    expect((await admin.post("/llm-settings/models", { baseUrl }).expect(200)).body).toEqual({ ok: true, models: ["model-a", "model-b"] });
    expect(seen.at(-1)!.auth).toBe(`Bearer ${KEY}`);

    const other = baseUrl.replace("127.0.0.1", "localhost");
    seen = [];
    for (const call of [admin.put("/llm-settings", { baseUrl: other, model: "m" }), admin.post("/llm-settings/models", { baseUrl: other }), admin.post("/llm-settings/test", { baseUrl: other, model: "m" })]) {
      expect((await call.expect(422)).body.detail).toContain("API 키");
    }
    expect(seen).toEqual([]);
    expect((await admin.put("/llm-settings", { baseUrl: other, model: "m", apiKey: "" }).expect(200)).body.hasApiKey).toBe(false);
  });

  it("다른 컴퓨터의 주소는 전송을 확인해야 하고, 편집기에 그 서버를 알린다", async () => {
    const remote = { baseUrl: "https://llm.example:8443/v1", model: "m" };
    for (const path of ["/llm-settings/models", "/llm-settings/test"]) await admin.post(path, remote).expect(422);
    await admin.put("/llm-settings", remote).expect(422);
    await admin.put("/llm-settings", { ...remote, baseUrl: "http://127.0.0.1.evil.example/v1" }).expect(422);
    await admin.put("/llm-settings", { ...remote, allowRemote: true }).expect(200);
    expect((await admin.get("/llm-status").expect(200)).body).toMatchObject({ enabled: true, model: "m", remoteHost: "llm.example:8443" });
    expect((await admin.delete("/llm-settings").expect(200)).body.configured).toBe(false);
  });

  it("잘못된 주소·키 문자는 422", async () => {
    for (const bad of ["", "llm", "file:///etc/passwd", "http://user:pw@127.0.0.1/v1", "http://127.0.0.1/v1?key=1"]) await admin.put("/llm-settings", { baseUrl: bad, model: "m" }).expect(422);
    await admin.put("/llm-settings", { baseUrl, model: "m", apiKey: "a\r\nX-Evil: 1" }).expect(422);
    await admin.put("/llm-settings", { baseUrl, model: " " }).expect(422);
  });

  it("연결 시험: 성공, 스키마 미지원 서버, 인증 실패(키는 가린다), 리다이렉트 거절", async () => {
    const test = async () => (await admin.post("/llm-settings/test", { baseUrl, model: "m", apiKey: KEY }).expect(200)).body;
    expect(await test()).toMatchObject({ ok: true, structured: true });
    mode = "fenced";
    expect(await test()).toMatchObject({ ok: true });
    mode = "no-schema";
    expect(await test()).toMatchObject({ ok: true, structured: false });
    mode = "denied";
    const denied = await test();
    expect(denied.ok).toBe(false);
    expect(denied.message).toContain("401");
    expect(denied.message).not.toContain(KEY);
    // 일반 사용자에게 가는 오류(message)에는 서버가 보낸 설명을 싣지 않는다
    await expect(openAiChat({ baseUrl, model: "m", apiKey: KEY, timeoutMs: 5000 })([], {})).rejects.toThrow(/^LLM 서버 응답 오류\(401\)$/);
    mode = "redirect";
    seen = [];
    expect((await test()).ok).toBe(false);
    expect(seen.some((s) => s.url.includes("elsewhere"))).toBe(false);
  });

  it("관리자만 보고 바꾼다(상태 안내는 로그인한 사용자)", async () => {
    const email = `${uniq("llm")}@example.com`;
    await admin.post("/users", { name: "작성자", email, role: "AUTHOR", password: "author-pass-1" }).expect(201);
    const token = (await request(testServer).post("/api/v1/auth/login").send({ email, password: "author-pass-1" }).expect(200)).body.accessToken;
    const as = (m: "get" | "put" | "post" | "delete", p: string) => request(testServer)[m](`/api/v1${p}`).set("Authorization", `Bearer ${token}`).send(m === "get" ? undefined : { baseUrl, model: "m" });
    await as("get", "/llm-settings").expect(403);
    await as("put", "/llm-settings").expect(403);
    await as("put", "/llm-settings/enabled").expect(403);
    await as("delete", "/llm-settings").expect(403);
    await as("post", "/llm-settings/models").expect(403);
    await as("post", "/llm-settings/test").expect(403);
    await as("get", "/llm-status").expect(200);
    await request(testServer).get("/api/v1/llm-status").expect(401);
  });

  it("읽을 수 없는 키(비밀키 변경)는 다시 입력하라고 알린다", async () => {
    await admin.put("/llm-settings", { baseUrl, model: "m", apiKey: KEY }).expect(200);
    await pool.query(`UPDATE llm_settings SET api_key_enc = $1`, ["AAAA.AAAA.AAAA"]);
    await expect(activeLlm()).rejects.toThrow(/다시 입력/);
    await admin.put("/llm-settings", { baseUrl, model: "m", apiKey: "sk-new" }).expect(200);
    await expect(activeLlm()).resolves.toMatchObject({ model: "m" });
  });

  it("흘려 보내는 답을 이어 붙이고, 공백만 이어지면 끊고 스키마 없이 다시 묻는다", async () => {
    const chat = openAiChat({ baseUrl, model: "m", apiKey: null, timeoutMs: 5000 });
    const ask = () => chat([{ role: "user", content: "x" }], { type: "object", properties: {} });
    mode = "stream";
    expect(await ask()).toBe('{"answer":"확인"}');
    mode = "blank";
    seen = [];
    expect(await ask()).toBe('{"answer":"확인"}');
    expect(seen.map((s) => Boolean(s.body.response_format))).toEqual([true, false]);
    await expect.poll(() => closed).toBe(1); // 서버가 만들기를 멈출 수 있게 연결을 끊었다
  });

  it("답에서 JSON을 읽는다", () => {
    expect(parseJsonReply('<think>음</think>\n{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonReply('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(() => parseJsonReply("안녕하세요")).toThrow();
  });
});
