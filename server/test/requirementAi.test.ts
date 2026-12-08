import http from "http";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { pool } from "../src/db";
import { ChatFn } from "../src/services/llmClient";
import { nearest } from "../src/services/aiCommon";
import { ReviewInput, reviewQuality, reviewTrace } from "../src/services/requirementAi";
import { Api, loginClient, uniq } from "./helpers";
import { testServer } from "./server";

const INPUT: ReviewInput = {
  id: "R-1", title: "표적 표시", description: "표적을 2초 이내에 신속하게 표시하여야 한다.", category: "SFR", subcategory: null, methods: ["TEST"], system: false,
  peers: [{ id: "R-2", text: "표적 화면 표시" }], parents: [{ id: "S-1", text: "탐지" }, { id: "S-2", text: "포장" }], units: [{ id: "u1", text: "CSU 표시" }], tests: [{ id: "T-1", text: "표시 시험" }],
};
const says = (...answers: unknown[]): ChatFn & { calls: string[] } => {
  const calls: string[] = [];
  const f = async (m: { content: string }[]) => {
    calls.push(m.map((x) => x.content).join("\n"));
    const a = answers[Math.min(calls.length, answers.length) - 1];
    return typeof a === "string" ? a : JSON.stringify(a);
  };
  return Object.assign(f, { calls }) as ChatFn & { calls: string[] };
};
const quality = (patch: object = {}) => ({ issues: [], duplicates: [], subcategory: { code: "없는 구분", reason: "" }, methods: { codes: ["TEST"], reason: "" }, ...patch });

describe("요구사항 AI 검토: 답 거르기", () => {
  it("원문에 없는 인용은 버리고, 원문에 없던 수치가 든 고침은 지적만 남긴다", async () => {
    const issue = (quote: string, replacement: string) => ({ kind: "AMBIGUOUS", quote, reason: "모호", replacement });
    const r = await reviewQuality(INPUT, says(quality({ issues: [issue("빠르게", "x"), issue("신속하게", "0.5초 안에"), issue("신속하게", "[응답시간] 안에"), issue("2초 이내에 신속하게", "2초 이내에")] })));
    expect(r.issues.map((i) => i.replacement)).toEqual([null, "〔응답시간〕 안에", "2초 이내에"]);
    expect(r).toMatchObject({ subcategory: null, methods: null, duplicates: [] }); // 모르는 구분, 지금과 같은 검증 방법은 제안하지 않는다
  });
  it("후보에 없는 기호·되풀이를 버리고 식별자로 되돌린다", async () => {
    const ref = (x: string) => ({ ref: x, reason: "이유" });
    const t = await reviewTrace(INPUT, says({ parents: [ref("P1"), ref("P1"), ref("P9"), ref("S-2")], units: [], tests: [ref("T1")] }));
    expect(t).toEqual({ parents: [{ id: "S-1", text: "탐지", reason: "이유" }], units: [], tests: [{ id: "T-1", text: "표시 시험", reason: "이유" }] });
  });
  it("형식이 틀리면 한 번 더 묻고, 또 틀리면 알린다. 후보가 없으면 부르지 않는다", async () => {
    const again = says("모르겠습니다", quality());
    await reviewQuality(INPUT, again);
    expect(again.calls.length).toBe(2);
    await expect(reviewQuality(INPUT, says("모름"))).rejects.toThrow(/형식/);
    const none = says({});
    expect(await reviewTrace({ ...INPUT, parents: [], units: [], tests: [] }, none)).toEqual({ parents: [], units: [], tests: [] });
    expect(none.calls.length).toBe(0);
  });
  it("후보가 많으면 비슷한 것부터 남긴다", () => {
    const list = [...Array.from({ length: 60 }, (_, i) => ({ id: `x${i}`, text: "전원 장치 포장" })), { id: "hit", text: "해상 표적 융합" }];
    const kept = nearest("표적 융합", list, 5);
    expect(kept.length).toBe(5);
    expect(kept[0].id).toBe("hit");
  });
});

describe("요구사항 AI 검토: API", () => {
  let admin: Api;
  let fake: http.Server;
  let baseUrl: string;
  let reply: unknown = {};
  let sent: string[] = [];
  let P: string;
  let sw: string;
  let sys: string;

  beforeAll(async () => {
    fake = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        sent.push(raw);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
    baseUrl = `http://127.0.0.1:${(fake.address() as { port: number }).port}/v1`;
    admin = await loginClient();
    P = (await admin.post("/projects", { name: uniq("AI 검토") }).expect(201)).body.id;
    const other = (await admin.post("/projects", { name: uniq("다른 사업") }).expect(201)).body.id;
    await admin.post(`/projects/${other}/requirements`, { category: "SFR", title: "다른 사업의 비밀 요구사항" }).expect(201);
    const dev = uniq("DEV");
    await admin.post(`/projects/${P}/devices`, { id: dev, name: "서버" }).expect(201);
    sys = (await admin.post(`/projects/${P}/requirements`, { category: "SFR", title: "해상 표적 탐지" }).expect(201)).body.id;
    sw = (await admin.post(`/projects/${P}/requirements`, { category: "SFR", title: "표적 융합", description: "표적을 융합하여야 한다.", deviceId: dev }).expect(201)).body.id;
    await admin.put("/llm-settings", { baseUrl, model: "m" }).expect(200);
  });
  afterEach(() => void (sent = []));
  afterAll(async () => {
    await pool.query(`DELETE FROM llm_settings`);
    fake.close();
  });
  const path = (id: string, tail = "ai-review") => `/projects/${P}/requirements/${encodeURIComponent(id)}/${tail}`;

  it("추적 후보를 돌려주고 아무것도 저장하지 않으며, 다른 프로젝트의 글은 보내지 않는다", async () => {
    reply = { parents: [{ ref: "P1", reason: "직접 구현" }], units: [], tests: [] };
    const before = (await admin.get(`/projects/${P}/requirements`).expect(200)).body;
    const r = await admin.post(path(sw), { aspect: "trace" }).expect(200);
    expect(r.body).toMatchObject({ aspect: "trace", model: "m", parents: [{ id: sys, reason: "직접 구현" }] });
    expect((await admin.get(`/projects/${P}/requirements`).expect(200)).body).toEqual(before);
    expect(sent.join()).not.toContain("비밀");
    // 이미 이은 것은 후보에서 빠지고, 남은 후보가 없으면 LLM을 부르지 않는다
    await admin.patch(`/projects/${P}/requirements/${encodeURIComponent(sw)}`, { parentRequirementIds: [sys] }).expect(200);
    sent = [];
    expect((await admin.post(path(sw), { aspect: "trace" }).expect(200)).body.parents).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("화면에 적힌 저장 전 글을 검토하고, 감사 기록에는 글을 남기지 않는다", async () => {
    reply = quality({ issues: [{ kind: "AMBIGUOUS", quote: "적절히", reason: "기준 없음", replacement: "" }] });
    const r = await admin.post(path(sw), { aspect: "quality", description: "적절히 융합한다." }).expect(200);
    expect(r.body.issues).toMatchObject([{ quote: "적절히", replacement: null }]);
    await admin.post(path(sw, "ai-decisions"), { kind: "issue", decision: "dismissed" }).expect(204);
    await admin.post(path(sw, "ai-decisions"), { kind: "issue", decision: "몰라" }).expect(422);
    await admin.post(path("R-NONE", "ai-decisions"), { kind: "issue", decision: "applied" }).expect(404);
    await expect.poll(async () => (await admin.get("/audit-logs?action=AI_SUGGESTION_DECIDED")).body.length).toBeGreaterThan(0);
    await expect.poll(async () => JSON.stringify((await admin.get("/audit-logs?action=REQUIREMENT_AI_REVIEWED")).body)).toContain('"quality"');
    expect(JSON.stringify((await admin.get("/audit-logs?action=REQUIREMENT_AI_REVIEWED")).body)).not.toContain("적절히");
  });

  it("빈 요구사항·없는 요구사항·잘못된 요청, 보기 권한", async () => {
    await admin.post(path(sw), { aspect: "quality", title: "", description: " " }).expect(422);
    await admin.post(path("R-NONE"), { aspect: "quality" }).expect(404);
    await admin.post(path(sw), { aspect: "all" }).expect(422);
    const email = `${uniq("ai")}@example.com`;
    const user = (await admin.post("/users", { name: "보기", email, role: "REVIEWER", password: "viewer-pass-1" }).expect(201)).body;
    await admin.post(`/projects/${P}/members`, { userId: user.id }).expect(201);
    const token = (await request(testServer).post("/api/v1/auth/login").send({ email, password: "viewer-pass-1" }).expect(200)).body.accessToken;
    await request(testServer).post(`/api/v1${path(sw)}`).set("Authorization", `Bearer ${token}`).send({ aspect: "quality" }).expect(403);
  });

  it("끄면 부르지 않고 설정은 남으며, LLM이 없어도 요구사항은 저장된다", async () => {
    expect((await admin.put("/llm-settings/enabled", { enabled: false }).expect(200)).body).toMatchObject({ aiEnabled: false, configured: true, model: "m" });
    expect((await admin.get("/llm-status").expect(200)).body).toMatchObject({ enabled: false, model: null, remoteHost: null });
    sent = [];
    await admin.post(path(sw), { aspect: "quality" }).expect(409);
    expect(sent).toEqual([]);
    await admin.put("/llm-settings/enabled", { enabled: true }).expect(200);
    await admin.put("/llm-settings", { baseUrl: "http://127.0.0.1:1/v1", model: "m" }).expect(200);
    expect((await admin.post(path(sw), { aspect: "quality" }).expect(503)).body.detail).toContain("AI 없이");
    await admin.patch(`/projects/${P}/requirements/${encodeURIComponent(sw)}`, { title: "표적 융합 2" }).expect(200);
    // 연결을 지워도 켜고 끈 것은 그대로다
    await admin.put("/llm-settings/enabled", { enabled: false }).expect(200);
    expect((await admin.delete("/llm-settings").expect(200)).body).toMatchObject({ aiEnabled: false, configured: false });
  });
});
