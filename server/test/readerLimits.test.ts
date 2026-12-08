import http from "http";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "../src/db";
import { extractCode } from "../src/services/codeReader";
import { extractFromTables } from "../src/services/hwpImport";
import { runReader } from "../src/services/readerThread";
import { readPasted } from "../src/services/sourceText";
import { Api, loginClient, uniq } from "./helpers";
import { testServer } from "./server";

// 조작한 입력 하나로 서버 전체를 멈추거나 메모리를 다 쓰지 못하는지(2026-12-09 보안 점검).

const sp = (n: number) => " ".repeat(n);
const took = async (fn: () => unknown) => {
  const t = performance.now();
  await fn();
  return performance.now() - t;
};

describe("올린 글을 훑는 시간", () => {
  // 고치기 전에는 모두 수 초에서 수십 초(길이의 제곱 이상)가 걸리던 입력이다.
  const code: [string, string, string][] = [
    ["연산자 이름 뒤의 긴 빈칸", "a.cpp", `int operator${sp(900)}#a#();`],
    ["형식 뒤의 긴 빈칸(Python)", "a.py", `x:${sp(20_000)}y==1\n`],
    ["self 변수의 긴 빈칸(Python)", "a.py", `class A:\n  def __init__(self):\n    self.x:${sp(20_000)}y==1\n`],
    ["콜론 없는 def", "a.py", "def a()\n".repeat(60_000)],
    ["줄바꿈 없는 주석과 선언", "a.c", "/**/int a;".repeat(50_000)],
    ["#if 중첩", "a.c", "#if 1\n".repeat(60_000) + "a\n".repeat(120_000)],
    ["닫지 않은 주석 태그", "a.c", `/*${"<para".repeat(60_000)}*/int a;`],
    ["괄호 없는 R 문자열", "a.cpp", 'R"\n'.repeat(200_000)],
    ["아주 긴 클래스 이름", "a.py", `class ${"A".repeat(1_000_000)}:\n${Array.from({ length: 2000 }, (_, i) => ` v${i}=1\n`).join("")}`],
  ];
  it.each(code)("소스 코드: %s", async (_name, file, text) => {
    expect(await took(() => extractCode([{ name: file, text }]))).toBeLessThan(3000);
  });

  it.each([["점", `${".".repeat(200_000)}a`], ["탭", `a${"\t".repeat(200_000)}a`], ["빈칸", `가\n${sp(200_000)}a`]])("원문: 긴 %s", async (_name, text) => {
    expect(await took(() => readPasted(text))).toBeLessThan(5000);
  });

  it("한글 표: 서로 다른 구성이 많은 표와 괄호로 채운 칸", async () => {
    const cells = Array.from({ length: 19_000 }, (_, i) => [{ row: i + 1, col: 0, text: `C${i}` }, { row: i + 1, col: 1, text: `U${i}` }]).flat().concat([{ row: 0, col: 0, text: "갑" }, { row: 0, col: 1, text: "을" }]);
    const span = { rowSpan: 1, colSpan: 1 };
    const pairs = [{ cells: cells.map((c) => ({ ...c, ...span })) }];
    let r!: ReturnType<typeof extractFromTables>;
    expect(await took(() => (r = extractFromTables(pairs, [{ header: ["갑", "을"], kind: "pairs", columns: { csc: 0, csu: 1 } }])))).toBeLessThan(2000);
    expect(r.units).toHaveLength(3000);
    expect(r.warnings.join()).toContain("처음 3000건");
    const paren = [{ cells: [["식별자", "요구사항"], ["(".repeat(400_000), "x"]].flatMap((row, i) => row.map((text, col) => ({ row: i, col, text, ...span }))) }];
    expect(await took(() => extractFromTables(paren))).toBeLessThan(1000);
  });
});

describe("읽기 스레드", () => {
  it("메모리를 넘기면 그 스레드만 끝나고, 도는 동안에도 서버는 응답한다", async () => {
    // 비슷한 문장이 아주 많아 쌍을 모으다가 메모리나 시간을 넘긴다.
    const passage = (i: number) => ({ documentId: `d${i % 2}`, doc: "d", sectionId: "s", chapterNo: "1", title: "t", blockId: "b", text: Array.from({ length: 390 }, (_, k) => String.fromCharCode(0xac00 + ((Math.floor(i / 400) * 397 + k * 31) % 11000))).join("") + i, auto: false, edited: true });
    const job = runReader("similarPairs", "너무 많습니다.", Array.from({ length: 40_000 }, (_, i) => passage(i))).then(() => "ok", (e) => e.status);
    let slowest = 0;
    for (let i = 0; i < 10; i++) slowest = Math.max(slowest, await took(() => request(testServer).get("/health").expect(200)));
    expect(slowest).toBeLessThan(1500);
    expect(["ok", 422]).toContain(await job);
  });
});

describe("업로드와 LLM 줄의 한도", () => {
  let admin: Api;
  let token: string;
  let P: string;
  let fake: http.Server;
  let hold: (() => void)[] = [];
  let calls = 0;
  let closed = 0;
  const post = (path: string) => request(testServer).post(`/api/v1${path}`).set("Authorization", `Bearer ${token}`);
  const ask = (headers: Record<string, string> = {}) => post(`/projects/${P}/ai-terms`).set(headers).send({ terms: ["깃"] });

  beforeAll(async () => {
    fake = http.createServer((req, res) => {
      calls++;
      res.on("close", () => void (res.writableFinished || closed++));
      req.resume();
      hold.push(() => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ items: [] }) } }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
    admin = await loginClient();
    P = (await admin.post("/projects", { name: uniq("한도") }).expect(201)).body.id;
    const email = `${uniq("limit")}@example.com`;
    const user = (await admin.post("/users", { name: "작성", email, role: "AUTHOR", password: "author-pass-1" }).expect(201)).body;
    await admin.post(`/projects/${P}/members`, { userId: user.id }).expect(201);
    token = (await request(testServer).post("/api/v1/auth/login").send({ email, password: "author-pass-1" }).expect(200)).body.accessToken;
    await admin.put("/llm-settings", { baseUrl: `http://127.0.0.1:${(fake.address() as { port: number }).port}/v1`, model: "m" }).expect(200);
  });
  afterAll(async () => {
    await pool.query(`DELETE FROM llm_settings`);
    fake.closeAllConnections();
    fake.close();
  });

  it("글자 칸이 많은 업로드를 거절한다", async () => {
    let r = post(`/projects/${P}/source-text`);
    for (let i = 0; i < 12; i++) r = r.field(`f${i}`, "x");
    expect((await r.expect(422)).body.detail).toContain("너무 많습니다");
    await post(`/projects/${P}/source-text`).field("text", "표적을 표시하여야 한다.").expect(200);
  });

  it("한 사람이 기다리게 할 수 있는 AI 작업은 세 개까지이고, 기다리는 사이 AI를 끄면 보내지 않는다", async () => {
    const first = [ask(), ask(), ask()].map((r) => r.then((x) => x.status));
    await expect.poll(() => calls).toBe(1);
    await expect.poll(async () => (await ask()).status).toBe(429);
    await admin.put("/llm-settings/enabled", { enabled: false }).expect((r) => expect(r.status).toBeLessThan(300));
    hold.splice(0).forEach((f) => f());
    expect(await Promise.all(first)).toEqual([200, 409, 409]);
    expect(calls).toBe(1);
    await admin.put("/llm-settings/enabled", { enabled: true }).expect((r) => expect(r.status).toBeLessThan(300));
  });

  it("화면이 안내한 서버와 다르면 보내지 않고, 사용자가 떠나면 하던 호출을 끊는다", async () => {
    calls = 0;
    await ask({ "X-LLM-Host": "old.example:8000" }).expect(409);
    expect(calls).toBe(0);
    const r = ask({ "X-LLM-Host": "local" });
    r.end(() => undefined);
    await expect.poll(() => calls).toBe(1);
    r.abort();
    await expect.poll(() => closed).toBe(1);
  });
});
