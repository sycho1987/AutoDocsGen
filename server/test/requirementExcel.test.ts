import ExcelJS from "exceljs";
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { Api, createProjectWithDoc, loginClient, uniq } from "./helpers";
import { testServer } from "./server";

// 검토회의 단계별 엑셀: 체계 요구사항 → SW 요구사항 → 설계 → 시험 항목(+ 절차·고정표·Use Case), 읽기 전용 추적 매트릭스.
describe("요구사항 엑셀(단계별 시트)", () => {
  let api: Api;
  let pid: string;
  let code: string;
  const dev = uniq("XL-HW");

  const download = async (filled: boolean, projectId = pid, scope = "") => {
    const qs = [filled ? "filled=true" : "", scope ? `scope=${scope}` : ""].filter(Boolean).join("&");
    const res = await request(testServer).get(`/api/v1/projects/${projectId}/requirements-excel${qs ? `?${qs}` : ""}`).set("Authorization", `Bearer ${api.token}`).buffer(true)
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
    for (const k of Object.keys(values)) if (!header.includes(k)) throw new Error(`${sheet}에 '${k}' 열이 없음`);
    ws.addRow(header.map((h) => values[h] ?? ""));
  };
  const rowsOf = (wb: ExcelJS.Workbook, sheet: string) => {
    const ws = wb.getWorksheet(sheet)!;
    const header = (ws.getRow(1).values as string[]).slice(1);
    // 드롭다운(목록 제한)만 걸린 빈 행은 뺀다
    return (ws.getRows(2, Math.max(ws.rowCount - 1, 0)) ?? []).map((r) => Object.fromEntries(header.map((h, i) => [h, String(r.getCell(i + 1).value ?? "")]))).filter((r) => Object.values(r).some(Boolean));
  };
  const setCell = (wb: ExcelJS.Workbook, sheet: string, match: (r: Record<string, string>) => boolean, col: string, value: string) => {
    const ws = wb.getWorksheet(sheet)!;
    const header = (ws.getRow(1).values as string[]).slice(1);
    const index = rowsOf(wb, sheet).findIndex(match); // 채워진 파일의 행은 2행부터 빈 줄 없이 이어진다
    ws.getRow(index + 2).getCell(header.indexOf(col) + 1).value = value;
  };

  beforeAll(async () => {
    api = await loginClient();
    pid = (await createProjectWithDoc(api, "SRS", { name: "엑셀체계" })).project.id;
    code = uniq("X").replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(0, 10);
    await api.post(`/projects/${pid}/devices`, { id: dev, name: "엑셀 CSCI", idCode: code }).expect(201);
    await api.post(`/projects/${pid}/devices/${dev}/units`, { level: "CSC", name: "엑셀 CSC" }).expect(201);
  });

  it("빈 양식은 검토회의 순서의 시트와 안내를 갖고, 범위를 고르면 그 회의까지의 시트만 들어간다", async () => {
    const wb = await download(false);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["체계 요구사항", "SW 요구사항", "설계", "시험 항목", "시험 절차", "시험 고정표", "Use Case", "안내"]);
    expect((wb.getWorksheet("SW 요구사항")!.getRow(1).values as string[]).slice(1)).toEqual(expect.arrayContaining(["상위 요구사항", "CSCI", "검증 방법"]));
    expect((wb.getWorksheet("설계")!.getRow(1).values as string[]).slice(1)).toEqual(expect.arrayContaining(["요구사항 식별자", "할당 CSC/CSU", "설계결정사항"]));
    expect((wb.getWorksheet("시험 항목")!.getRow(1).values as string[]).slice(1)).toContain("확인하는 요구사항");
    expect(wb.getWorksheet("체계 요구사항")!.getCell("B2").dataValidation).toMatchObject({ type: "list" }); // 기능구분 드롭다운
    expect(JSON.stringify(rowsOf(wb, "안내"))).toContain(code);
    expect((await download(false, pid, "SFR")).worksheets.map((w) => w.name)).toEqual(["체계 요구사항", "안내"]);
    expect((await download(false, pid, "SSR")).worksheets.map((w) => w.name)).toEqual(["체계 요구사항", "SW 요구사항", "Use Case", "안내"]);
    expect((await download(false, pid, "CDR")).worksheets.map((w) => w.name)).toEqual(["체계 요구사항", "SW 요구사항", "설계", "Use Case", "안내"]);
    await request(testServer).get(`/api/v1/projects/${pid}/requirements-excel?scope=XYZ`).set("Authorization", `Bearer ${api.token}`).expect(422);
  });

  it("단계별 시트를 채워 올리면 식별자로 서로 이어지고, 미리보기는 저장하지 않는다", async () => {
    const tid = uniq("T-XL");
    const sys = uniq("R-XLSYS");
    const sw = uniq("R-XLSW");
    const wb = await download(false);
    addRow(wb, "체계 요구사항", { 식별자: sys, 기능구분: "SFR", 제목: "체계 탐지", 출처: "제안요청서", "출처 항목": "3.1", "검증 방법": "시험, 데모" });
    addRow(wb, "체계 요구사항", { 기능구분: "ETR", "세부 구분": "패키징", 제목: "체계 포장" });
    addRow(wb, "체계 요구사항", { 기능구분: "SFR", 제목: "모르는 방법", "검증 방법": "시뮬레이션" });
    addRow(wb, "SW 요구사항", { 식별자: sw, "상위 요구사항": `${sys}, R-NOPE`, CSCI: code, 기능구분: "SFR", 제목: "엑셀 기능", 본문: "엑셀로 올린 요구사항", "검증 방법": "시험", "관련 Use Case": "UC-XL-1, UC-NOPE" });
    addRow(wb, "SW 요구사항", { 기능구분: "SSR", CSCI: code, "세부 구분": "보안", 제목: "엑셀 보안" });
    addRow(wb, "SW 요구사항", { 기능구분: "SFR", 제목: "CSCI 없는 새 SW 요구사항" });
    addRow(wb, "SW 요구사항", { 기능구분: "SFR", CSCI: "없는장비", 제목: "모르는 장비" });
    addRow(wb, "설계", { "요구사항 식별자": sw, "구현 개요": "모듈로 구현", 설계결정사항: "결정 하나\n결정 둘", "할당 CSC/CSU": "엑셀 CSC, 없는 CSC", "설계 식별자": "D-NOPE-1" });
    addRow(wb, "설계", { "요구사항 식별자": sys, "구현 개요": "체계에는 설계 없음" });
    addRow(wb, "Use Case", { 식별자: "UC-XL-1", "Use Case명": "엑셀 Use Case", 기능구분: "SFR", CSCI: code });
    addRow(wb, "시험 항목", { 식별자: tid, "확인하는 요구사항": `${sw}, R-NOPE2`, 기능구분: "SFR", CSCI: code, 시험명: "엑셀 시험", "개요 및 목적": "엑셀로 올린 시험", "정지 시 행동": "기록한다" });
    addRow(wb, "시험 절차", { "시험 식별자": tid, 시험절차: "실행한다", 예상결과: "창 표시", 결과: "양호" });
    addRow(wb, "시험 절차", { "시험 식별자": tid, 가지: "Y", 시험절차: "실패한 경우", 결과: "불량", 비고: "메시지 없음" });
    addRow(wb, "시험 절차", { "시험 식별자": tid, 시험절차: "잘못된 결과", 결과: "OK" });
    addRow(wb, "시험 고정표", { "시험 식별자": tid, 표: "선행 조건", 구분: "실험 환경 조건", 조건: "실내", 내용: "상온" });
    addRow(wb, "시험 고정표", { "시험 식별자": tid, 표: "선행 조건", 구분: "없는 구분", 내용: "x" });

    const preview = (await upload(wb, true)).body;
    expect(preview).toMatchObject({ dryRun: true, requirements: { added: 4 }, tests: { added: 1 }, design: { updated: 1 }, useCases: { added: 1 } });
    expect((await api.get(`/projects/${pid}/requirements`).expect(200)).body).toHaveLength(0); // 미리보기는 저장하지 않는다

    const res = await upload(wb);
    // 연결: 상위 1, Use Case 1, 할당 1, 시험 1
    expect(res.body).toMatchObject({ dryRun: false, requirements: { added: 4, updated: 0 }, tests: { added: 1 }, design: { updated: 1 }, links: { added: 4 }, useCases: { added: 1 } });
    const reasons = (res.body.skipped as { sheet: string; reason: string }[]).map((s) => `${s.sheet}: ${s.reason}`).join(" | ");
    for (const part of ["시뮬레이션", "R-NOPE", "UC-NOPE", "CSCI가 필요함", "없는장비", "없는 CSC", "D-NOPE-1", "설계: 체계 요구사항", "R-NOPE2", "OK", "없는 구분"]) expect(reasons).toContain(part);

    const reqs = (await api.get(`/projects/${pid}/requirements`).expect(200)).body as Record<string, any>[];
    expect(reqs.find((r) => r.id === sys)).toMatchObject({ deviceId: null, source: "제안요청서", sourceRef: "3.1", verificationMethods: ["DEMO", "TEST"] });
    expect(reqs.find((r) => r.title === "체계 포장")).toMatchObject({ deviceId: null, subcategory: "PACKAGING" });
    expect(reqs.find((r) => r.id === sw)).toMatchObject({ deviceId: dev, parentRequirementIds: [sys], verificationMethods: ["TEST"], designOverview: "모듈로 구현", designDecisions: "결정 하나\n결정 둘" });
    expect(reqs.find((r) => r.id === sw)!.allocatedUnitIds).toHaveLength(1);
    expect(reqs.find((r) => r.title === "엑셀 보안")!.id).toMatch(new RegExp(`^R-${code}-SSR-\\d{3}$`)); // 식별자를 비우면 규칙대로
    const ucs = (await api.get(`/projects/${pid}/use-cases`).expect(200)).body as { code: string; requirementIds: string[] }[];
    expect(ucs.find((u) => u.code === "UC-XL-1")!.requirementIds).toEqual([sw]);
    const test = ((await api.get(`/projects/${pid}/test-cases`).expect(200)).body as any[]).find((t) => t.id === tid);
    expect(test).toMatchObject({ description: "엑셀 시험", purpose: "엑셀로 올린 시험", status: "FAIL" });
    expect(test.spec.steps).toEqual([{ branch: false, procedure: "실행한다", expected: "창 표시", result: "PASS", note: "" }, { branch: true, procedure: "실패한 경우", expected: "", result: "FAIL", note: "메시지 없음" }]);
    expect(test.spec.preconditions[3]).toEqual({ condition: "실내", content: "상온" });
    expect(test.spec.haltActions).toBe("기록한다");
    const links = (await api.get(`/projects/${pid}/traceability-links`).expect(200)).body as { requirementId: string; testId: string | null }[];
    expect(links.filter((l) => l.testId === tid).map((l) => l.requirementId)).toEqual([sw]);
  });

  it("채워진 파일은 추적 매트릭스를 담고, 그대로 올리면 아무것도 바뀌지 않으며, 고친 칸만 반영된다", async () => {
    const wb = await download(true);
    expect(wb.worksheets.map((w) => w.name)).toContain("추적 매트릭스");
    const matrix = rowsOf(wb, "추적 매트릭스");
    const swRow = rowsOf(wb, "SW 요구사항").find((r) => r["제목"] === "엑셀 기능")!;
    expect(matrix.find((r) => r["SW 요구사항"] === swRow["식별자"])).toMatchObject({ "체계 요구사항 제목": "체계 탐지", "할당 CSC/CSU": "엑셀 CSC", "시험 상태": "불량" });
    expect(matrix.find((r) => r["체계 요구사항 제목"] === "체계 포장")!["SW 요구사항"]).toBe(""); // 할당 안 된 체계 요구사항도 한 줄
    expect(rowsOf(wb, "설계").find((r) => r["요구사항 식별자"] === swRow["식별자"])).toMatchObject({ 설계결정사항: "결정 하나\n결정 둘", "할당 CSC/CSU": "엑셀 CSC" });
    expect(rowsOf(wb, "시험 절차").map((r) => `${r["순번"]}:${r["가지"]}:${r["결과"]}`)).toEqual(["1::양호", "1-1:Y:불량"]);
    expect(rowsOf(wb, "시험 고정표")).toHaveLength(27); // 5 + 9 + 4 + 9

    const same = (await upload(wb)).body;
    expect(same).toMatchObject({ requirements: { added: 0, updated: 0, unchanged: 4 }, design: { updated: 0, unchanged: 2 }, tests: { added: 0, updated: 0, unchanged: 1 }, links: { added: 0 }, useCases: { added: 0, updated: 0, unchanged: 1 }, skipped: [] });

    // 제목 하나를 고치고 본문은 비운다(빈 칸은 그대로 둔다)
    setCell(wb, "SW 요구사항", (r) => r["제목"] === "엑셀 기능", "제목", "엑셀 기능(수정)");
    setCell(wb, "SW 요구사항", (r) => r["제목"] === "엑셀 기능", "본문", "");
    setCell(wb, "설계", (r) => r["요구사항 식별자"] === swRow["식별자"], "구현 개요", "고친 개요");
    expect((await upload(wb)).body).toMatchObject({ requirements: { updated: 1, unchanged: 3 }, design: { updated: 1 } });
    const fn = ((await api.get(`/projects/${pid}/requirements`).expect(200)).body as Record<string, string>[]).find((r) => r.id === swRow["식별자"])!;
    expect(fn).toMatchObject({ title: "엑셀 기능(수정)", description: "엑셀로 올린 요구사항", designOverview: "고친 개요" });
  });

  it("체계·SW 요구사항은 제 시트에서만 고치고, 예전 양식·다른 프로젝트·엑셀이 아닌 파일은 받지 않는다", async () => {
    const reqs = (await api.get(`/projects/${pid}/requirements`).expect(200)).body as { id: string; title: string; deviceId: string | null }[];
    const sw = reqs.find((r) => r.deviceId)!;
    const sys = reqs.find((r) => !r.deviceId)!;
    const wb = await download(false);
    addRow(wb, "체계 요구사항", { 식별자: sw.id, 제목: "SW를 체계 시트에서" });
    addRow(wb, "SW 요구사항", { 식별자: sys.id, 제목: "체계를 SW 시트에서" });
    const res = (await upload(wb)).body;
    expect(res.requirements).toEqual({ added: 0, updated: 0, unchanged: 0 });
    expect(res.skipped.map((s: { reason: string }) => s.reason).join(" | ")).toMatch(/SW 요구사항 시트에서 고칩니다.*체계 요구사항 시트에서 고칩니다/);

    const old = new ExcelJS.Workbook();
    old.addWorksheet("요구사항").addRow(["식별자", "기능구분"]);
    const oldRes = await upload(old);
    expect(oldRes.status).toBe(422);
    expect(oldRes.body.detail ?? oldRes.body.message).toContain("예전(0.8) 양식");

    const other = (await createProjectWithDoc(api, "SRS", { name: "엑셀다른체계" })).project.id as string;
    const foreign = await download(false, other);
    addRow(foreign, "체계 요구사항", { 식별자: sys.id, 기능구분: "SFR", 제목: "남의 것을 고치려는 시도" });
    const r2 = await upload(foreign, false, other);
    expect(r2.body.requirements).toEqual({ added: 0, updated: 0, unchanged: 0 });
    expect(r2.body.skipped[0].reason).toContain("다른 프로젝트");
    expect(((await api.get(`/projects/${pid}/requirements`).expect(200)).body as { id: string; title: string }[]).find((r) => r.id === sys.id)!.title).toBe(sys.title);

    await request(testServer).post(`/api/v1/projects/${pid}/requirements-excel/import`).set("Authorization", `Bearer ${api.token}`).attach("file", Buffer.from("not excel"), { filename: "x.xlsx" }).expect(422);
    const blank = new ExcelJS.Workbook();
    blank.addWorksheet("Sheet1").addRow(["a"]);
    expect((await upload(blank)).status).toBe(422);
  });
});
