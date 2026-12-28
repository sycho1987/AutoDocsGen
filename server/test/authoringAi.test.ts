import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { pool } from "../src/db";
import { numbers } from "../src/services/aiCommon";
import { rankPassages, withDateParts } from "../src/services/askDocumentsAi";
import { extractFromTables, unknownTables } from "../src/services/hwpImport";
import { findRhwp, type RhwpTable } from "../src/services/rhwp";
import { toLines } from "../src/services/sourceLines";
import { readPasted, readSourceFile } from "../src/services/sourceText";
import { addTextBlock, Api, loginClient, uniq } from "./helpers";
import { testServer } from "./server";

// 작성을 돕는 AI: 원문·이름·번호는 서버가 정하고, 지어낸 것은 거르고, 아무것도 저장하지 않는다.

const table = (rows: string[][]): RhwpTable => ({ cells: rows.flatMap((r, row) => r.map((text, col) => ({ row, col, rowSpan: 1, colSpan: 1, text }))) });

describe("원문을 문장으로 나누기", () => {
  it("끊긴 줄을 잇고, 문장마다 나누고, 조항 번호를 붙이고, 머리말·목차·쪽번호를 뺀다", async () => {
    const page = (n: number, body: string) => `제안요청서 ${n}쪽\n${body}\n- ${n} -`;
    const lines = toLines(
      [
        page(1, "목차\n3.1 성능 ........ 4"),
        page(2, "3.1 성능\n체계는 탐지한 표적 정보를 2초 이내에 운용자 화\n면에 표시하여야 한다. 표적은 100개까지 동시에 추적하여야 한다."),
        page(3, "가. 경보는 소리와 화면으로 알려야 한다.\n2024.12.26 개정된 내용을 따른다."),
        page(4, "제 5 조 보안\n○ 계정마다 권한을 나눈다."),
      ],
      ""
    );
    expect(lines).toEqual([
      { text: "목차", clause: "" },
      { text: "3.1 성능", clause: "3.1" },
      { text: "체계는 탐지한 표적 정보를 2초 이내에 운용자 화면에 표시하여야 한다.", clause: "3.1" },
      { text: "표적은 100개까지 동시에 추적하여야 한다.", clause: "3.1" },
      { text: "가. 경보는 소리와 화면으로 알려야 한다.", clause: "3.1 가." },
      { text: "2024.12.26 개정된 내용을 따른다.", clause: "3.1" },
      { text: "제 5 조 보안", clause: "제5조" },
      { text: "○ 계정마다 권한을 나눈다.", clause: "제5조" },
    ]);
    await expect(readPasted("  \n ")).rejects.toThrow(/읽을 글이 없습니다/);
  });

  it("PDF를 따로 실행한 프로세스에서 읽고 임시 파일을 남기지 않는다", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage();
    page.drawText("3.2 The system shall display tracks within 2 seconds.", { x: 50, y: 700, size: 12, font: await doc.embedFont(StandardFonts.Helvetica) });
    const r = await readSourceFile(Buffer.from(await doc.save()));
    expect(r).toMatchObject({ format: "pdf", pages: 1, lines: [{ text: "3.2 The system shall display tracks within 2 seconds.", clause: "3.2" }] });
    const blank = await PDFDocument.create();
    blank.addPage();
    await expect(readSourceFile(Buffer.from(await blank.save()))).rejects.toThrow(/스캔한 문서/);
    await expect(readSourceFile(Buffer.from("%PDF-1.7 broken"))).rejects.toThrow(/PDF를 읽을 수 없습니다/);
    await expect(readSourceFile(Buffer.from("plain"))).rejects.toThrow(/PDF가 아닙니다/);
    expect(fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith("adg-read-"))).toEqual([]);
  });

  const sample = path.resolve(__dirname, "../../reference/format/2024-6/별첨1-4. SW기술문서-02 소프트웨어요구사항 명세서(SRS).hwpx");
  it.skipIf(!findRhwp() || !fs.existsSync(sample))("한글 문서의 본문을 읽는다", async () => {
    const r = await readSourceFile(fs.readFileSync(sample));
    expect(r.format).toBe("hwpx");
    expect(r.lines).toContainEqual({ text: "AAA체계 AAC-601K는 작전모드, 훈련모드, 정비모드로 구분된다.", clause: "2.1" });
  });
});

describe("한글 표의 머리글 맞춤", () => {
  const tables = [
    table([["구분", "명칭", "설계식별자"], ["CSC", "통신 CSC", "D-A-SFR-100"]]),
    table([["컴포넌트", "단위 모듈"], ["항적 관리", "항적 생성"], ["", "항적 삭제"], ["전시", "-"]]),
    table([["번호", "요구 내용"], ["SYS-001", "표적을 표시한다"], ["SYS-SSR-2", "계정을 관리한다"], ["R-SRV-SFR-101", "규칙대로"], ["소계", "x"]]),
  ];
  it("규칙으로 모르는 표만 모으고, 맞춤을 주면 그 표도 읽는다(규칙으로 읽는 결과는 그대로)", () => {
    expect(unknownTables(tables).map((u) => [u.header, u.rows])).toEqual([[["번호", "요구내용"], 4], [["컴포넌트", "단위모듈"], 3]]);
    expect(extractFromTables(tables).units.map((u) => u.name)).toEqual(["통신 CSC"]);
    const r = extractFromTables(tables, [
      { header: ["컴포넌트", "단위모듈"], kind: "pairs", columns: { csc: 0, csu: 1 } },
      { header: ["번호", "요구내용"], kind: "requirements", columns: { id: 0, title: 1 } },
    ]);
    expect(r.units.map((u) => [u.level, u.name, u.parentName])).toEqual([["CSC", "통신 CSC", null], ["CSC", "항적 관리", null], ["CSU", "항적 생성", "항적 관리"], ["CSU", "항적 삭제", "항적 관리"], ["CSC", "전시", null]]);
    expect(r.requirements.map((q) => [q.id, q.category])).toEqual([["SYS-001", "SFR"], ["SYS-SSR-2", "SSR"], ["R-SRV-SFR-101", "SFR"]]);
    expect(r.warnings.join()).toContain("2건은 문서의 식별자 그대로");
  });
});

describe("문서에 묻기: 자료 고르기", () => {
  it("드문 글자가 겹치는 자료를 앞에 두고, 겹치지 않는 자료는 빼며, 날짜를 풀어 써도 아는 수치로 본다", () => {
    const list = [...Array.from({ length: 20 }, (_, i) => ({ id: `n${i}`, text: `시험 요구사항 ${i} 확인` })), { id: "hit", text: "시험 장소는 개발실" }, { id: "none", text: "zz" }];
    const r = rankPassages("시험 장소는 어디?", list, 5);
    expect(r[0].id).toBe("hit");
    expect(r).toHaveLength(5);
    expect(rankPassages("시험 장소", list, 50).some((c) => c.id === "none")).toBe(false);
    expect(numbers(withDateParts("2027.03.29"))).toEqual(expect.arrayContaining(["2027", "3", "03", "29"]));
  });
});

describe("작성 돕기 AI: API", () => {
  let admin: Api;
  let fake: http.Server;
  let reply: (sent: string) => unknown = () => ({});
  let sent: string[] = [];
  let P: string;
  let other: string;
  let device: string;
  let sysReq: string;
  let testId: string;
  let sectionId: string;
  let doc: string;
  let viewer: (path: string, body?: object) => request.Test;
  const totals = async () => {
    const out: number[] = [];
    for (const t of ["content_block_revisions", "requirement_items", "test_cases", "software_units", "traceability_links"]) out.push(Number((await pool.query(`SELECT COUNT(*) AS n FROM ${t}`)).rows[0].n));
    return out;
  };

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
    other = (await admin.post("/projects", { name: uniq("다른 사업") }).expect(201)).body.id;
    await admin.post(`/projects/${other}/requirements`, { category: "SFR", title: "다른 사업의 비밀 요구사항", description: "레이더 비밀" }).expect(201);
    P = (await admin.post("/projects", { name: "작성 AI 시험 사업" }).expect(201)).body.id; // 시각이 든 이름(uniq)은 때에 따라 "77"이 들어가 아래의 "근거에 없는 숫자" 시험이 깨진다
    device = uniq("DEV");
    await admin.post(`/projects/${P}/devices`, { id: device, name: "표적처리서버" }).expect(201);
    sysReq = (await admin.post(`/projects/${P}/requirements`, { category: "SFR", title: "표적 표시", description: "표적 정보는 2초 이내에 표시하여야 한다." }).expect(201)).body.id;
    testId = (await admin.post(`/projects/${P}/test-cases`, { category: "SFR", description: "표적 표시 시험" }).expect(201)).body.id;
    await admin.put(`/projects/${P}/documents`, [{ documentTypeCode: "SDP", status: "PLANNED" }]).expect(200);
    doc = (await admin.get(`/projects/${P}/documents`).expect(200)).body[0].id;
    const detail = (await admin.get(`/projects/${P}/documents/${doc}`).expect(200)).body as { sections: { id: string; contentLock: string | null; guidance: string | null }[] };
    sectionId = detail.sections.find((s) => (!s.contentLock || s.contentLock === "NONE") && s.guidance)!.id;
    await addTextBlock(admin, sectionId, "형상관리는 깃 저장소로 하고 백업은 매일 3시에 한다.");
    await admin.put("/llm-settings", { baseUrl: `http://127.0.0.1:${(fake.address() as { port: number }).port}/v1`, model: "m" }).expect(200);
    const email = `${uniq("author")}@example.com`;
    const user = (await admin.post("/users", { name: "보기", email, role: "REVIEWER", password: "viewer-pass-1" }).expect(201)).body;
    await admin.post(`/projects/${P}/members`, { userId: user.id }).expect(201);
    const token = (await request(testServer).post("/api/v1/auth/login").send({ email, password: "viewer-pass-1" }).expect(200)).body.accessToken;
    viewer = (p, body = {}) => request(testServer).post(`/api/v1${p}`).set("Authorization", `Bearer ${token}`).send(body);
  });
  beforeEach(() => void (sent = []));
  afterAll(async () => {
    await pool.query(`DELETE FROM llm_settings`);
    fake.close();
  });

  it("시험 명세 초안: 연결된 요구사항이 있어야 하고, 지어낸 수치를 비우고, 없는 행은 버리고, 저장하지 않는다", async () => {
    await admin.post(`/projects/${P}/test-cases/${testId}/ai-draft`, {}).expect(422);
    await admin.post("/traceability-links", { requirementId: sysReq, testId }).expect(201);
    reply = () => ({
      purpose: "표적 표시 시간을 확인한다.",
      steps: [{ procedure: "1. 표적을 30회 입력한다.", expected: "2초 이내에 표시된다." }],
      preconditions: [{ row: "P1", condition: "통제 인자 또는 초기자료", content: "표적 없음" }, { row: "P2", condition: "", content: "〔〕" }, { row: "P99", condition: "x", content: "x" }, { row: "P1", condition: "또", content: "또" }],
      inputs: [{ row: "C1", condition: "", content: "엉뚱한 표" }],
      expected: [{ row: "E1", content: "" }],
      criteria: [{ row: "C1", content: "[허용 오차] 이내" }],
    });
    const before = await totals();
    const r = (await admin.post(`/projects/${P}/test-cases/${testId}/ai-draft`, { description: "표적 표시 시험" }).expect(200)).body;
    expect(r).toMatchObject({
      model: "m", steps: [{ procedure: "표적을 〔값〕회 입력한다.", expected: "2초 이내에 표시된다." }], preconditions: [{ row: 0, condition: "", content: "표적 없음" }],
      inputs: [], expected: [], criteria: [{ row: 0, content: "〔허용 오차〕 이내" }], requirements: [sysReq],
    });
    expect(await totals()).toEqual(before);
    await admin.post(`/projects/${other}/test-cases/${testId}/ai-draft`, {}).expect(404);
    await viewer(`/projects/${P}/test-cases/${testId}/ai-draft`).expect(403);
  });

  it("요구사항 뽑기: 본문은 원문 그대로이고, 범위를 벗어난 번호·겹친 범위는 버리고, 이미 있는 글을 알린다", async () => {
    reply = () => ({ items: [{ from: "L3", to: "L3", title: "표적 5개 표시", kind: "FUNCTION" }, { from: "L2", to: "L2", title: "계정 관리", kind: "SECURITY" }, { from: "L2", to: "L2", title: "또", kind: "SECURITY" }, { from: "L9", to: "L9", title: "없음", kind: "FUNCTION" }, { from: "L3", to: "L1", title: "거꾸로", kind: "FUNCTION" }, { from: "L1", to: "L1", title: "경보 이력", kind: "FUNCTION" }] });
    const lines = ["3.1 보안", "가. 계정을 관리하여야 한다.", "표적 정보는 2초 이내에 표시하여야 한다."];
    const before = await totals();
    const r = (await admin.post(`/projects/${P}/ai-extract-requirements`, { lines }).expect(200)).body;
    expect(r.items).toEqual([
      { lines: [1], title: "계정 관리", text: "계정을 관리하여야 한다.", category: "SSR", subcategory: "SECURITY", existing: null },
      { lines: [2], title: "", text: lines[2], category: "SFR", subcategory: "FUNCTION", existing: sysReq },
    ]);
    expect(await totals()).toEqual(before);
    reply = () => ({ items: [{ from: "1", to: "1", title: "계정 관리", kind: "SECURITY" }] }); // 줄의 기호가 아니라 순번을 쓴 답은 받지 않는다
    await admin.post(`/projects/${P}/ai-extract-requirements`, { lines }).expect(422);
    await admin.post(`/projects/${P}/ai-extract-requirements`, { lines: [] }).expect(422);
    await viewer(`/projects/${P}/ai-extract-requirements`, { lines }).expect(403);
  });

  it("SW 요구사항 도출: 등록한 CSCI로만, 지어낸 성능값은 비우고, 이미 있는 것은 뺀다", async () => {
    const sw = (await admin.post(`/projects/${P}/requirements`, { category: "SFR", title: "표적 저장", deviceId: device, parentRequirementIds: [sysReq] }).expect(201)).body.id;
    reply = () => ({ software: "yes", why: "", items: [
      { csci: "C1", title: "표적 전송", description: "표적처리서버는 1초 이내에 전송하여야 한다.", kind: "FUNCTION", reason: "처리 담당" },
      { csci: "C1", title: "표적 저장", description: "이미 있다.", kind: "FUNCTION", reason: "" },
      { csci: "C7", title: "없는 CSCI", description: "x", kind: "FUNCTION", reason: "" },
    ] });
    const body = { title: "표적 표시", description: "표적 정보는 2초 이내에 표시하여야 한다." };
    const r = (await admin.post(`/projects/${P}/requirements/${sysReq}/ai-derive`, body).expect(200)).body;
    expect(r.items).toEqual([{ deviceId: device, deviceName: "표적처리서버", title: "표적 전송", description: "표적처리서버는 〔값〕초 이내에 전송하여야 한다.", category: "SFR", subcategory: "FUNCTION", reason: "처리 담당" }]);
    reply = () => ({ software: "no", why: "장비의 일이다.", items: [{ csci: "C1", title: "억지", description: "x", kind: "FUNCTION", reason: "" }] });
    expect((await admin.post(`/projects/${P}/requirements/${sysReq}/ai-derive`, body).expect(200)).body).toMatchObject({ items: [], note: "장비의 일이다." });
    const pack = (await admin.post(`/projects/${P}/requirements`, { category: "ETR", subcategory: "PACKAGING", title: "포장" }).expect(201)).body.id;
    sent = [];
    expect((await admin.post(`/projects/${P}/requirements/${pack}/ai-derive`, body).expect(200)).body.items).toEqual([]);
    expect(sent).toEqual([]); // 체계에만 두는 구분은 묻지 않는다
    await admin.post(`/projects/${P}/requirements/${sw}/ai-derive`, body).expect(422);
    await admin.post(`/projects/${other}/requirements/${sysReq}/ai-derive`, body).expect(404);
  });

  const upload = (p: string, data: Buffer, name: string) => request(testServer).post(`/api/v1${p}`).set("Authorization", `Bearer ${admin.token}`).attach("files", data, name);
  it("소스 코드: 이름과 형식은 서버가 뽑고, 설명만 AI가 쓰며, 코드에 없는 수치가 든 설명은 버린다", async () => {
    const r = (await upload(`/projects/${P}/code-functions`, Buffer.from("/* 더한다 */\nint add(int a, int b) { return a + b; }\nint n;"), "계산.c").expect(200)).body;
    expect(r).toMatchObject({ files: 1, skipped: [], truncated: false, items: [{ kind: "변수", type: "int", name: "n" }, { kind: "함수", type: "int", name: "add()", comment: "더한다", file: "계산.c" }] });
    await upload(`/projects/${P}/code-functions`, Buffer.from("x"), "a.exe").expect(422);
    reply = () => ({ items: [{ ref: "F2", text: "두 수를 더한다." }, { ref: "F1", text: "최대 99개를 담는다." }] });
    const items = r.items.map(({ file: _f, ...x }: { file: string }) => x);
    expect((await admin.post(`/projects/${P}/ai-describe-code`, { items }).expect(200)).body.descriptions).toEqual(["", "두 수를 더한다."]);
  });

  it("문서에 묻기: 이 사업의 글만 보내고, 근거 없는 답은 버리고, 보기 역할도 쓴다", async () => {
    reply = (t) => ({ answer: "매일 3시에 한다.", sources: [/(S\d+): \[SDP[^\n]*백업/.exec(t)?.[1] ?? "S1", "S999"] });
    const before = await totals();
    const r = (await viewer(`/projects/${P}/ai-ask`, { question: "표적 정보 백업은 언제 하나?" }).expect(200)).body;
    expect(r.answer).toBe("매일 3시에 한다.");
    expect(r.sources).toHaveLength(1);
    expect(r.sources[0]).toMatchObject({ kind: "document", documentId: doc, documentTypeCode: "SDP", sectionId, field: "본문" });
    expect(sent[0]).not.toContain("비밀");
    expect(sent[0]).toContain(`[요구사항 ${sysReq}]`);
    expect(await totals()).toEqual(before);
    reply = () => ({ answer: "그럴 것이다.", sources: [] });
    expect((await admin.post(`/projects/${P}/ai-ask`, { question: "백업은 언제 하나?" }).expect(200)).body).toMatchObject({ answer: "", sources: [] });
    reply = () => ({ answer: "매일 77시에 한다.", sources: ["S1"] });
    await admin.post(`/projects/${P}/ai-ask`, { question: "백업은 언제 하나?" }).expect(422);
    await admin.post(`/projects/${other}/ai-ask`, { question: "백업은?", documentId: doc }).expect(422); // 다른 프로젝트의 문서는 찾지 않는다
  });

  it("캡션·사유·용어: 한 줄 제안만 하고 저장하지 않는다", async () => {
    const block = (await admin.post(`/sections/${sectionId}/blocks`, { blockType: "TABLE", scope: "LOCAL", orderIndex: 98 }).expect(201)).body;
    const blockId = block.id;
    const before = await totals();
    reply = () => ({ caption: "표 1. 장비 목록." });
    expect((await admin.post(`/blocks/${blockId}/ai-caption`, { columns: ["이름"], rows: [["서버"]] }).expect(200)).body.caption).toBe("장비 목록");
    await admin.post(`/blocks/${blockId}/ai-caption`, { columns: [""], rows: [] }).expect(422);
    reply = () => ({ reasons: ["DB를 쓰지 않는다.", "DB를 쓰지 않는다.", "규정 제77조에 따른다."] });
    expect((await admin.post(`/sections/${sectionId}/ai-reason`, { action: "not-applicable", note: "DB 없음" }).expect(200)).body.reasons).toEqual(["DB를 쓰지 않는다."]);
    expect((await admin.post(`/projects/${P}/ai-document-reason`, { documentTypeCode: "DBDD", action: "exclude" }).expect(200)).body.reasons).toEqual(["DB를 쓰지 않는다."]);
    await admin.post(`/projects/${P}/ai-document-reason`, { documentTypeCode: "NOPE", action: "exclude" }).expect(404);
    reply = () => ({ items: [{ ref: "T1", text: "변경 이력을 관리하는 저장소." }, { ref: "T2", text: "1999년에 만든 것." }] });
    expect((await admin.post(`/projects/${P}/ai-terms`, { terms: ["깃", "XYZ"] }).expect(200)).body.items).toEqual([
      { term: "깃", description: "변경 이력을 관리하는 저장소.", fromDocuments: true },
      { term: "XYZ", description: "", fromDocuments: false },
    ]);
    expect(await totals()).toEqual(before);
    await viewer(`/sections/${sectionId}/ai-reason`, { action: "delete" }).expect(403);
    await viewer(`/blocks/${blockId}/ai-caption`, {}).expect(403);
  });

  it("관리자가 AI를 끄면 모두 막히지만 원문·코드 읽기는 된다. 쓴 사실만 감사 기록에 남는다", async () => {
    await expect.poll(async () => Number((await pool.query(`SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'AI_ASSIST_USED' AND project_id = $1`, [P])).rows[0].n)).toBeGreaterThan(5);
    const logs = JSON.stringify((await pool.query(`SELECT detail FROM audit_logs WHERE action = 'AI_ASSIST_USED' AND project_id = $1`, [P])).rows);
    expect(logs).toContain("ask-docs");
    expect(logs).not.toContain("백업");
    await admin.put("/llm-settings/enabled", { enabled: false }).expect((r) => { if (r.status >= 300) throw new Error(`끄기 실패 ${r.status}`); });
    sent = [];
    await admin.post(`/projects/${P}/ai-ask`, { question: "백업은 언제 하나?" }).expect(409);
    await admin.post(`/projects/${P}/ai-terms`, { terms: ["깃"] }).expect(409);
    expect(sent).toEqual([]);
    expect((await admin.post(`/projects/${P}/source-text`, { text: "1.1 체계는 켜져야 한다." }).expect(200)).body.lines).toHaveLength(1);
  });
});
