import ExcelJS from "exceljs";
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { Api, createProjectWithDoc, loginClient, uniq } from "./helpers";
import { testServer } from "./server";

// 요구사항–설계 결정사항–설계–시험 엑셀: 빈 양식·채워진 파일 내려받기와 올려서 반영.
describe("요구사항 엑셀", () => {
  let api: Api;
  let pid: string;
  let code: string;
  const dev = uniq("XL-HW");

  const download = async (filled: boolean, projectId = pid) => {
    const res = await request(testServer).get(`/api/v1/projects/${projectId}/requirements-excel${filled ? "?filled=true" : ""}`).set("Authorization", `Bearer ${api.token}`).buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on("data", (c: Buffer) => chunks.push(c));
        r.on("end", () => cb(null, Buffer.concat(chunks)));
      }).expect(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body as Buffer);
    return wb;
  };
  const upload = async (wb: ExcelJS.Workbook, dryRun = false, projectId = pid) =>
    request(testServer).post(`/api/v1/projects/${projectId}/requirements-excel/import${dryRun ? "?dryRun=true" : ""}`).set("Authorization", `Bearer ${api.token}`)
      .attach("file", Buffer.from(await wb.xlsx.writeBuffer()), { filename: "req.xlsx", contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  /** 머리글 이름으로 칸을 채운 행을 더한다 */
  const addRow = (wb: ExcelJS.Workbook, sheet: string, values: Record<string, string>) => {
    const ws = wb.getWorksheet(sheet)!;
    const header = (ws.getRow(1).values as string[]).slice(1);
    ws.addRow(header.map((h) => values[h] ?? ""));
  };
  const rowsOf = (wb: ExcelJS.Workbook, sheet: string) => {
    const ws = wb.getWorksheet(sheet)!;
    const header = (ws.getRow(1).values as string[]).slice(1);
    return (ws.getRows(2, ws.rowCount - 1) ?? []).map((r) => Object.fromEntries(header.map((h, i) => [h, String(r.getCell(i + 1).value ?? "")])));
  };

  beforeAll(async () => {
    api = await loginClient();
    pid = (await createProjectWithDoc(api, "SRS", { name: "엑셀체계" })).project.id;
    code = uniq("X").replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(0, 10);
    await api.post(`/projects/${pid}/devices`, { id: dev, name: "엑셀 CSCI", idCode: code }).expect(201);
  });

  it("빈 양식에는 여섯 시트와 머리글, 안내가 있다", async () => {
    const wb = await download(false);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["요구사항", "시험", "시험 절차", "시험 고정표", "Use Case", "안내"]);
    expect((wb.getWorksheet("요구사항")!.getRow(1).values as string[]).slice(1)).toContain("설계결정사항");
    expect(wb.getWorksheet("요구사항")!.rowCount).toBe(1);
    expect(JSON.stringify(rowsOf(wb, "안내"))).toContain(code);
  });

  it("양식을 채워 올리면 요구사항·시험·절차·고정표·연결이 만들어지고, 미리보기는 저장하지 않는다", async () => {
    const design = (await api.post(`/projects/${pid}/design-items`, { type: "STRUCTURE", category: "SFR", deviceId: dev }).expect(201)).body;
    const tid = uniq("T-XL");
    const wb = await download(false);
    addRow(wb, "요구사항", { 기능구분: "SFR", "담당 CSCI": code, 제목: "엑셀 기능", 본문: "엑셀로 올린 요구사항", 출처: "계획서", "구현 개요": "모듈로 구현", 설계결정사항: "결정 하나\n결정 둘", "설계 식별자": `${design.id}, D-NOPE-1`, "시험 식별자": tid, "관련 Use Case": "UC-XL-1, UC-NOPE" });
    addRow(wb, "Use Case", { 식별자: "UC-XL-1", "Use Case명": "엑셀 Use Case", 기능구분: "SFR", "담당 CSCI": code });
    addRow(wb, "Use Case", { "Use Case명": "식별자 없는 Use Case", "담당 CSCI": code });
    addRow(wb, "요구사항", { 기능구분: "SSR", "담당 CSCI": code, "세부 구분": "보안", 제목: "엑셀 보안" });
    addRow(wb, "요구사항", { 기능구분: "SFR", "담당 CSCI": code, "세부 구분": "보안", 제목: "맞지 않는 세부 구분" });
    addRow(wb, "요구사항", { 기능구분: "XXX", 제목: "모르는 기능구분" });
    addRow(wb, "요구사항", { 기능구분: "SFR", "담당 CSCI": "없는장비", 제목: "모르는 장비" });
    addRow(wb, "시험", { 식별자: tid, 기능구분: "SFR", "담당 CSCI": code, 시험명: "엑셀 시험", "개요 및 목적": "엑셀로 올린 시험", "정지 시 행동": "기록한다" });
    addRow(wb, "시험 절차", { "시험 식별자": tid, 시험절차: "실행한다", 예상결과: "창 표시", 결과: "양호" });
    addRow(wb, "시험 절차", { "시험 식별자": tid, 가지: "Y", 시험절차: "실패한 경우", 결과: "불량", 비고: "메시지 없음" });
    addRow(wb, "시험 절차", { "시험 식별자": tid, 시험절차: "잘못된 결과", 결과: "OK" });
    addRow(wb, "시험 고정표", { "시험 식별자": tid, 표: "선행 조건", 구분: "실험 환경 조건", 조건: "실내", 내용: "상온" });
    addRow(wb, "시험 고정표", { "시험 식별자": tid, 표: "시험 예상 결과", 구분: "정상적인 자료 입력 시", 내용: "오류 없음" });
    addRow(wb, "시험 고정표", { "시험 식별자": tid, 표: "선행 조건", 구분: "없는 구분", 내용: "x" });

    const preview = (await upload(wb, true).then((r) => r)).body;
    expect(preview).toMatchObject({ dryRun: true, requirements: { added: 2 }, tests: { added: 1 }, links: { added: 3 }, useCases: { added: 2 } });
    expect((await api.get(`/projects/${pid}/requirements`).expect(200)).body).toHaveLength(0); // 미리보기는 저장하지 않는다

    const res = await upload(wb);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ dryRun: false, requirements: { added: 2, updated: 0 }, tests: { added: 1 }, links: { added: 3 }, useCases: { added: 2 } });
    const ucs = (await api.get(`/projects/${pid}/use-cases`).expect(200)).body as { code: string; name: string; requirementIds: string[] }[];
    expect(ucs.map((u) => u.code).sort()).toEqual(["UC-XL-1", `UC-${code}-SFR-001`].sort());
    expect(ucs.find((u) => u.code === "UC-XL-1")!.requirementIds).toHaveLength(1);
    const reasons = (res.body.skipped as { reason: string }[]).map((s) => s.reason).join(" | ");
    for (const part of ["UC-NOPE", "D-NOPE-1", "기능구분 SFR에 없음", "XXX", "없는장비", "OK", "없는 구분"]) expect(reasons).toContain(part);

    const reqs = (await api.get(`/projects/${pid}/requirements`).expect(200)).body as Record<string, string>[];
    const fn = reqs.find((r) => r.title === "엑셀 기능")!;
    expect(fn.id).toMatch(new RegExp(`^R-${code}-SFR-\\d{3}$`)); // 식별자를 비우면 규칙대로 붙는다
    expect(fn).toMatchObject({ description: "엑셀로 올린 요구사항", source: "계획서", designOverview: "모듈로 구현", designDecisions: "결정 하나\n결정 둘", deviceId: dev });
    expect(reqs.find((r) => r.title === "엑셀 보안")!.subcategory).toBe("SECURITY");
    const test = ((await api.get(`/projects/${pid}/test-cases`).expect(200)).body as any[]).find((t) => t.id === tid);
    expect(test).toMatchObject({ description: "엑셀 시험", purpose: "엑셀로 올린 시험", status: "FAIL" });
    expect(test.spec.steps).toEqual([{ branch: false, procedure: "실행한다", expected: "창 표시", result: "PASS", note: "" }, { branch: true, procedure: "실패한 경우", expected: "", result: "FAIL", note: "메시지 없음" }]);
    expect(test.spec.preconditions[3]).toEqual({ condition: "실내", content: "상온" });
    expect(test.spec.expected[0]).toBe("오류 없음");
    expect(test.spec.haltActions).toBe("기록한다");
    const links = (await api.get(`/projects/${pid}/traceability-links`).expect(200)).body as Record<string, string>[];
    expect(links.filter((l) => l.requirementId === fn.id).map((l) => l.designId ?? l.testId).sort()).toEqual([design.id, tid].sort());
    // SRS에도 바로 반영된다
    const srs = JSON.stringify((await api.get(`/projects/${pid}/documents`).expect(200)).body);
    expect(srs).toBeTruthy();
  });

  it("채워진 파일을 받아 고쳐 올리면 바뀐 것만 고치고, 그대로 올리면 아무것도 바뀌지 않는다", async () => {
    const wb = await download(true);
    const reqRows = rowsOf(wb, "요구사항");
    expect(reqRows.find((r) => r["제목"] === "엑셀 기능")).toMatchObject({ 기능구분: "SFR", "담당 CSCI": code, 설계결정사항: "결정 하나\n결정 둘" });
    expect(rowsOf(wb, "시험 절차").map((r) => `${r["순번"]}:${r["가지"]}:${r["결과"]}`)).toEqual(["1::양호", "1-1:Y:불량"]);
    expect(rowsOf(wb, "시험 고정표")).toHaveLength(27); // 5 + 9 + 4 + 9

    const same = (await upload(wb)).body;
    expect(same).toMatchObject({ requirements: { added: 0, updated: 0, unchanged: 2 }, tests: { added: 0, updated: 0, unchanged: 1 }, links: { added: 0 }, useCases: { added: 0, updated: 0, unchanged: 2 }, skipped: [] });

    // 제목 하나를 고치고 본문은 비운다(빈 칸은 그대로 둔다)
    const ws = wb.getWorksheet("요구사항")!;
    const header = (ws.getRow(1).values as string[]).slice(1);
    const rowNo = 2 + reqRows.findIndex((r) => r["제목"] === "엑셀 기능");
    ws.getRow(rowNo).getCell(header.indexOf("제목") + 1).value = "엑셀 기능(수정)";
    ws.getRow(rowNo).getCell(header.indexOf("본문") + 1).value = "";
    expect((await upload(wb)).body).toMatchObject({ requirements: { added: 0, updated: 1, unchanged: 1 } });
    const fn = ((await api.get(`/projects/${pid}/requirements`).expect(200)).body as Record<string, string>[]).find((r) => r.title === "엑셀 기능(수정)")!;
    expect(fn.description).toBe("엑셀로 올린 요구사항");
  });

  it("다른 프로젝트의 식별자는 고치지 않고, 엑셀이 아닌 파일·양식이 아닌 파일은 거절한다", async () => {
    const other = (await createProjectWithDoc(api, "SRS", { name: "엑셀다른체계" })).project.id as string;
    const mine = ((await api.get(`/projects/${pid}/requirements`).expect(200)).body as { id: string; title: string }[])[0];
    const wb = await download(false, other);
    addRow(wb, "요구사항", { 식별자: mine.id, 기능구분: "SFR", 제목: "남의 것을 고치려는 시도" });
    const res = await upload(wb, false, other);
    expect(res.body.requirements).toEqual({ added: 0, updated: 0, unchanged: 0 });
    expect(res.body.skipped[0].reason).toContain("다른 프로젝트");
    expect(((await api.get(`/projects/${pid}/requirements`).expect(200)).body as { id: string; title: string }[]).find((r) => r.id === mine.id)!.title).toBe(mine.title);

    await request(testServer).post(`/api/v1/projects/${pid}/requirements-excel/import`).set("Authorization", `Bearer ${api.token}`).attach("file", Buffer.from("not excel"), { filename: "x.xlsx" }).expect(422);
    const blank = new ExcelJS.Workbook();
    blank.addWorksheet("Sheet1").addRow(["a"]);
    expect((await upload(blank)).status).toBe(422);
  });
});
