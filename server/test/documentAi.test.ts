import http from "http";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { pool } from "../src/db";
import { blankUnknownNumbers } from "../src/services/aiCommon";
import { similarPairs } from "../src/services/similarPairs";
import { blockText, Passage } from "../src/services/documentText";
import { addTextBlock, Api, getDocumentDetail, loginClient, uniq } from "./helpers";
import { testServer } from "./server";

// 문서·검토회의 AI 도우미: 제안만 하고 저장하지 않는지, 지어낸 것을 거르는지, 기능마다 켜고 끄는지.

describe("문서 AI: 규칙", () => {
  it("자료에 없는 수치는 비우고, 있는 수치와 목록 번호는 둔다", () => {
    expect(blankUnknownNumbers("1. 2초 이내, 30 %로 100ms마다 4개", "2초 4")).toBe("1. 2초 이내, 〔값〕 %로 〔값〕ms마다 4개");
  });
  it("도식은 코드를 빼고 캡션만, 표는 줄로 읽는다", () => {
    expect(blockText("DIAGRAM", { caption: "구성도", mermaidSource: "graph TD" })).toBe("구성도");
    expect(blockText("TABLE", JSON.stringify({ columns: ["가", "나"], rows: [["1", null]] }))).toBe("가 | 나\n1 | ");
  });
  it("다른 문서의 비슷한 문장만 짝짓고, 수치가 다른 쌍을 앞에 두며, 같은 문장은 뺀다", () => {
    const p = (documentId: string, text: string): Passage => ({ documentId, doc: documentId, sectionId: "s", chapterNo: "1", title: "t", blockId: "b", text, auto: false, edited: true });
    const list = [
      p("A", "표적 정보는 2초 이내에 전시 화면에 표시하여야 한다.\n운용자 계정은 관리자가 등록하고 관리하여야 한다."),
      p("B", "표적 정보는 5초 이내에 전시 화면에 표시하여야 한다.\n운용자 계정은 관리자가 등록하고 관리하여야 한다."),
      p("A", "표적 정보는 9초 이내에 전시 화면에 표시하여야 한다."),
      p("C", "운용자 계정은 관리자가 직접 등록하고 관리하여야 한다."),
    ];
    const { pairs, skipped } = similarPairs(list);
    expect(skipped).toBe(0);
    expect(pairs.every(([a, b]) => a.passage.documentId !== b.passage.documentId && a.text !== b.text)).toBe(true);
    expect(pairs[0].map((s) => s.text.slice(0, 5))).toEqual(["표적 정보", "표적 정보"]);
    expect(pairs.some(([a, b]) => a.text.includes("계정") && b.text.includes("직접"))).toBe(true);
    expect(similarPairs(list, 1)).toMatchObject({ pairs: { length: 1 }, skipped: pairs.length - 1 });
  });
});

describe("문서 AI: API", () => {
  let admin: Api;
  let fake: http.Server;
  /** 보낸 글을 보고 답을 만든다 */
  let reply: (sent: string) => unknown = () => ({});
  let sent: string[] = [];
  let P: string;
  let sdp: string;
  let sip: string;
  let sectionId: string;
  let blockId: string;
  let reqId: string;
  let viewer: (path: string, body?: object) => request.Test;

  beforeAll(async () => {
    fake = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const text = (JSON.parse(raw).messages as { content: string }[]).map((m) => m.content).join("\n");
        sent.push(text);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply(text)) } }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
    admin = await loginClient();
    const other = (await admin.post("/projects", { name: uniq("다른 사업") }).expect(201)).body.id;
    await admin.post(`/projects/${other}/requirements`, { category: "SFR", title: "다른 사업의 비밀 요구사항" }).expect(201);
    P = (await admin.post("/projects", { name: uniq("문서 AI"), modelNo: "M-1" }).expect(201)).body.id;
    await admin.post(`/projects/${P}/devices`, { id: uniq("DEV"), name: "표적처리서버" }).expect(201);
    reqId = (await admin.post(`/projects/${P}/requirements`, { category: "SFR", title: "표적 표시", description: "표적 정보는 2초 이내에 전시 화면에 표시하여야 한다." }).expect(201)).body.id;
    await admin.put(`/projects/${P}/documents`, [{ documentTypeCode: "SDP", status: "PLANNED" }, { documentTypeCode: "SIP", status: "PLANNED" }]).expect(200);
    const docs = (await admin.get(`/projects/${P}/documents`).expect(200)).body as { id: string; documentTypeCode: string }[];
    sdp = docs.find((d) => d.documentTypeCode === "SDP")!.id;
    sip = docs.find((d) => d.documentTypeCode === "SIP")!.id;
    const writable = async (doc: string) => {
      const detail = (await admin.get(`/projects/${P}/documents/${doc}`).expect(200)).body as { sections: { id: string; contentLock: string | null; guidance: string | null }[] };
      return detail.sections.find((s) => (!s.contentLock || s.contentLock === "NONE") && s.guidance)!.id;
    };
    sectionId = await writable(sdp);
    blockId = (await addTextBlock(admin, sectionId, "표적 정보는 2초 이내에 전시 화면에 표시하여야 한다.")).id;
    await addTextBlock(admin, await writable(sip), "표적 정보는 5초 이내에 전시 화면에 표시하여야 한다.");
    await admin.put("/llm-settings", { baseUrl: `http://127.0.0.1:${(fake.address() as { port: number }).port}/v1`, model: "m" }).expect(200);
    const email = `${uniq("docai")}@example.com`;
    const user = (await admin.post("/users", { name: "보기", email, role: "REVIEWER", password: "viewer-pass-1" }).expect(201)).body;
    await admin.post(`/projects/${P}/members`, { userId: user.id }).expect(201);
    const token = (await request(testServer).post("/api/v1/auth/login").send({ email, password: "viewer-pass-1" }).expect(200)).body.accessToken;
    viewer = (path, body = {}) => request(testServer).post(`/api/v1${path}`).set("Authorization", `Bearer ${token}`).send(body);
  });
  beforeEach(() => void (sent = []));
  afterAll(async () => {
    await pool.query(`DELETE FROM llm_settings`);
    fake.close();
  });
  const revisions = async () => Number((await pool.query(`SELECT COUNT(*) AS n FROM content_block_revisions`)).rows[0].n);

  it("기능마다 켜고 끄고, 처음에는 모두 꺼져 있으며, 다른 사람에게는 영향이 없다", async () => {
    const email = `${uniq("toggle")}@example.com`;
    await admin.post("/users", { name: "토글", email, role: "AUTHOR", password: "toggle-pass-1" }).expect(201);
    const token = (await request(testServer).post("/api/v1/auth/login").send({ email, password: "toggle-pass-1" }).expect(200)).body.accessToken;
    const mine = async () => (await request(testServer).get("/api/v1/llm-status").set("Authorization", `Bearer ${token}`).expect(200)).body.features;
    const set = (body: object) => request(testServer).put("/api/v1/llm-status/features").set("Authorization", `Bearer ${token}`).send(body);
    const adminBefore = (await admin.get("/llm-status").expect(200)).body.features;
    expect(await mine()).toEqual([]);
    await set({ feature: "consistency", enabled: true }).expect(200);
    expect((await set({ feature: "diagram", enabled: true }).expect(200)).body).toEqual({ features: ["diagram", "consistency"] });
    await set({ feature: "consistency", enabled: false }).expect(200);
    expect(await mine()).toEqual(["diagram"]);
    await set({ feature: "없는 기능", enabled: true }).expect(422);
    expect((await admin.get("/llm-status").expect(200)).body.features).toEqual(adminBefore);
  });

  it("본문 초안: 같은 프로젝트의 자료만 보내고, 지어낸 수치를 비우고, 저장하지 않는다", async () => {
    const before = await revisions();
    reply = (t) => ({ markdown: "표적을 2초 이내에, 최대 500개 표시한다.", used: [{ ref: t.match(/(F\d+)[^\n]*표적 표시/)![1], reason: "표시 기준" }, { ref: "F999", reason: "없음" }] });
    const r = (await admin.post(`/sections/${sectionId}/ai-draft`, { instruction: "표적 표시를 설명" }).expect(200)).body;
    expect(r).toMatchObject({ model: "m", markdown: "표적을 2초 이내에, 최대 〔값〕개 표시한다.", used: [{ id: reqId }] });
    expect(sent.join()).toContain("표적처리서버");
    expect(sent.join()).not.toContain("비밀");
    expect(await revisions()).toBe(before);
    await viewer(`/sections/${sectionId}/ai-draft`).expect(403);
  });

  it("절 점검: 본문에 없는 인용을 버리고, 보기 역할도 쓴다", async () => {
    reply = () => ({ issues: [{ kind: "UNCLEAR", quote: "전시 화면", reason: "어느 화면인지" }, { kind: "UNCLEAR", quote: "없는 글", reason: "x" }, { kind: "MISSING", quote: "", reason: "안내의 항목이 없음" }] });
    const r = (await viewer(`/sections/${sectionId}/ai-check`).expect(200)).body;
    expect(r.issues.map((i: { kind: string }) => i.kind)).toEqual(["UNCLEAR", "MISSING"]);
  });

  it("변경 요약: 마지막 확정 버전에서 바뀐 절만 보내고, 바뀐 내용에 없는 수치를 적으면 버린다", async () => {
    const path = `/documents/${sdp}/ai-change-summary`;
    expect((await admin.post(path).expect(422)).body.detail).toContain("확정 버전이 없습니다");
    await admin.post(`/documents/${sdp}/versions`, { versionNo: "Ver 1.0", changeSummary: "신규 제정" }).expect(201);
    expect((await admin.post(path).expect(422)).body.detail).toContain("바뀐 내용이 없습니다");
    expect(sent).toEqual([]);
    await admin.post(`/blocks/${blockId}/revisions`, { payload: { markdown: "표적 정보는 3초 이내에 전시 화면에 표시하여야 한다." } }).expect(201);
    const title = (await getDocumentDetail(admin, P, sdp)).sections.find((s) => s.id === sectionId)!.title;
    // 절을 대지 않은 요약은 한 번 더 묻는다
    reply = () => ({ summary: sent.length === 1 ? "바뀐 절에 대한 요약입니다." : `${title}의 표시 시간을 2초에서\n3초로 변경` });
    expect((await admin.post(path).expect(200)).body).toMatchObject({ summary: `${title}의 표시 시간을 2초에서 3초로 변경`, baseVersion: "Ver 1.0", sections: { length: 1 } });
    expect(sent).toHaveLength(2);
    reply = () => ({ summary: `${title}의 표시 시간을 77초로 변경` });
    await admin.post(path).expect(422);
    await viewer(path).expect(403);
  });

  it("변경 영향: 고친 글을 견주고, 저장된 글과 같으면 부르지 않는다", async () => {
    const path = `/projects/${P}/requirements/${encodeURIComponent(reqId)}/ai-impact`;
    const same = { title: "표적 표시", description: "표적 정보는 2초 이내에 전시 화면에 표시하여야 한다." };
    await admin.post(path, same).expect(422);
    expect(sent).toEqual([]);
    reply = (t) => ({ affected: [{ ref: t.match(/(I\d+)[^\n]*SIP/)![1], reason: "시간을 다시 확인" }] });
    const r = (await admin.post(path, { ...same, description: "표적 정보는 1초 이내에 전시 화면에 표시하여야 한다." }).expect(200)).body;
    expect(r.items).toMatchObject([{ kind: "section", documentId: sip, reason: "시간을 다시 확인" }]);
    await admin.post(`/projects/${P}/requirements/R-NONE/ai-impact`, same).expect(404);
    await viewer(path, same).expect(403);
  });

  it("예상 질문: 근거가 자료에 있는 질문만 남기고, 없는 회의는 404", async () => {
    reply = (t) => ({ summary: ["표적을 2초 이내에 표시한다.", "정확도는 99%이다."], questions: [{ ref: t.match(/(M\d+)[^\n]*표적 정보는/)![1], question: "2초의 근거는?", prepare: "근거 자료" }, { ref: "M999", question: "지어낸 질문", prepare: "x" }] });
    const r = (await viewer(`/projects/${P}/milestones/SRR/ai-questions`).expect(200)).body;
    expect(r.summary).toEqual(["표적을 2초 이내에 표시한다."]);
    expect(r.questions).toEqual([{ question: "2초의 근거는?", about: reqId, prepare: "근거 자료" }]);
    await admin.post(`/projects/${P}/milestones/XXX/ai-questions`).expect(404);
  });

  it("문서 간 모순: 두 문서의 다른 수치를 짚고 자리를 알려 주며, 감사 기록에 글을 남기지 않는다", async () => {
    reply = (t) => ({ conflicts: [{ ref: t.match(/(C\d+)\n[^\n]*초 이내[^\n]*\n[^\n]*초 이내/)![1], reason: "표시 시간이 다름" }, { ref: "C999", reason: "x" }] });
    const r = (await viewer(`/projects/${P}/ai-consistency`).expect(200)).body;
    expect(r.conflicts).toHaveLength(1);
    expect([r.conflicts[0].a.documentId, r.conflicts[0].b.documentId].sort()).toEqual([sdp, sip].sort());
    await expect.poll(async () => JSON.stringify((await admin.get("/audit-logs?action=AI_ASSIST_USED")).body)).toContain('"consistency"');
    expect(JSON.stringify((await admin.get("/audit-logs?action=AI_ASSIST_USED")).body)).not.toContain("초 이내");
  });

  it("관리자가 모두 끄면 어느 것도 부르지 않고, 참여하지 않은 프로젝트는 볼 수 없다", async () => {
    const other = (await admin.post("/projects", { name: uniq("남의 사업") }).expect(201)).body.id;
    expect([403, 404]).toContain((await viewer(`/projects/${other}/ai-consistency`)).status);
    await admin.put("/llm-settings/enabled", { enabled: false }).expect(200);
    for (const path of [`/sections/${sectionId}/ai-draft`, `/sections/${sectionId}/ai-check`, `/documents/${sdp}/ai-change-summary`, `/projects/${P}/milestones/SRR/ai-questions`, `/projects/${P}/ai-consistency`]) await admin.post(path, {}).expect(409);
    expect(sent).toEqual([]);
  });
});
