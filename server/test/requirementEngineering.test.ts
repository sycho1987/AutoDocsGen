import ExcelJS from "exceljs";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { testServer } from "./server";
import { Api, createProjectWithDoc, getDocumentDetail, loginClient, uniq } from "./helpers";
import { methodLabels, parseMethods, storeMethods, unknownMethods } from "../src/services/verification";

// 요구사항 공학 1단계: 검증 방법(SSRS 4장), 출처 항목 번호, 설계 할당(CSC/CSU 여러 개 = 추적 연결).
describe("요구사항 공학: 검증 방법 규칙", () => {
  it("코드·이름을 모두 읽고, 원문 순서(데모·시험·분석·검사)로 맞춘다", () => {
    expect(parseMethods("시험, DEMO, 시험")).toEqual(["DEMO", "TEST"]);
    expect(parseMethods("inspection/분석")).toEqual(["ANALYSIS", "INSPECTION"]);
    expect(parseMethods(null)).toEqual([]);
    expect(storeMethods(["TEST", "DEMO"])).toBe("DEMO,TEST");
    expect(storeMethods([])).toBeNull();
    expect(methodLabels("TEST,ANALYSIS")).toBe("시험, 분석");
    expect(unknownMethods("시험, 시뮬레이션")).toEqual(["시뮬레이션"]);
  });
});

type Sec = { chapterNo: string; blocks: { latestRevision: { payload: { rows?: string[][]; generator?: { kind: string } } } | null }[] };
const rowsIn = async (api: Api, pid: string, docId: string, chapterNo: string, kind: string) =>
  ((await getDocumentDetail(api, pid, docId)).sections as unknown as Sec[]).find((s) => s.chapterNo === chapterNo)?.blocks.find((b) => b.latestRevision?.payload.generator?.kind === kind)?.latestRevision?.payload.rows;

// 한 프로젝트에 CSCI를 여럿 만들므로 약어는 카운터가 남는 뒤 10자를 쓴다(앞 10자는 같은 밀리초에 겹칠 수 있다).
const newDevice = async (api: Api, pid: string, prefix: string) => {
  const id = uniq(prefix);
  await api.post(`/projects/${pid}/devices`, { id, name: `${prefix} CSCI`, idCode: uniq("E").replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(-10) }).expect(201);
  return id;
};

describe("요구사항 공학: 검증 방법과 출처", () => {
  it("체계 요구사항의 검증 방법은 SSRS 4장, 출처 항목은 3장 표의 출처 칸에 들어간다", async () => {
    const api = await loginClient();
    const { project, doc } = await createProjectWithDoc(api, "SSRS", { name: "검증방법체계" });
    const pid = project.id as string;

    const meta = (await api.get(`/projects/${pid}/requirement-meta`).expect(200)).body;
    expect(meta.verificationMethods.map((m: { label: string }) => m.label)).toEqual(["데모", "시험", "분석", "검사"]);

    const s1 = (await api.post(`/projects/${pid}/requirements`, { category: "SFR", title: "표적 탐지", source: "제안요청서", sourceRef: "3.1.2", verificationMethods: ["TEST", "DEMO"] }).expect(201)).body;
    expect(s1).toMatchObject({ sourceRef: "3.1.2", verificationMethods: ["DEMO", "TEST"] });
    const s2 = (await api.post(`/projects/${pid}/requirements`, { category: "SFR", title: "표적 추적" }).expect(201)).body;
    expect(s2.verificationMethods).toEqual([]);
    await api.post(`/projects/${pid}/requirements`, { category: "SFR", verificationMethods: ["SIMULATION"] }).expect(422);

    expect((await rowsIn(api, pid, doc.id, "3.2", "req-spec:3.2"))!.find((r) => r[0] === s1.id)![2]).toBe("제안요청서 3.1.2");
    expect(await rowsIn(api, pid, doc.id, "4", "req-verify")).toEqual([[s1.id, "표적 탐지", "데모, 시험"], [s2.id, "표적 추적", "추후결정"]].sort((a, b) => a[0].localeCompare(b[0])));

    // 고치면 표가 따라가고, 빈 배열은 지운다. 식별자를 바꿔도 남는다.
    const renamed = uniq("R-VER");
    const after = (await api.patch(`/projects/${pid}/requirements/${encodeURIComponent(s2.id)}`, { id: renamed, verificationMethods: ["ANALYSIS"] }).expect(200)).body;
    expect(after.verificationMethods).toEqual(["ANALYSIS"]);
    expect((await rowsIn(api, pid, doc.id, "4", "req-verify"))!.find((r) => r[0] === renamed)![2]).toBe("분석");
    await api.patch(`/projects/${pid}/requirements/${encodeURIComponent(s1.id)}`, { verificationMethods: [] }).expect(200);
    const listed = (await api.get(`/projects/${pid}/requirements`).expect(200)).body as { id: string; verificationMethods: string[] }[];
    expect(listed.find((r) => r.id === s1.id)!.verificationMethods).toEqual([]);
    expect(listed.find((r) => r.id === renamed)!.verificationMethods).toEqual(["ANALYSIS"]);
  });
});

describe("요구사항 공학: 설계 할당(CSC/CSU 여러 개)", () => {
  it("할당은 CSC/CSU의 설계 식별자로 가는 추적 연결이고, SRS·SDD 추적성 표에 나온다", async () => {
    const api = await loginClient();
    const { project, doc } = await createProjectWithDoc(api, "SRS", { name: "할당체계" });
    const pid = project.id as string;
    const dev = await newDevice(api, pid, "ALC");
    const other = await newDevice(api, pid, "ALO");
    const c1 = (await api.post(`/projects/${pid}/devices/${dev}/units`, { level: "CSC", name: "탐지 CSC" }).expect(201)).body;
    const u1 = (await api.post(`/projects/${pid}/devices/${dev}/units`, { level: "CSU", name: "필터 CSU", parentUnitId: c1.id }).expect(201)).body;
    const foreign = (await api.post(`/projects/${pid}/devices/${other}/units`, { level: "CSC", name: "다른 CSC" }).expect(201)).body;

    const sw = (await api.post(`/projects/${pid}/requirements`, { category: "SFR", deviceId: dev, title: "탐지", allocatedUnitIds: [c1.id, u1.id] }).expect(201)).body;
    expect(sw.allocatedUnitIds.sort()).toEqual([c1.id, u1.id].sort());
    expect((await rowsIn(api, pid, doc.id, "3", "req-trace"))!.find((r) => r[0] === sw.id)![2]).toBe([c1.designIdentifier, u1.designIdentifier].sort().join(", "));

    // 다른 CSCI의 구성 단위, 체계 요구사항의 할당은 거절한다
    await api.patch(`/projects/${pid}/requirements/${encodeURIComponent(sw.id)}`, { allocatedUnitIds: [foreign.id] }).expect(422);
    const sys = (await api.post(`/projects/${pid}/requirements`, { category: "SFR", title: "체계" }).expect(201)).body;
    await api.patch(`/projects/${pid}/requirements/${encodeURIComponent(sys.id)}`, { allocatedUnitIds: [c1.id] }).expect(422);

    // 같은 연결 행에 시험이 있으면 할당을 빼도 시험 연결은 남는다
    const test = (await api.post(`/projects/${pid}/test-cases`, { category: "SFR", deviceId: dev, description: "탐지 시험" }).expect(201)).body;
    const links = (await api.get(`/projects/${pid}/traceability-links`).expect(200)).body as { id: string; requirementId: string; designId: string | null }[];
    const row = links.find((l) => l.requirementId === sw.id && l.designId === c1.designIdentifier)!;
    await api.patch(`/traceability-links/${row.id}`, { testId: test.id }).expect(200);
    const after = (await api.patch(`/projects/${pid}/requirements/${encodeURIComponent(sw.id)}`, { allocatedUnitIds: [u1.id] }).expect(200)).body;
    expect(after.allocatedUnitIds).toEqual([u1.id]);
    const left = ((await api.get(`/projects/${pid}/traceability-links`).expect(200)).body as { requirementId: string; designId: string | null; testId: string | null }[]).filter((l) => l.requirementId === sw.id);
    expect(left.map((l) => [l.designId, l.testId]).sort()).toEqual([[null, test.id], [u1.designIdentifier, null]].sort());

    // 식별자를 바꿔도 할당이 따라간다
    const renamed = uniq("R-ALC");
    await api.patch(`/projects/${pid}/requirements/${encodeURIComponent(sw.id)}`, { id: renamed }).expect(200);
    const listed = (await api.get(`/projects/${pid}/requirements`).expect(200)).body as { id: string; allocatedUnitIds: string[] }[];
    expect(listed.find((r) => r.id === renamed)!.allocatedUnitIds).toEqual([u1.id]);
  });

  it("설계 식별자를 직접 적어 만든 CSC도 할당하면 그 식별자로 설계 항목을 만든다", async () => {
    const api = await loginClient();
    const pid = (await createProjectWithDoc(api, "SRS")).project.id as string;
    const dev = await newDevice(api, pid, "ALM");
    const manual = uniq("D-MAN");
    const c = (await api.post(`/projects/${pid}/devices/${dev}/units`, { level: "CSC", name: "수동 CSC", designIdentifier: manual }).expect(201)).body;
    const sw = (await api.post(`/projects/${pid}/requirements`, { category: "SFR", deviceId: dev, allocatedUnitIds: [c.id] }).expect(201)).body;
    expect(sw.allocatedUnitIds).toEqual([c.id]);
    const designs = (await api.get(`/projects/${pid}/design-items`).expect(200)).body as { id: string; softwareUnitId: string | null }[];
    expect(designs.find((d) => d.id === manual)?.softwareUnitId).toBe(c.id);
  });
});

describe("요구사항 공학: 엑셀의 새 열", () => {
  it("출처 항목·검증 방법·할당 CSC/CSU를 내려받고 올린다", async () => {
    const api = await loginClient();
    const pid = (await createProjectWithDoc(api, "SRS")).project.id as string;
    const dev = await newDevice(api, pid, "ALX");
    const c = (await api.post(`/projects/${pid}/devices/${dev}/units`, { level: "CSC", name: "엑셀 CSC" }).expect(201)).body;
    const sw = (await api.post(`/projects/${pid}/requirements`, { category: "SFR", deviceId: dev, title: "엑셀", sourceRef: "4.2", verificationMethods: ["INSPECTION"], allocatedUnitIds: [c.id] }).expect(201)).body;

    const res = await request(testServer).get(`/api/v1/projects/${pid}/requirements-excel?filled=true`).set("Authorization", `Bearer ${api.token}`).buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on("data", (x: Buffer) => chunks.push(x));
        r.on("end", () => cb(null, Buffer.concat(chunks)));
      }).expect(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body as Buffer);
    const ws = wb.getWorksheet("SW 요구사항")!;
    const header = (ws.getRow(1).values as string[]).slice(1);
    const cell = (row: number, col: string) => String(ws.getRow(row).getCell(header.indexOf(col) + 1).value ?? "");
    expect(cell(2, "출처 항목")).toBe("4.2");
    expect(cell(2, "검증 방법")).toBe("검사");
    const dws = wb.getWorksheet("설계")!;
    const dheader = (dws.getRow(1).values as string[]).slice(1);
    expect(String(dws.getRow(2).getCell(dheader.indexOf("할당 CSC/CSU") + 1).value)).toBe("엑셀 CSC");

    // 올리기: 검증 방법을 바꾸고, 모르는 방법은 그 행을 건너뛴다
    ws.getRow(2).getCell(header.indexOf("검증 방법") + 1).value = "시험, 분석";
    const bad = header.map((h) => (h === "기능구분" ? "SFR" : h === "검증 방법" ? "시뮬레이션" : h === "제목" ? "잘못" : h === "CSCI" ? cell(2, "CSCI") : ""));
    ws.addRow(bad);
    const up = (await request(testServer).post(`/api/v1/projects/${pid}/requirements-excel/import`).set("Authorization", `Bearer ${api.token}`)
      .attach("file", Buffer.from(await wb.xlsx.writeBuffer()), { filename: "r.xlsx", contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }).expect(200)).body;
    expect(JSON.stringify(up.skipped)).toContain("시뮬레이션");
    const listed = (await api.get(`/projects/${pid}/requirements`).expect(200)).body as { id: string; verificationMethods: string[]; allocatedUnitIds: string[] }[];
    expect(listed.find((r) => r.id === sw.id)).toMatchObject({ verificationMethods: ["TEST", "ANALYSIS"], allocatedUnitIds: [c.id] });
    expect(listed).toHaveLength(1);

    // 체계 요구사항이 추적 연결로 CSC의 설계 식별자에 이어져 있어도, 내려받은 파일을 그대로 올리면 건너뛰는 행이 없다
    const sys = (await api.post(`/projects/${pid}/requirements`, { category: "SFR", title: "체계" }).expect(201)).body;
    await api.post(`/traceability-links`, { requirementId: sys.id, designId: c.designIdentifier }).expect(201);
    const again = await request(testServer).get(`/api/v1/projects/${pid}/requirements-excel?filled=true`).set("Authorization", `Bearer ${api.token}`).buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on("data", (x: Buffer) => chunks.push(x));
        r.on("end", () => cb(null, Buffer.concat(chunks)));
      }).expect(200);
    const same = (await request(testServer).post(`/api/v1/projects/${pid}/requirements-excel/import`).set("Authorization", `Bearer ${api.token}`)
      .attach("file", again.body as Buffer, { filename: "r.xlsx", contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }).expect(200)).body;
    expect(same.skipped).toEqual([]);
  });
});

// 2단계: 마일스톤별 준비도 점검(SRR·SFR·SSR·PDR·CDR·TRR)
describe("요구사항 공학: 마일스톤 준비도", () => {
  type Finding = { code: string; severity: string; basis: string; items: string[] };
  type M = { code: string; status: string; date: string | null; findings: Finding[] };
  const load = async (api: Api, pid: string) => ((await api.get(`/projects/${pid}/milestone-readiness`).expect(200)).body.milestones as M[]);
  const of = (ms: M[], code: string) => ms.find((m) => m.code === code)!;
  const codes = (m: M) => m.findings.map((f) => f.code).sort();

  it("자료를 채워 갈수록 회의별 항목이 풀리고, 각 항목에는 매뉴얼 근거가 붙는다", async () => {
    const api = await loginClient();
    const pid = (await createProjectWithDoc(api, "SRS")).project.id as string;
    let ms = await load(api, pid);
    expect(ms.map((m) => m.code)).toEqual(["SRR", "SFR", "SSR", "PDR", "CDR", "TRR"]);
    expect(codes(of(ms, "SRR"))).toEqual(["SYSTEM_REQUIREMENT_NONE"]);
    expect(codes(of(ms, "SFR"))).toEqual(["CSCI_NONE"]);
    expect(ms.every((m) => m.findings.every((f) => f.basis.startsWith("매뉴얼")))).toBe(true);

    // SRR: 체계 요구사항과 검증 방법·출처
    const sys = (await api.post(`/projects/${pid}/requirements`, { category: "SFR", title: "탐지" }).expect(201)).body;
    ms = await load(api, pid);
    expect(of(ms, "SRR")).toMatchObject({ status: "blocked" });
    expect(codes(of(ms, "SRR"))).toEqual(["SOURCE_MISSING", "VERIFICATION_MISSING"]);
    await api.patch(`/projects/${pid}/requirements/${encodeURIComponent(sys.id)}`, { verificationMethods: ["TEST"], source: "제안요청서" }).expect(200);
    expect(of(await load(api, pid), "SRR").status).toBe("ready");

    // SFR·SSR: CSCI와 SW 요구사항(상위·검증 방법)
    const dev = await newDevice(api, pid, "RDY");
    ms = await load(api, pid);
    expect(codes(of(ms, "SFR"))).toEqual(["SYSTEM_UNALLOCATED"]);
    expect(of(ms, "SFR").status).toBe("warnings");
    expect(codes(of(ms, "SSR"))).toEqual(["CSCI_WITHOUT_REQUIREMENT", "SYSTEM_UNALLOCATED"]);
    const sw = (await api.post(`/projects/${pid}/requirements`, { category: "SFR", deviceId: dev, title: "탐지 처리" }).expect(201)).body;
    expect(of(await load(api, pid), "SSR").findings.find((f) => f.code === "PARENT_MISSING")!.items).toEqual([sw.id]);
    // 판단 방법 식별은 2022-6호에만 명시되어 있어 2024-6호 프로젝트에서는 경고다(SRR의 체계 요구사항은 두 판 모두 미비)
    expect(of(await load(api, pid), "SSR").findings.find((f) => f.code === "VERIFICATION_MISSING")!.severity).toBe("warning");
    await api.patch(`/projects/${pid}/requirements/${encodeURIComponent(sw.id)}`, { parentRequirementIds: [sys.id], verificationMethods: ["TEST"], description: "본문" }).expect(200);
    ms = await load(api, pid);
    expect(of(ms, "SFR").status).toBe("ready");
    expect(of(ms, "SSR").status).toBe("ready");

    // PDR: CSC, 설계 결정사항, 할당
    expect(codes(of(ms, "PDR"))).toEqual(["ALLOCATION_MISSING", "CSC_NONE", "DECISION_MISSING"]);
    const csc = (await api.post(`/projects/${pid}/devices/${dev}/units`, { level: "CSC", name: "탐지 CSC" }).expect(201)).body;
    await api.patch(`/projects/${pid}/requirements/${encodeURIComponent(sw.id)}`, { designOverview: "필터로 구현", allocatedUnitIds: [csc.id] }).expect(200);
    ms = await load(api, pid);
    expect(of(ms, "PDR").status).toBe("ready");

    // CDR: CSU, CSU까지 할당
    expect(codes(of(ms, "CDR"))).toEqual(["CSU_ALLOCATION_MISSING", "CSU_NONE"]);
    const csu = (await api.post(`/projects/${pid}/devices/${dev}/units`, { level: "CSU", name: "필터 CSU", parentUnitId: csc.id }).expect(201)).body;
    ms = await load(api, pid);
    expect(codes(of(ms, "CDR"))).toEqual(["CSU_ALLOCATION_MISSING"]);
    await api.patch(`/projects/${pid}/requirements/${encodeURIComponent(sw.id)}`, { allocatedUnitIds: [csc.id, csu.id] }).expect(200);
    expect(of(await load(api, pid), "CDR").status).toBe("ready");

    // TRR: 시험 연결·절차·기준, 체계 요구사항까지 이어짐, 신뢰성 시험
    ms = await load(api, pid);
    expect(codes(of(ms, "TRR"))).toEqual(["SYSTEM_UNTESTED", "TEST_MISSING"]);
    const test = (await api.post(`/projects/${pid}/test-cases`, { category: "SFR", deviceId: dev, description: "탐지 시험" }).expect(201)).body;
    ms = await load(api, pid);
    expect(codes(of(ms, "TRR"))).toEqual(["RELIABILITY_TEST_NONE", "SYSTEM_UNTESTED", "TEST_CRITERIA_MISSING", "TEST_MISSING", "TEST_PROCEDURE_MISSING", "TEST_UNLINKED"]);
    await api.post(`/traceability-links`, { requirementId: sw.id, testId: test.id }).expect(201);
    await api.patch(`/projects/${pid}/test-cases/${encodeURIComponent(test.id)}`, { spec: { steps: [{ procedure: "실행한다" }], criteria: ["표적이 보인다"] } }).expect(200);
    ms = await load(api, pid);
    expect(codes(of(ms, "TRR"))).toEqual(["RELIABILITY_TEST_NONE"]);
    expect(of(ms, "TRR").status).toBe("warnings");

    // 일정의 마일스톤 이름에 회의 약어가 있으면 날짜가 붙는다
    await api.post(`/projects/${pid}/schedule`, { kind: "MILESTONE", name: "PDR(기본설계검토)", startDate: "2027-03-02" }).expect(201);
    ms = await load(api, pid);
    expect(of(ms, "PDR").date).toBe("2027-03-02");
    expect(of(ms, "CDR").date).toBeNull();
  });
});

// 4단계: 기준선 고정과 비교
describe("요구사항 공학: 기준선", () => {
  type Change = { id: string; kind: string; changes: { field: string; before: string; after: string }[] };
  type Diff = { requirements: Change[]; tests: Change[]; summary: { added: number; removed: number; changed: number } };

  it("검토회의 시점을 고정하고, 그 뒤의 추가·삭제·변경을 칸 단위로 보여 준다", async () => {
    const api = await loginClient();
    const pid = (await createProjectWithDoc(api, "SRS")).project.id as string;
    const dev = await newDevice(api, pid, "BSL");
    const csc = (await api.post(`/projects/${pid}/devices/${dev}/units`, { level: "CSC", name: "기준 CSC" }).expect(201)).body;
    const a = (await api.post(`/projects/${pid}/requirements`, { category: "SFR", deviceId: dev, title: "가", verificationMethods: ["TEST"] }).expect(201)).body;
    const b = (await api.post(`/projects/${pid}/requirements`, { category: "SFR", deviceId: dev, title: "나" }).expect(201)).body;

    await api.post(`/projects/${pid}/requirement-baselines`, { milestone: "XYZ" }).expect(422);
    const base = (await api.post(`/projects/${pid}/requirement-baselines`, { milestone: "SSR", note: "SSR 회의 결과 반영" }).expect(201)).body;
    expect(base).toMatchObject({ milestone: "SSR", name: "SSR 기준선", requirements: 2, tests: 0 });

    let diff = (await api.get(`/projects/${pid}/requirement-baselines/${base.id}/diff`).expect(200)).body as Diff;
    expect(diff.summary).toEqual({ added: 0, removed: 0, changed: 0 });

    // 고정한 뒤에도 편집은 된다. 바뀐 칸이 전·후로 보인다.
    await api.patch(`/projects/${pid}/requirements/${encodeURIComponent(a.id)}`, { title: "가 수정", verificationMethods: ["TEST", "ANALYSIS"], allocatedUnitIds: [csc.id] }).expect(200);
    // 기준선에 든 식별자는 지운 뒤에도 다시 쓰지 않는다(새 항목이 지운 항목의 "변경"으로 보이지 않게).
    await api.delete(`/projects/${pid}/requirements/${encodeURIComponent(b.id)}?confirm=true`).expect(204);
    const c = (await api.post(`/projects/${pid}/requirements`, { category: "SFR", deviceId: dev, title: "다" }).expect(201)).body;
    expect(c.id).not.toBe(b.id);
    const t = (await api.post(`/projects/${pid}/test-cases`, { category: "SFR", deviceId: dev, description: "가 시험" }).expect(201)).body;
    diff = (await api.get(`/projects/${pid}/requirement-baselines/${base.id}/diff`).expect(200)).body as Diff;
    expect(diff.summary).toEqual({ added: 2, removed: 1, changed: 1 });
    const changed = diff.requirements.find((r) => r.id === a.id)!;
    expect(changed.kind).toBe("changed");
    expect(Object.fromEntries(changed.changes.map((x) => [x.field, [x.before, x.after]]))).toEqual({ title: ["가", "가 수정"], verification: ["시험", "시험, 분석"], allocation: ["", "CSC 기준 CSC"] });
    expect(diff.requirements.find((r) => r.id === b.id)!.kind).toBe("removed");
    expect(diff.requirements.find((r) => r.id === c.id)!.kind).toBe("added");
    expect(diff.tests.map((x) => [x.id, x.kind])).toEqual([[t.id, "added"]]);

    // 두 기준선끼리 비교, 목록, 다른 프로젝트의 기준선은 404
    const pdr = (await api.post(`/projects/${pid}/requirement-baselines`, { milestone: "PDR", name: "PDR 직전" }).expect(201)).body;
    const between = (await api.get(`/projects/${pid}/requirement-baselines/${base.id}/diff?to=${pdr.id}`).expect(200)).body as Diff & { to: { name: string } };
    expect(between.to.name).toBe("PDR 직전");
    expect(between.summary).toEqual(diff.summary);
    const listed = (await api.get(`/projects/${pid}/requirement-baselines`).expect(200)).body as { id: string; createdByName: string | null }[];
    expect(listed.map((x) => x.id)).toEqual([pdr.id, base.id]);
    expect(listed[0].createdByName).toBeTruthy();
    const other = (await createProjectWithDoc(api, "SRS")).project.id as string;
    await api.get(`/projects/${other}/requirement-baselines/${base.id}/diff`).expect(404);
    await api.get(`/projects/${pid}/requirement-baselines/not-a-uuid/diff`).expect(404);

    // 프로젝트 이전(새 프로젝트로 가져오기)에 기준선이 그대로 따라간다
    const pkg = await request(testServer).get(`/api/v1/projects/${pid}/package`).set("Authorization", `Bearer ${api.token}`).buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on("data", (x: Buffer) => chunks.push(x));
        r.on("end", () => cb(null, Buffer.concat(chunks)));
      }).expect(200);
    const imported = await request(testServer).post(`/api/v1/project-imports`).set("Authorization", `Bearer ${api.token}`)
      .attach("package", pkg.body as Buffer, { filename: "pkg.zip", contentType: "application/zip" }).field("mode", "new").field("newName", uniq("기준선사본")).expect(201);
    const copyId = imported.body.report.project.id as string;
    const copied = (await api.get(`/projects/${copyId}/requirement-baselines`).expect(200)).body as { id: string; name: string; requirements: number }[];
    expect(copied.map((x) => [x.name, x.requirements])).toEqual([["PDR 직전", 2], ["SSR 기준선", 2]]);
    const copiedDiff = (await api.get(`/projects/${copyId}/requirement-baselines/${copied[1].id}/diff?to=${copied[0].id}`).expect(200)).body as Diff;
    expect(copiedDiff.summary).toEqual(diff.summary);
  });
});

// 검토회의 발표자료 초안: 회의마다 핵심 자료 표가 그 회의의 자료로 채워진다.
describe("요구사항 공학: 검토회의 발표자료", () => {
  it("SRR은 체계 요구사항, TRR은 시험 항목과 요구사항–시험 연결을 표로 담는다", async () => {
    const { default: JSZip } = await import("jszip");
    const api = await loginClient();
    const pid = (await createProjectWithDoc(api, "SSRS", { name: uniq("발표체계") })).project.id as string;
    const dev = await newDevice(api, pid, "DCK");
    const sys = (await api.post(`/projects/${pid}/requirements`, { category: "SFR", title: "발표용 체계 요구사항", source: "제안요청서", sourceRef: "3.1", verificationMethods: ["TEST"] }).expect(201)).body;
    const sw = (await api.post(`/projects/${pid}/requirements`, { category: "SFR", deviceId: dev, title: "발표용 SW 요구사항", parentRequirementIds: [sys.id], verificationMethods: ["TEST"] }).expect(201)).body;
    const test = (await api.post(`/projects/${pid}/test-cases`, { category: "SFR", deviceId: dev, description: "발표용 시험" }).expect(201)).body;
    await api.post(`/traceability-links`, { requirementId: sw.id, testId: test.id }).expect(201);
    const deck = async (code: string) => {
      const res = await request(testServer).get(`/api/v1/projects/${pid}/milestones/${code}/slides`).set("Authorization", `Bearer ${api.token}`).buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on("data", (x: Buffer) => chunks.push(x));
          r.on("end", () => cb(null, Buffer.concat(chunks)));
        }).expect(200);
      const zip = await JSZip.loadAsync(res.body as Buffer);
      const files = Object.keys(zip.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f));
      return (await Promise.all(files.map((f) => zip.file(f)!.async("string")))).join("\n");
    };
    const srr = await deck("SRR");
    for (const part of ["SRR 체계요구사항검토회의", "체계 요구사항", "발표용 체계 요구사항", "제안요청서 3.1", "준비도 점검", "SSRS"]) expect(srr).toContain(part);
    const trr = await deck("TRR");
    for (const part of ["시험 항목", "발표용 시험", sw.id, "요구사항–시험 연결"]) expect(trr).toContain(part);
    expect(trr).not.toContain("발표용 체계 요구사항");
  }, 60_000);
});

// 검토 지적 반영: 할당의 일관성(전부 또는 없음, CSCI 변경, 시험이 붙은 연결)과 설계 식별자 검사
describe("요구사항 공학: 할당 일관성", () => {
  it("담당 CSCI를 바꾸면 이전 CSCI의 할당이 빠지고, 할당은 하나라도 안 되면 아무것도 저장되지 않는다", async () => {
    const api = await loginClient();
    const pid = (await createProjectWithDoc(api, "SRS")).project.id as string;
    const a = await newDevice(api, pid, "ALA");
    const b = await newDevice(api, pid, "ALB");
    const ca = (await api.post(`/projects/${pid}/devices/${a}/units`, { level: "CSC", name: "A CSC" }).expect(201)).body;
    // 직접 적는 설계 식별자는 식별자 규칙을 따른다
    await api.post(`/projects/${pid}/devices/${a}/units`, { level: "CSC", name: "나쁜 CSC", designIdentifier: "a/b%?" }).expect(422);
    const sw = (await api.post(`/projects/${pid}/requirements`, { category: "SFR", deviceId: a, allocatedUnitIds: [ca.id] }).expect(201)).body;
    const test = (await api.post(`/projects/${pid}/test-cases`, { category: "SFR", deviceId: a }).expect(201)).body;
    const links = (await api.get(`/projects/${pid}/traceability-links`).expect(200)).body as { id: string; requirementId: string; designId: string | null }[];
    await api.patch(`/traceability-links/${links.find((l) => l.requirementId === sw.id && l.designId)!.id}`, { testId: test.id }).expect(200);

    const moved = (await api.patch(`/projects/${pid}/requirements/${encodeURIComponent(sw.id)}`, { deviceId: b }).expect(200)).body;
    expect(moved.allocatedUnitIds).toEqual([]);
    const left = ((await api.get(`/projects/${pid}/traceability-links`).expect(200)).body as { requirementId: string; designId: string | null; testId: string | null; softwareUnitId: string | null }[]).filter((l) => l.requirementId === sw.id);
    expect(left).toEqual([expect.objectContaining({ designId: null, testId: test.id, softwareUnitId: null })]); // 시험 연결은 남고 구성 단위 칸은 비었다

    // 하나는 할당할 수 있고 하나는 설계 식별자를 다른 설계 항목이 이미 쓰면, 함께 할당해도 아무것도 저장되지 않는다
    const good = uniq("D-GOOD");
    const taken = uniq("D-TAKEN");
    await api.post(`/projects/${pid}/design-items`, { id: taken, type: "INTERFACE", deviceId: b }).expect(201);
    const c1 = (await api.post(`/projects/${pid}/devices/${b}/units`, { level: "CSC", name: "B1", designIdentifier: good }).expect(201)).body;
    const c2 = (await api.post(`/projects/${pid}/devices/${b}/units`, { level: "CSC", name: "B2", designIdentifier: taken }).expect(201)).body;
    await api.patch(`/projects/${pid}/requirements/${encodeURIComponent(sw.id)}`, { allocatedUnitIds: [c1.id, c2.id] }).expect(422);
    const after = ((await api.get(`/projects/${pid}/requirements`).expect(200)).body as { id: string; allocatedUnitIds: string[] }[]).find((r) => r.id === sw.id)!;
    expect(after.allocatedUnitIds).toEqual([]);
    const designs = (await api.get(`/projects/${pid}/design-items`).expect(200)).body as { id: string }[];
    expect(designs.some((d) => d.id === good)).toBe(false); // 할당할 수 있던 쪽의 설계 항목도 만들지 않았다

    // 기준선 목록은 고정할 때 저장한 개수를 보인다
    await api.post(`/projects/${pid}/requirement-baselines`, { milestone: "PDR" }).expect(201);
    const listed = (await api.get(`/projects/${pid}/requirement-baselines`).expect(200)).body as { requirements: number; tests: number }[];
    expect(listed[0]).toMatchObject({ requirements: 1, tests: 1 });
  });
});
