import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { testServer } from "./server";
import { pool } from "../src/db";
import { Api, createProjectWithDoc, getDocumentDetail, loginClient, uniq } from "./helpers";
import { normalizeSpec, statusFromSteps, stepNumbers } from "../src/services/testSpec";
import { subcategoryOf, subcategoryProblem } from "../src/services/requirementSections";
import { testCaption } from "../src/services/requirementDocs";

// 요구사항 연계의 자료: 요구사항 명세(제목·출처·세부 구분)와 설계 결정사항, 시험 명세(STD 7장의 고정 표·절차).
describe("요구사항 연계: 규칙", () => {
  it("시험의 표·그림 캡션은 이름 끝의 '시험'을 겹쳐 쓰지 않는다", () => {
    const t = { id: "T-1", name: "상황도 표시 시험" };
    expect(testCaption(t, "시험 하드웨어/소프트웨어 구성도")).toBe("상황도 표시 시험 하드웨어/소프트웨어 구성도");
    expect(testCaption(t, "시험절차")).toBe("상황도 표시 시험절차");
    expect(testCaption(t, "시험 결과")).toBe("상황도 표시 시험 결과");
    expect(testCaption(t, "관련 요구사항")).toBe("상황도 표시 시험 관련 요구사항");
    expect(testCaption({ id: "T-1", name: "경보 표시" }, "시험절차")).toBe("경보 표시 시험절차");
    expect(testCaption({ id: "T-1", name: " " }, "시험 결과")).toBe("T-1 시험 결과");
    expect(testCaption({ id: "T-1", name: "시험" }, "시험절차")).toBe("시험절차");
  });

  it("세부 구분은 기능구분에 딸려 있고, 비우면 그 기능구분의 기본 절로 간다", () => {
    expect(subcategoryOf("SFR", null).srs).toBe("2.2");
    expect(subcategoryOf("SFR", "STATE_MODE").srs).toBe("2.1");
    expect(subcategoryOf("IEIR", "SECURITY").srs).toBe("2.3"); // 맞지 않는 구분은 기본값
    expect(subcategoryProblem("SSR", "SECURITY", true)).toBeNull();
    expect(subcategoryProblem("SFR", "SECURITY", true)).toMatch(/SSR/);
    expect(subcategoryProblem("ETR", "PACKAGING", true)).toMatch(/체계 요구사항/);
    expect(subcategoryProblem("ETR", "PACKAGING", false)).toBeNull();
    expect(subcategoryProblem("SFR", "NOPE", false)).toMatch(/알 수 없는/);
  });

  it("절차 순번은 본 단계 1, 2…와 가지 단계 n-1, n-2…로 매긴다", () => {
    const b = (branch: boolean) => ({ branch });
    expect(stepNumbers([b(false), b(false), b(true), b(true), b(false), b(true)])).toEqual(["1", "2", "2-1", "2-2", "3", "3-1"]);
    expect(stepNumbers([b(true), b(false)])).toEqual(["1", "2"]);
  });

  it("시험 명세는 어떤 값이 와도 고정 표의 행 수와 글자 값으로 맞춘다", () => {
    const spec = normalizeSpec({ preconditions: [{ condition: "전원", content: 3 }], expected: "x", steps: [{ procedure: "실행", result: "OK", extra: "<script>" }, 7], haltActions: { a: 1 } });
    expect(spec.preconditions).toHaveLength(5);
    expect(spec.preconditions[0]).toEqual({ condition: "전원", content: "" });
    expect(spec.inputs).toHaveLength(9);
    expect(spec.expected).toEqual(["", "", "", ""]);
    expect(spec.criteria).toHaveLength(9);
    expect(spec.steps).toEqual([{ branch: false, procedure: "실행", expected: "", result: "", note: "" }, { branch: false, procedure: "", expected: "", result: "", note: "" }]);
    expect(spec.haltActions).toBe("");
    expect(statusFromSteps([])).toBe("NOT_STARTED");
    expect(statusFromSteps([{ result: "PASS" }, { result: "" }])).toBe("NOT_STARTED");
    expect(statusFromSteps([{ result: "PASS" }, { result: "FAIL" }])).toBe("FAIL");
    expect(statusFromSteps([{ result: "PASS" }, { result: "PASS" }])).toBe("PASS");
  });
});

describe("요구사항 연계: API", () => {
  let api: Api;
  let pid: string;
  const dev = uniq("RLK-HW");

  beforeAll(async () => {
    api = await loginClient();
    pid = (await createProjectWithDoc(api, "SRS", { name: "요구사항연계체계" })).project.id;
    await api.post(`/projects/${pid}/devices`, { id: dev, name: "연계 CSCI", idCode: uniq("K").replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(0, 10) }).expect(201);
  });

  it("고정 목록(세부 구분, 결정사항 절, 시험 명세 행)을 돌려준다", async () => {
    const meta = (await api.get(`/projects/${pid}/requirement-meta`).expect(200)).body;
    expect(meta.subcategories.find((s: { code: string }) => s.code === "SECURITY").srs).toBe("2.8");
    expect(meta.decisionSections.SFR).toBe("2.7.1");
    expect(meta.decisionSections.SQR).toBeUndefined();
    expect(meta.testSpecRows.preconditions).toHaveLength(5);
    expect(meta.testSpecRows.inputs).toHaveLength(9);
    expect(meta.testSpecRows.expected).toHaveLength(4);
    expect(meta.testSpecRows.criteria).toHaveLength(9);
  });

  it("요구사항에 제목·출처·세부 구분·설계 결정사항을 저장하고, 식별자를 바꿔도 남는다", async () => {
    const r = (await api.post(`/projects/${pid}/requirements`, {
      category: "SSR", deviceId: dev, title: "접속 기록", description: "접속 기록을 남긴다.", source: "체계요구사항 3.8", subcategory: "SECURITY",
      designOverview: "감사 로그 모듈로 구현한다.", designDecisions: "기록은 1년 보관\n관리자만 조회",
    }).expect(201)).body;
    expect(r).toMatchObject({ title: "접속 기록", source: "체계요구사항 3.8", subcategory: "SECURITY", designOverview: "감사 로그 모듈로 구현한다." });

    // 기능구분에 맞지 않는 세부 구분, 체계 전용 구분은 거절한다
    await api.post(`/projects/${pid}/requirements`, { category: "SFR", subcategory: "SECURITY" }).expect(422);
    await api.post(`/projects/${pid}/requirements`, { category: "ETR", deviceId: dev, subcategory: "PACKAGING" }).expect(422);
    await api.patch(`/projects/${pid}/requirements/${encodeURIComponent(r.id)}`, { subcategory: "FUNCTION" }).expect(422);

    const renamed = uniq("R-RLK");
    const after = (await api.patch(`/projects/${pid}/requirements/${encodeURIComponent(r.id)}`, { id: renamed, title: "접속 기록 보관", source: "" }).expect(200)).body;
    expect(after).toMatchObject({ id: renamed, title: "접속 기록 보관", source: null, subcategory: "SECURITY", designDecisions: "기록은 1년 보관\n관리자만 조회" });

    // 기능구분만 바꾸면 맞지 않게 된 세부 구분은 비워진다(기본 절로 간다)
    const moved = (await api.patch(`/projects/${pid}/requirements/${encodeURIComponent(renamed)}`, { category: "SFR" }).expect(200)).body;
    expect(moved.subcategory).toBeNull();
  });

  it("시험 명세를 저장하면 고정 표가 채워져 돌아오고 절차별 결과로 상태가 정해진다", async () => {
    const created = (await api.post(`/projects/${pid}/test-cases`, { category: "SFR", deviceId: dev, description: "접속 기록 시험", purpose: "접속 기록이 남는지 확인한다." }).expect(201)).body;
    expect(created.status).toBe("NOT_STARTED");
    expect(created.spec.preconditions).toHaveLength(5);
    expect(created.spec.steps).toEqual([]);
    const path = `/projects/${pid}/test-cases/${encodeURIComponent(created.id)}`;

    const steps = [
      { procedure: "로그인한다.", expected: "첫 화면 표시", result: "PASS" },
      { branch: true, procedure: "틀린 비밀번호로 로그인한다.", expected: "오류 안내", result: "FAIL", note: "안내 문구 없음" },
    ];
    const saved = (await api.patch(path, { spec: { preconditions: [{ condition: "서버 가동", content: "시험 DB" }], expected: ["기록 1건 추가"], steps, haltActions: "화면을 저장한다" }, testDate: "2026-11-20", tester: "홍길동" }).expect(200)).body;
    expect(saved.status).toBe("FAIL");
    expect(saved.testDate).toBe("2026-11-20");
    expect(saved.spec.preconditions[0]).toEqual({ condition: "서버 가동", content: "시험 DB" });
    expect(saved.spec.expected).toEqual(["기록 1건 추가", "", "", ""]);
    expect(saved.spec.steps[1]).toEqual({ branch: true, procedure: "틀린 비밀번호로 로그인한다.", expected: "오류 안내", result: "FAIL", note: "안내 문구 없음" });

    // 고정 표보다 긴 표, 모르는 결과 값은 거절한다
    await api.patch(path, { spec: { expected: ["1", "2", "3", "4", "5"] } }).expect(422);
    await api.patch(path, { spec: { steps: [{ procedure: "x", result: "OK" }] } }).expect(422);

    // 모두 양호면 PASS, 사람이 보류로 둔 것은 결과가 나오기 전까지 그대로
    expect((await api.patch(path, { spec: { steps: steps.map((s) => ({ ...s, result: "PASS" })) } }).expect(200)).body.status).toBe("PASS");
    expect((await api.patch(path, { status: "BLOCKED" }).expect(200)).body.status).toBe("BLOCKED");
    expect((await api.patch(path, { spec: { steps: steps.map((s) => ({ ...s, result: "" })) } }).expect(200)).body.status).toBe("BLOCKED");

    // 식별자를 바꿔도 명세가 따라간다
    const renamed = uniq("T-RLK");
    const after = (await api.patch(path, { id: renamed }).expect(200)).body;
    expect(after.spec.steps).toHaveLength(2);
    expect(after.purpose).toBe("접속 기록이 남는지 확인한다.");
    const listed = (await api.get(`/projects/${pid}/test-cases`).expect(200)).body.find((t: { id: string }) => t.id === renamed);
    expect(listed.spec.steps[1].procedure).toBe("틀린 비밀번호로 로그인한다."); // 명세는 통째로 바뀐다(마지막에 보낸 절차)
    expect(listed.spec.haltActions).toBe("");

    // 프로젝트 이전: 새 칸이 파일에 실려 가고, 가져온 쪽에서도 같은 값으로 읽힌다(다른 프로젝트라 식별자에는 -2가 붙는다)
    const pkg = (await request(testServer).get(`/api/v1/projects/${pid}/package`).set("Authorization", `Bearer ${api.token}`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => cb(null, Buffer.concat(chunks)));
    }).expect(200)).body as Buffer;
    const copyId = (await request(testServer).post(`/api/v1/project-imports`).set("Authorization", `Bearer ${api.token}`).attach("package", pkg, { filename: "pkg.zip", contentType: "application/zip" }).field("mode", "new").field("newName", uniq("연계사본")).expect(201)).body.report.project.id as string;
    const copied = (await api.get(`/projects/${copyId}/test-cases`).expect(200)).body as { id: string; spec: { steps: unknown[] }; tester: string; status: string }[];
    expect(copied).toHaveLength(1);
    expect(copied[0]).toMatchObject({ tester: "홍길동", status: "BLOCKED" });
    expect(copied[0].spec.steps).toHaveLength(2);
    const copiedReqs = (await api.get(`/projects/${copyId}/requirements`).expect(200)).body as { title: string | null; designOverview: string | null }[];
    expect(copiedReqs.some((r) => r.title === "접속 기록 보관" && r.designOverview === "감사 로그 모듈로 구현한다.")).toBe(true);

    // 명세를 비우면 빈 표로 돌아온다
    expect((await api.patch(`/projects/${pid}/test-cases/${encodeURIComponent(renamed)}`, { spec: null }).expect(200)).body.spec.steps).toEqual([]);
  });
});

// 요구사항 자료 → SRS 2장(목록·절별 표·기능 요구사항마다 하위 절)과 3장 추적성 표.
describe("요구사항 연계: SRS 반영", () => {
  let api: Api;
  let pid: string;
  let docId: string;
  const dev = uniq("SRS-HW");

  type Block = { id: string; blockType: string; payload: { caption?: string; columns?: string[]; rows?: string[][]; generator?: { kind: string } } };
  type Section = { id: string; chapterNo: string; title: string; autoGenerated?: boolean; blocks: Block[] };
  const sections = async (): Promise<Section[]> =>
    ((await getDocumentDetail(api, pid, docId)).sections as unknown as (Omit<Section, "blocks"> & { blocks: { id: string; blockType: string; latestRevision: { payload: Block["payload"] } | null }[] })[]).map((s) => ({
      ...s,
      blocks: s.blocks.map((b) => ({ id: b.id, blockType: b.blockType, payload: b.latestRevision?.payload ?? {} })),
    }));
  const sectionOf = async (chapterNo: string) => (await sections()).find((s) => s.chapterNo === chapterNo);
  const autoTable = (s: Section | undefined, kind: string) => s?.blocks.find((b) => b.payload.generator?.kind === kind);

  beforeAll(async () => {
    api = await loginClient();
    const made = await createProjectWithDoc(api, "SRS", { name: "SRS반영체계" });
    pid = made.project.id;
    docId = made.doc.id;
    await api.post(`/projects/${pid}/devices`, { id: dev, name: "반영 CSCI", idCode: uniq("S").replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(0, 10) }).expect(201);
  });

  it("요구사항이 없으면 양식 예시를 그대로 둔다", async () => {
    const s2 = await sectionOf("2");
    expect(s2!.blocks.some((b) => b.payload.generator)).toBe(false);
    expect((await sections()).some((s) => s.chapterNo === "2.2.1")).toBe(false);
  });

  it("요구사항을 등록하면 목록·절별 표·기능 요구사항 절·추적성 표가 만들어진다", async () => {
    const f1 = (await api.post(`/projects/${pid}/requirements`, { category: "SFR", deviceId: dev, title: "에러정정 기능", description: "송수신 에러를 정정한다.", source: "체계요구사항" }).expect(201)).body;
    const f2 = (await api.post(`/projects/${pid}/requirements`, { category: "SFR", deviceId: dev, title: "상태 표시", description: "상태를 표시한다." }).expect(201)).body;
    const sec = (await api.post(`/projects/${pid}/requirements`, { category: "SSR", deviceId: dev, subcategory: "SECURITY", title: "접속 기록", description: "접속 기록을 남긴다." }).expect(201)).body;
    await api.post(`/projects/${pid}/requirements`, { category: "SFR", title: "체계 요구사항", description: "체계 수준" }).expect(201); // 담당 CSCI 없음 → SRS에 넣지 않는다

    const all = await sections();
    const list = autoTable(all.find((s) => s.chapterNo === "2"), "req-list")!;
    expect(list.payload.rows).toEqual([[f1.id, "에러정정 기능"], [f2.id, "상태 표시"], [sec.id, "접속 기록"]].sort((a, b) => a[0].localeCompare(b[0])));

    // 2.2: 기능 요구사항마다 하위 절(제목(식별자))과 세로 표, 양식 예시 표는 사라진다
    const s221 = all.find((s) => s.chapterNo === "2.2.1")!;
    expect(s221.title).toBe(`에러정정 기능(${f1.id})`);
    expect(s221.autoGenerated).toBe(true);
    expect(autoTable(s221, "req-item-spec")!.payload.rows).toEqual([["식별자", f1.id], ["요구사항", "[에러정정 기능]\n송수신 에러를 정정한다."], ["출처", "체계요구사항"]]);
    expect(all.find((s) => s.chapterNo === "2.2.2")!.title).toBe(`상태 표시(${f2.id})`);
    expect(all.find((s) => s.chapterNo === "2.2")!.blocks.filter((b) => b.blockType === "TABLE")).toHaveLength(0);

    // 세부 구분이 절을 정한다: 보안 → 2.8
    expect(autoTable(all.find((s) => s.chapterNo === "2.8"), "req-spec:2.8")!.payload.rows).toEqual([[sec.id, "[접속 기록]\n접속 기록을 남긴다.", ""]]);
    expect(autoTable(all.find((s) => s.chapterNo === "2.7"), "req-spec:2.7")).toBeUndefined(); // 요구사항이 없는 절은 손대지 않는다

    // 3장: 설계·시험이 없으면 추후결정, 연결하면 식별자
    const trace = () => sectionOf("3").then((s) => autoTable(s, "req-trace")!.payload.rows!);
    expect((await trace()).find((r) => r[0] === f1.id)).toEqual([f1.id, "-", "추후결정", "추후결정"]);
    const t = (await api.post(`/projects/${pid}/test-cases`, { category: "SFR", deviceId: dev, description: "에러정정 시험" }).expect(201)).body;
    await api.post(`/traceability-links`, { requirementId: f1.id, testId: t.id }).expect(201);
    expect((await trace()).find((r) => r[0] === f1.id)).toEqual([f1.id, "-", "추후결정", t.id]);

    // 제목을 바꾸면 절 제목과 표가 따라가고, 세부 구분을 바꾸면 절이 옮겨진다
    await api.patch(`/projects/${pid}/requirements/${encodeURIComponent(f2.id)}`, { title: "상태 표시등" }).expect(200);
    expect((await sectionOf("2.2.2"))!.title).toBe(`상태 표시등(${f2.id})`);
    await api.patch(`/projects/${pid}/requirements/${encodeURIComponent(f2.id)}`, { subcategory: "STATE_MODE" }).expect(200);
    expect(await sectionOf("2.2.2")).toBeUndefined();
    expect(autoTable(await sectionOf("2.1"), "req-spec:2.1")!.payload.rows).toEqual([[f2.id, "[상태 표시등]\n상태를 표시한다.", ""]]);

    // 같은 내용으로 다시 저장해도 리비전이 쌓이지 않는다
    const before = (await pool.query(`SELECT count(*) AS n FROM content_block_revisions WHERE block_id = $1`, [list.id])).rows[0].n;
    await api.patch(`/projects/${pid}/requirements/${encodeURIComponent(sec.id)}`, { source: "" }).expect(200);
    expect((await pool.query(`SELECT count(*) AS n FROM content_block_revisions WHERE block_id = $1`, [list.id])).rows[0].n).toBe(before);

    // 사람이 표를 직접 고치면 그 표는 더 이상 덮어쓰지 않는다
    const s28 = (await sectionOf("2.8"))!;
    const table = autoTable(s28, "req-spec:2.8")!;
    await api.post(`/blocks/${table.id}/revisions`, { payload: { caption: "보안 요구사항", columns: ["식별자", "요구사항", "출처"], rows: [["직접", "고친 표", ""]] } }).expect(201);
    await api.patch(`/projects/${pid}/requirements/${encodeURIComponent(sec.id)}`, { title: "접속 기록 보관" }).expect(200);
    expect((await sectionOf("2.8"))!.blocks.find((b) => b.id === table.id)!.payload.rows).toEqual([["직접", "고친 표", ""]]);

    // 식별자를 바꾸면 절이 새 식별자를 따라간다(지우고 새로 만들지 않는다)
    const sectionId = (await sectionOf("2.2.1"))!.id;
    const renamed = uniq("R-SRS");
    await api.patch(`/projects/${pid}/requirements/${encodeURIComponent(f1.id)}`, { id: renamed }).expect(200);
    const moved = (await sectionOf("2.2.1"))!;
    expect(moved.id).toBe(sectionId);
    expect(moved.title).toBe(`에러정정 기능(${renamed})`);

    // 요구사항을 지우면 그 절이 사라지고 목록에서도 빠진다
    await api.delete(`/projects/${pid}/requirements/${encodeURIComponent(renamed)}?confirm=true`).expect(204);
    expect(await sectionOf("2.2.1")).toBeUndefined();
    expect(autoTable(await sectionOf("2"), "req-list")!.payload.rows!.some((r) => r[0] === renamed)).toBe(false);
  });
});

// 설계 결정사항(요구사항당 한 건) → SDD 2.7.x 기능구분별 표, 5장 추적성 표.
describe("요구사항 연계: SDD 반영", () => {
  it("결정사항을 적은 요구사항만 기능구분별 절의 표에 들어가고, 5장은 설계 식별자 기준으로 만들어진다", async () => {
    const api = await loginClient();
    const { project, doc } = await createProjectWithDoc(api, "SDD", { name: "SDD반영체계" });
    const pid = project.id as string;
    const dev = uniq("SDD-HW");
    await api.post(`/projects/${pid}/devices`, { id: dev, name: "설계 CSCI", idCode: uniq("D").replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(0, 10) }).expect(201);
    type Sec = { chapterNo: string; blocks: { blockType: string; latestRevision: { payload: { rows?: string[][]; generator?: { kind: string } } } | null }[] };
    const rowsOf = async (chapterNo: string, kind: string) =>
      ((await getDocumentDetail(api, pid, doc.id)).sections as unknown as Sec[]).find((s) => s.chapterNo === chapterNo)?.blocks.find((b) => b.latestRevision?.payload.generator?.kind === kind)?.latestRevision?.payload.rows;

    const r1 = (await api.post(`/projects/${pid}/requirements`, { category: "SFR", deviceId: dev, title: "에러정정 기능", designOverview: "FEC 모듈로 구현한다.", designDecisions: "RS 부호 사용\n○ 인터리빙 적용\n\n" }).expect(201)).body;
    const r2 = (await api.post(`/projects/${pid}/requirements`, { category: "SFR", deviceId: dev, title: "결정 전 요구사항" }).expect(201)).body;
    const q = (await api.post(`/projects/${pid}/requirements`, { category: "SQR", deviceId: dev, title: "신뢰성", designOverview: "양식에 칸이 없다" }).expect(201)).body;

    expect(await rowsOf("2.7.1", "req-decision:2.7.1")).toEqual([[r1.id, "[요구사항 : 에러정정 기능]\nFEC 모듈로 구현한다.\n[설계결정사항]\n○ RS 부호 사용\n○ 인터리빙 적용"]]);
    expect(await rowsOf("2.7.4", "req-decision:2.7.4")).toBeUndefined(); // 결정사항이 없는 절은 손대지 않는다
    const all = ((await getDocumentDetail(api, pid, doc.id)).sections as unknown as Sec[]);
    expect(all.find((s) => s.chapterNo === "2.7")!.blocks.filter((b) => b.blockType === "TABLE")).toHaveLength(0); // 2.7 머리의 예시 표는 지운다
    expect(JSON.stringify(all)).not.toContain("양식에 칸이 없다"); // 품질·기타는 SDD에 칸이 없다

    // 5장: 설계가 연결되면 그 식별자, 없으면 추후결정
    const d = (await api.post(`/projects/${pid}/design-items`, { type: "STRUCTURE", category: "SFR", deviceId: dev }).expect(201)).body;
    await api.post(`/traceability-links`, { requirementId: r1.id, designId: d.id }).expect(201);
    expect(await rowsOf("5", "req-trace")).toEqual([[d.id, r1.id, "추후결정"], ...[r2.id, q.id].sort().map((id) => ["추후결정", id, "추후결정"])]);

    // 결정사항을 비우면 표에서 빠지고, 남은 것이 없으면 "해당 사항 없음"
    await api.patch(`/projects/${pid}/requirements/${encodeURIComponent(r1.id)}`, { designOverview: null, designDecisions: "" }).expect(200);
    expect(await rowsOf("2.7.1", "req-decision:2.7.1")).toEqual([["해당 사항 없음", ""]]);
  });
});

// 시험 케이스(시험 명세) → STD 4.2 시험 목록, 7.n 시험별 절(아홉 단락), 9장 추적성 표.
describe("요구사항 연계: STD 반영", () => {
  it("시험 케이스마다 7장에 절이 만들어지고 명세·절차·결과가 표로 들어간다", async () => {
    const api = await loginClient();
    const { project, doc } = await createProjectWithDoc(api, "STD", { name: "STD반영체계" });
    const pid = project.id as string;
    const dev = uniq("STD-HW");
    await api.post(`/projects/${pid}/devices`, { id: dev, name: "시험 CSCI", idCode: uniq("T").replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(0, 10) }).expect(201);
    type Payload = { rows?: string[][]; markdown?: string; generator?: { kind: string } };
    type Sec = { id: string; chapterNo: string; title: string; autoGenerated?: boolean; blocks: { id: string; blockType: string; latestRevision: { payload: Payload } | null }[] };
    const sections = async () => (await getDocumentDetail(api, pid, doc.id)).sections as unknown as Sec[];
    const block = (all: Sec[], chapterNo: string, kind: string) => all.find((s) => s.chapterNo === chapterNo)?.blocks.find((b) => b.latestRevision?.payload.generator?.kind === kind)?.latestRevision?.payload;

    const req = (await api.post(`/projects/${pid}/requirements`, { category: "SFR", deviceId: dev, title: "에러정정 기능", description: "에러를 정정한다." }).expect(201)).body;
    const t1 = (await api.post(`/projects/${pid}/test-cases`, {
      category: "SFR", deviceId: dev, description: "에러정정 시험", purpose: "에러 정정이 되는지 확인한다.",
      spec: {
        preconditions: [{ condition: "전원 인가", content: "초기화 완료" }],
        expected: ["에러 0건"],
        steps: [{ procedure: "프로그램을 실행한다.", expected: "창 표시" }, { branch: true, procedure: "실행에 실패한 경우", expected: "오류 메시지" }, { procedure: "데이터를 송신한다.", expected: "수신 확인" }],
        haltActions: "중요자료 기록\n2. 시험 장비 정지",
      },
    }).expect(201)).body;
    const rel = (await api.post(`/projects/${pid}/test-cases`, { category: "SQR", deviceId: dev, description: "신뢰성 시험" }).expect(201)).body;
    await api.post(`/traceability-links`, { requirementId: req.id, testId: t1.id }).expect(201);

    let all = await sections();
    expect(block(all, "4.2", "test-list")!.rows).toEqual([["시험 CSCI", "-", "에러정정 시험", t1.id], ["시험 CSCI", "-", "신뢰성 시험", rel.id]].sort((a, b) => a[3].localeCompare(b[3])));
    // 7.1: 신뢰성 시험(SQR)은 절을 만들지 않으므로 시험은 하나
    expect(all.find((s) => s.chapterNo === "7.1")!.title).toBe(`${t1.id}(에러정정 시험)`);
    expect(all.some((s) => s.chapterNo === "7.2")).toBe(false);
    expect(all.filter((s) => s.chapterNo.startsWith("7.1.")).map((s) => `${s.chapterNo} ${s.title}`)).toEqual([
      "7.1.1 요구사항", "7.1.2 선행 조건", "7.1.2.1 하드웨어/소프트웨어 구성도", "7.1.2.2 시험 수행을 위한 선행조건", "7.1.3 시험 입력자료", "7.1.4 시험 예상 결과",
      "7.1.5 결과 평가를 위한 기준", "7.1.6 시험 절차", "7.1.6.1 시험절차", "7.1.6.2 프로그램 정지나 결함발생 시 취해야 할 행동", "7.1.7 가정 및 제약사항", "7.1.8 시험결과", "7.1.9 직면한 문제점",
    ]);
    expect(block(all, "7", "test-intro")!.markdown).toContain("세부 시험절차");
    expect(block(all, "7.1", "test-purpose")!.markdown).toBe("에러 정정이 되는지 확인한다.");
    expect(block(all, "7.1.1", "test-req")!.rows).toEqual([[req.id, "[에러정정 기능]\n에러를 정정한다."]]);
    expect(block(all, "7.1.2.2", "test-pre")!.rows![0]).toEqual(["통제 인자, 또는 초기자료", "전원 인가", "초기화 완료"]);
    expect(block(all, "7.1.2.2", "test-pre")!.rows![1]).toEqual(["시험 케이스용 하드웨어 조건", "추후결정", ""]);
    expect(block(all, "7.1.3", "test-input")!.rows).toHaveLength(9);
    expect(block(all, "7.1.4", "test-expected")!.rows![0]).toEqual(["정상적인 자료 입력 시", "에러 0건"]);
    expect(block(all, "7.1.5", "test-criteria")!.rows).toHaveLength(9);
    expect(block(all, "7.1.6.1", "test-steps")!.rows).toEqual([["1", "프로그램을 실행한다.", "창 표시"], ["1-1", "실행에 실패한 경우", "오류 메시지"], ["2", "데이터를 송신한다.", "수신 확인"]]);
    expect(block(all, "7.1.6.2", "test-halt")!.markdown).toBe("1. 중요자료 기록\n2. 시험 장비 정지");
    expect(block(all, "7.1.7", "test-assume")!.markdown).toBe("해당 사항 없음");
    expect(block(all, "7.1.8", "test-result-summary")!.markdown).toBe("시험 전");
    expect(block(all, "7.1.8", "test-result-steps")!.rows![0]).toEqual(["1", "프로그램을 실행한다.", "시험 전", ""]);
    expect(all.find((s) => s.chapterNo === "7.1.2.1")!.blocks[0].blockType).toBe("DIAGRAM"); // 구성도 자리
    expect(block(all, "9", "req-trace")!.rows).toEqual([[t1.id, req.id, "추후결정"], [rel.id, "추후결정", "추후결정"]].sort((a, b) => a[0].localeCompare(b[0])));

    // 결과를 적으면 결과 표와 수행 정보가 따라간다
    const steps = t1.spec.steps.map((s: object, i: number) => ({ ...s, result: i === 1 ? "FAIL" : "PASS", note: i === 1 ? "메시지 없음" : "" }));
    await api.patch(`/projects/${pid}/test-cases/${encodeURIComponent(t1.id)}`, { spec: { ...t1.spec, steps }, testDate: "2026-11-20", tester: "홍길동", resultSummary: "가지 단계에서 불량" }).expect(200);
    all = await sections();
    expect(block(all, "7.1.8", "test-result-steps")!.rows![1]).toEqual(["1-1", "실행에 실패한 경우", "불량", "메시지 없음"]);
    expect(block(all, "7.1.8", "test-result-info")!.rows).toEqual([["2026-11-20", "추후결정", "홍길동", "추후결정"]]);
    expect(block(all, "7.1.8", "test-result-summary")!.markdown).toBe("가지 단계에서 불량");

    // 식별자를 바꾸면 절이 따라가고, 시험을 지우면 그 절 전체가 사라진다
    const sectionId = all.find((s) => s.chapterNo === "7.1")!.id;
    const renamed = uniq("T-STD");
    await api.patch(`/projects/${pid}/test-cases/${encodeURIComponent(t1.id)}`, { id: renamed }).expect(200);
    all = await sections();
    expect(all.find((s) => s.chapterNo === "7.1")).toMatchObject({ id: sectionId, title: `${renamed}(에러정정 시험)` });
    await api.delete(`/projects/${pid}/test-cases/${encodeURIComponent(renamed)}?confirm=true`).expect(204);
    all = await sections();
    expect(all.some((s) => s.chapterNo.startsWith("7.1"))).toBe(false);
    expect(block(all, "4.2", "test-list")!.rows).toEqual([["시험 CSCI", "-", "신뢰성 시험", rel.id]]);
  });
});

// 체계 요구사항(담당 CSCI 없음)과 상위 요구사항 여러 개 → SSRS 3장·5장, SRS 3장, 할당 누락 점검.
describe("요구사항 연계: 체계 요구사항과 SSRS", () => {
  it("체계 요구사항은 SSRS의 절에 들어가고, SW 요구사항은 상위 요구사항을 여러 개 가질 수 있다", async () => {
    const api = await loginClient();
    const { project, doc } = await createProjectWithDoc(api, "SSRS", { name: "SSRS반영체계" });
    const pid = project.id as string;
    const dev = uniq("SYS-HW");
    await api.post(`/projects/${pid}/devices`, { id: dev, name: "체계 CSCI", idCode: uniq("Y").replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(0, 10) }).expect(201);
    type Sec = { chapterNo: string; blocks: { latestRevision: { payload: { rows?: string[][]; generator?: { kind: string } } } | null }[] };
    const rowsOf = async (chapterNo: string, kind: string) =>
      ((await getDocumentDetail(api, pid, doc.id)).sections as unknown as Sec[]).find((s) => s.chapterNo === chapterNo)?.blocks.find((b) => b.latestRevision?.payload.generator?.kind === kind)?.latestRevision?.payload.rows;

    const s1 = (await api.post(`/projects/${pid}/requirements`, { category: "SFR", title: "체계 능력", description: "체계가 통신한다." }).expect(201)).body;
    const s2 = (await api.post(`/projects/${pid}/requirements`, { category: "ETR", subcategory: "PACKAGING", title: "포장" }).expect(201)).body;
    const sw = (await api.post(`/projects/${pid}/requirements`, { category: "SFR", deviceId: dev, title: "송신 기능", parentRequirementIds: [s1.id, s2.id] }).expect(201)).body;
    expect(sw.parentRequirementIds).toEqual([s1.id, s2.id].sort());
    expect(sw.parentRequirementId).toBe([s1.id, s2.id].sort()[0]); // 예전 칸은 첫 상위 요구사항

    // SSRS: 세부 구분이 절을 정하고, SW 요구사항은 넣지 않는다
    expect(await rowsOf("3.2", "req-spec:3.2")).toEqual([[s1.id, "[체계 능력]\n체계가 통신한다.", ""]]);
    expect(await rowsOf("3.15", "req-spec:3.15")).toEqual([[s2.id, "[포장]", ""]]);
    expect(await rowsOf("5", "req-trace")).toEqual([[s1.id, "체계 능력", sw.id], [s2.id, "포장", sw.id]].sort((a, b) => a[0].localeCompare(b[0])));

    // 목록·추적표에 여러 상위 요구사항과 할당 대상이 나온다
    const listed = ((await api.get(`/projects/${pid}/requirements`).expect(200)).body as { id: string; parentRequirementIds: string[] }[]).find((r) => r.id === sw.id)!;
    expect(listed.parentRequirementIds).toEqual([s1.id, s2.id].sort());
    const matrix = (await api.get(`/projects/${pid}/traceability-matrix`).expect(200)).body as { requirement: { id: string; allocatedTo: string[] } }[];
    expect(matrix.find((m) => m.requirement.id === s1.id)!.requirement.allocatedTo).toEqual([sw.id]);

    // 상위 요구사항을 하나로 줄이면 할당되지 않은 체계 요구사항이 생기고 점검이 경고한다
    await api.patch(`/projects/${pid}/requirements/${encodeURIComponent(sw.id)}`, { parentRequirementIds: [s1.id] }).expect(200);
    expect((await rowsOf("5", "req-trace"))!.find((r) => r[0] === s2.id)![2]).toBe("추후결정");
    const checks = (await api.get(`/projects/${pid}/documents/${doc.id}/checks`).expect(200)).body as { findings: { code: string; message: string }[] };
    expect(checks.findings.find((f) => f.code === "REQUIREMENT_UNALLOCATED")!.message).toContain(s2.id);

    // 자기 자신·다른 프로젝트의 요구사항은 상위로 둘 수 없다
    await api.patch(`/projects/${pid}/requirements/${encodeURIComponent(sw.id)}`, { parentRequirementIds: [sw.id] }).expect(422);
    const other = (await createProjectWithDoc(api, "SRS")).project.id as string;
    const foreign = (await api.post(`/projects/${other}/requirements`, { category: "SFR", title: "남의 것" }).expect(201)).body;
    await api.patch(`/projects/${pid}/requirements/${encodeURIComponent(sw.id)}`, { parentRequirementIds: [foreign.id] }).expect(422);

    // 체계 요구사항의 식별자를 바꾸면 상위 요구사항 목록이 따라간다
    const renamed = uniq("R-SYS");
    await api.patch(`/projects/${pid}/requirements/${encodeURIComponent(s1.id)}`, { id: renamed }).expect(200);
    const after = ((await api.get(`/projects/${pid}/requirements`).expect(200)).body as { id: string; parentRequirementIds: string[]; parentRequirementId: string }[]).find((r) => r.id === sw.id)!;
    expect(after.parentRequirementIds).toEqual([renamed]);
    expect(after.parentRequirementId).toBe(renamed);
  });
});

// Use Case 등록·연결 → SRS "관련 Use Case" 칸과 부록A 목록. 그리고 자료가 빈 항목의 점검 경고.
describe("요구사항 연계: Use Case와 점검", () => {
  it("Use Case를 등록해 요구사항에 연결하면 SRS 표에 칸이 생기고 부록A에 목록이 들어간다", async () => {
    const api = await loginClient();
    const { project, doc } = await createProjectWithDoc(api, "SRS", { name: "UC반영체계" });
    const pid = project.id as string;
    const dev = uniq("UC-HW");
    const code = uniq("U").replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(0, 10);
    await api.post(`/projects/${pid}/devices`, { id: dev, name: "UC CSCI", idCode: code }).expect(201);
    type Sec = { chapterNo: string; blocks: { latestRevision: { payload: { columns?: string[]; rows?: string[][]; generator?: { kind: string } } } | null }[] };
    const tableOf = async (chapterNo: string, kind: string) =>
      ((await getDocumentDetail(api, pid, doc.id)).sections as unknown as Sec[]).find((s) => s.chapterNo === chapterNo)?.blocks.find((b) => b.latestRevision?.payload.generator?.kind === kind)?.latestRevision?.payload;

    const req = (await api.post(`/projects/${pid}/requirements`, { category: "SSR", deviceId: dev, title: "접속 통제" }).expect(201)).body;
    expect((await tableOf("2.7", "req-spec:2.7"))!.columns).toEqual(["식별자", "요구사항", "출처"]); // Use Case가 없으면 칸도 없다

    expect((await api.get(`/projects/${pid}/use-cases/next-code?category=SSR&deviceId=${encodeURIComponent(dev)}`).expect(200)).body.code).toBe(`UC-${code}-SSR-001`);
    const uc1 = (await api.post(`/projects/${pid}/use-cases`, { name: "로그인", category: "SSR", deviceId: dev }).expect(201)).body;
    const uc2 = (await api.post(`/projects/${pid}/use-cases`, { name: "로그아웃", category: "SSR", deviceId: dev }).expect(201)).body;
    expect([uc1.code, uc2.code]).toEqual([`UC-${code}-SSR-001`, `UC-${code}-SSR-002`]);
    await api.post(`/projects/${pid}/use-cases`, { code: uc1.code, name: "겹침" }).expect(409);

    const patched = (await api.patch(`/projects/${pid}/requirements/${encodeURIComponent(req.id)}`, { useCaseIds: [uc1.id, uc2.id] }).expect(200)).body;
    expect(patched.useCaseIds.sort()).toEqual([uc1.id, uc2.id].sort());
    const spec = (await tableOf("2.7", "req-spec:2.7"))!;
    expect(spec.columns).toEqual(["식별자", "요구사항", "출처", "관련 Use Case"]);
    expect(spec.rows).toEqual([[req.id, "[접속 통제]", "", `${uc1.code}, ${uc2.code}`]]);
    expect((await tableOf("부록A", "usecase-list"))!.rows).toEqual([[uc1.code, "로그인", req.id], [uc2.code, "로그아웃", req.id]]);
    const listed = (await api.get(`/projects/${pid}/use-cases`).expect(200)).body as { id: string; requirementIds: string[] }[];
    expect(listed.find((u) => u.id === uc1.id)!.requirementIds).toEqual([req.id]);

    // 다른 프로젝트의 Use Case는 연결·수정·삭제할 수 없다
    const other = (await createProjectWithDoc(api, "SRS")).project.id as string;
    const foreign = (await api.post(`/projects/${other}/use-cases`, { name: "남의 것" }).expect(201)).body;
    await api.patch(`/projects/${pid}/requirements/${encodeURIComponent(req.id)}`, { useCaseIds: [foreign.id] }).expect(422);
    await api.patch(`/projects/${pid}/use-cases/${foreign.id}`, { name: "가로채기" }).expect(404);
    await api.delete(`/projects/${pid}/use-cases/${foreign.id}`).expect(404);

    // 이름을 바꾸면 목록이 따라가고, 지우면 연결과 함께 빠진다
    await api.patch(`/projects/${pid}/use-cases/${uc2.id}`, { name: "로그아웃(자동)" }).expect(200);
    expect((await tableOf("부록A", "usecase-list"))!.rows![1][1]).toBe("로그아웃(자동)");
    await api.delete(`/projects/${pid}/use-cases/${uc2.id}`).expect(204);
    expect((await tableOf("2.7", "req-spec:2.7"))!.rows![0][3]).toBe(uc1.code);

    // 점검: 본문을 적지 않은 요구사항
    const checks = (await api.get(`/projects/${pid}/documents/${doc.id}/checks`).expect(200)).body as { findings: { code: string; message: string }[] };
    expect(checks.findings.find((f) => f.code === "REQUIREMENT_SPEC_INCOMPLETE")!.message).toContain(req.id);
  });

  it("SDD는 설계 결정사항이 없는 요구사항을, STD는 절차가 없거나 요구사항과 연결되지 않은 시험을 경고한다", async () => {
    const api = await loginClient();
    const { project, doc: sdd } = await createProjectWithDoc(api, "SDD", { name: "점검체계" });
    const pid = project.id as string;
    const dev = uniq("CHK-HW");
    await api.post(`/projects/${pid}/devices`, { id: dev, name: "점검 CSCI", idCode: uniq("C").replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(0, 10) }).expect(201);
    const req = (await api.post(`/projects/${pid}/requirements`, { category: "SFR", deviceId: dev, title: "기능" }).expect(201)).body;
    const quality = (await api.post(`/projects/${pid}/requirements`, { category: "SQR", deviceId: dev, title: "품질" }).expect(201)).body;
    const test = (await api.post(`/projects/${pid}/test-cases`, { category: "SFR", deviceId: dev, description: "시험" }).expect(201)).body;
    const codes = async (docId: string) => ((await api.get(`/projects/${pid}/documents/${docId}/checks`).expect(200)).body.findings as { code: string; message: string }[]);

    const missing = (await codes(sdd.id)).find((f) => f.code === "DESIGN_DECISION_MISSING")!;
    expect(missing.message).toContain(req.id);
    expect(missing.message).not.toContain(quality.id); // 품질 요구사항은 칸이 없다
    await api.patch(`/projects/${pid}/requirements/${encodeURIComponent(req.id)}`, { designOverview: "모듈로 구현" }).expect(200);
    expect((await codes(sdd.id)).some((f) => f.code === "DESIGN_DECISION_MISSING")).toBe(false);

    await api.put(`/projects/${pid}/documents`, [{ documentTypeCode: "SDD", status: "PLANNED" }, { documentTypeCode: "STD", status: "PLANNED" }]).expect(200);
    const std = ((await api.get(`/projects/${pid}/documents`).expect(200)).body as { id: string; documentTypeCode: string }[]).find((d) => d.documentTypeCode === "STD")!;
    let found = await codes(std.id);
    expect(found.find((f) => f.code === "TEST_PROCEDURE_MISSING")!.message).toContain(test.id);
    expect(found.find((f) => f.code === "TEST_UNLINKED")!.message).toContain(test.id);
    await api.patch(`/projects/${pid}/test-cases/${encodeURIComponent(test.id)}`, { spec: { steps: [{ procedure: "실행" }] } }).expect(200);
    await api.post(`/traceability-links`, { requirementId: req.id, testId: test.id }).expect(201);
    found = await codes(std.id);
    expect(found.some((f) => f.code === "TEST_PROCEDURE_MISSING" || f.code === "TEST_UNLINKED")).toBe(false);
  });
});
