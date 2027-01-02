import ExcelJS from "exceljs";
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { testServer } from "./server";
import { Api, loginClient, uniq } from "./helpers";
import { parseFileTable, summaryBucket } from "../src/services/installedSoftware";
import { cellToString } from "../src/services/excelCells";

// 탑재 SW 목록(services/installedSoftware.ts, routes/artifacts.ts): 외부 라이브러리·산출 파일 → SPS 2·2.1~2.3, SCS 4장, 별첨1-17 엑셀.
let api: Api;
beforeAll(async () => {
  api = await loginClient();
});

async function xlsx(rows: (string | number)[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("S");
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
const getBuffer = (path: string) =>
  request(testServer).get(`/api/v1${path}`).set("Authorization", `Bearer ${api.token}`).buffer(true).parse((res, cb) => {
    const c: Buffer[] = [];
    res.on("data", (x: Buffer) => c.push(x));
    res.on("end", () => cb(null, Buffer.concat(c)));
  });
const sheetRows = async (buf: Buffer) => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  return (wb.worksheets[0].getSheetValues() as unknown[][]).filter(Boolean).map((r) => r.slice(1).map((v) => (v == null ? "" : String(v))));
};

/** SPS·SCS를 고르고 디바이스 둘을 만든 프로젝트 */
async function setup() {
  const project = (await api.post("/projects", { name: uniq("탑재SW") }).expect(201)).body as { id: string };
  await api.put(`/projects/${project.id}/documents`, [{ documentTypeCode: "SPS", status: "PLANNED" }, { documentTypeCode: "SCS", status: "PLANNED" }]).expect(200);
  const a = uniq("HDEV"), b = uniq("HDEV");
  await api.post(`/projects/${project.id}/devices`, { id: a, name: "운용 서버", drawingNo: "D-100", partNo: "P-100", purpose: "표적 처리" }).expect(201);
  await api.post(`/projects/${project.id}/devices`, { id: b, name: "운용 콘솔" }).expect(201);
  const docs = (await api.get(`/projects/${project.id}/documents`).expect(200)).body as { id: string; documentTypeCode: string }[];
  return { pid: project.id, a, b, sps: docs.find((d) => d.documentTypeCode === "SPS")!.id, scs: docs.find((d) => d.documentTypeCode === "SCS")!.id };
}
type Sec = { chapterNo: string; blocks: { latestRevision: { payload: { caption?: string; columns?: string[]; rows?: string[][]; generator?: { kind: string } } } | null }[] };
const table = async (pid: string, docId: string, chapterNo: string, kind: string) =>
  ((await api.get(`/projects/${pid}/documents/${docId}`).expect(200)).body.sections as Sec[]).find((s) => s.chapterNo === chapterNo)!.blocks.map((b) => b.latestRevision?.payload).find((p) => p?.generator?.kind === kind);

describe("탑재 SW 목록 규칙", () => {
  it("SCS 4장 요약 칸: 기규격은 연구개발, 상용은 외산구분대로, 관급, 나머지는 기타", () => {
    expect(summaryBucket({ libraryType: "REUSE_SPEC", origin: null })).toBe("dev");
    expect(summaryBucket({ libraryType: "COMMERCIAL", origin: "DOMESTIC" })).toBe("domestic");
    expect(summaryBucket({ libraryType: "COMMERCIAL", origin: "FOREIGN" })).toBe("foreign");
    expect(summaryBucket({ libraryType: "GOVERNMENT_FURNISHED", origin: null })).toBe("gov");
    expect(summaryBucket({ libraryType: "OPEN_SOURCE", origin: "FOREIGN" })).toBe("other");
  });

  it("엑셀 파일 목록은 머리글 이름으로 읽고, 파일명이 없거나 숫자 칸이 잘못된 행은 건너뛴다", () => {
    const r = parseFileTable("SOURCE", { columns: ["파일명", "순번", "라인수", "크기(Byte)", "SW 구분"], rows: [["a.c", "1", "120", "1,234", "개발"], ["", "2", "", "", ""], ["b.c", "x", "", "", ""], ["", "", "", "", ""]] });
    expect(r.rows).toEqual([expect.objectContaining({ filename: "a.c", seq: 1, loc: 120, sizeBytes: 1234, swCategory: "개발" })]);
    expect(r.skipped.map((x) => x.row)).toEqual([3, 4]);
    expect(() => parseFileTable("OTHER", { columns: ["이름"], rows: [] })).toThrow(/파일명/);
  });

  it("숫자 칸은 0 이상의 정수만(INT 칸 상한 이하), 글자 칸은 API와 같은 길이까지 받는다(넘으면 그 행을 건너뜀)", () => {
    const r = parseFileTable("SOURCE", {
      columns: ["파일명", "순번", "라인수", "기능설명"],
      rows: [["ok.c", "1", "10", ""], ["half.c", "2", "12.5", ""], ["neg.c", "-1", "", ""], ["big.c", "3000000000", "", ""], ["long.c", "4", "", "가".repeat(2001)]],
    });
    expect(r.rows.map((x) => x.filename)).toEqual(["ok.c"]);
    expect(r.skipped.map((x) => x.row)).toEqual([3, 4, 5, 6]);
    expect(r.skipped[3].reason).toMatch(/기능 ?설명.*2000자/);
  });

  it("엑셀 셀: 수식은 결과, 하이퍼링크·서식 글자는 글자만, 날짜는 YYYY-MM-DD", () => {
    expect(cellToString({ formula: "A1*2", result: 42 } as never)).toBe("42");
    expect(cellToString({ text: "app.exe", hyperlink: "file:///app.exe" } as never)).toBe("app.exe");
    expect(cellToString({ richText: [{ text: "ma" }, { text: "in.c" }] } as never)).toBe("main.c");
    expect(cellToString(new Date(Date.UTC(2026, 10, 1)))).toBe("2026-11-01");
    expect(cellToString({ error: "#N/A" } as never)).toBe("#N/A");
    expect(cellToString(null)).toBe("");
  });
});

describe("탑재 SW 목록 API와 자동 생성 표", () => {
  it("외부 라이브러리를 여러 디바이스에 적용하면 SPS 2장·SCS 4장 표가 만들어지고 고치면 따라간다", async () => {
    const { pid, a, b, sps, scs } = await setup();
    // 디바이스 목록은 장비에서 만든다(용도 포함)
    expect((await table(pid, sps, "2", "sps-devices"))!.rows).toEqual([[a, "운용 서버", "표적 처리", "D-100", "P-100"], [b, "운용 콘솔", "", "", ""]].sort((x, y) => x[0].localeCompare(y[0])));

    // 디바이스 정보는 화면에서 고친다(PATCH) → 표가 따라간다
    await api.patch(`/projects/${pid}/devices/${encodeURIComponent(b)}`, { purpose: "상황 표시", drawingNo: "D-200", partNo: null }).expect(200);
    expect((await table(pid, sps, "2", "sps-devices"))!.rows!.find((r) => r[0] === b)).toEqual([b, "운용 콘솔", "상황 표시", "D-200", ""]);

    const os = (await api.post(`/projects/${pid}/external-libraries`, { name: "RTOS", version: "7.1", libraryType: "COMMERCIAL", origin: "FOREIGN", manufacturer: "Wind", swKind: "OS", deviceIds: [a, b] }).expect(201)).body;
    expect(os).toMatchObject({ code: "lib-001", deviceIds: [a, b].sort() });
    await api.post(`/projects/${pid}/external-libraries`, { name: "지도 엔진", libraryType: "GOVERNMENT_FURNISHED", deviceIds: [b] }).expect(201);
    await api.post(`/projects/${pid}/external-libraries`, { code: "lib-001", name: "중복", libraryType: "OTHER" }).expect(409);

    const libs = (await table(pid, sps, "2", "sps-libraries"))!;
    expect(libs.rows![0]).toEqual(["lib-001", "상용", "RTOS", "7.1", "Wind", "국외", [a, b].sort().join(", "), ""]);
    const summary = (await table(pid, scs, "4", "scs-sw-summary"))!.rows!;
    expect(summary.find((r) => r[0] === "운용 콘솔")).toEqual(["운용 콘솔", "3", "1", "0", "1", "1", "0"]);
    expect(summary.find((r) => r[0] === "운용 서버")).toEqual(["운용 서버", "2", "1", "0", "1", "0", "0"]);

    await api.patch(`/external-libraries/${os.id}`, { deviceIds: [a], origin: "DOMESTIC" }).expect(200);
    const after = (await table(pid, scs, "4", "scs-sw-summary"))!.rows!;
    expect(after.find((r) => r[0] === "운용 콘솔")).toEqual(["운용 콘솔", "2", "1", "0", "0", "1", "0"]);
    expect(after.find((r) => r[0] === "운용 서버")).toEqual(["운용 서버", "2", "1", "1", "0", "0", "0"]);
    await api.delete(`/external-libraries/${os.id}`).expect(204);
    expect(((await api.get(`/projects/${pid}/external-libraries`).expect(200)).body as unknown[]).length).toBe(1);
  });

  it("파일 목록은 엑셀로 올려 디바이스·종류마다 통째로 바꾸고, 화면에서 한 줄씩 고치며, 같은 열로 내려받는다", async () => {
    const { pid, a, sps } = await setup();
    const up = (file: Buffer, kind: string) =>
      request(testServer).post(`/api/v1/projects/${pid}/artifact-files/import`).set("Authorization", `Bearer ${api.token}`).field("deviceId", a).field("kind", kind).attach("file", file, "f.xlsx");
    const first = await up(await xlsx([["순번", "파일명", "버전", "크기(Byte)", "첵섬", "수정일", "SW부품번호", "기능설명", "SW구분"], [1, "app.exe", "1.0", 123456, "ab12", "2026.11.01", "P-1", "운용 프로그램", "개발"], [2, "old.dll", "0.9", 10, "", "", "", "", "lib-001"]]), "EXECUTABLE").expect(200);
    expect(first.body).toMatchObject({ importedCount: 2, skippedRows: [] });
    await up(await xlsx([["순번", "파일명", "버전", "크기(Byte)"], [1, "app.exe", "1.1", 2000]]), "EXECUTABLE").expect(200); // 통째로 바꾼다
    const exe = (await table(pid, sps, "2.1", "sps-files-executable"))!;
    expect(exe.columns![0]).toBe("구분");
    expect(exe.rows).toEqual([["운용 서버", "1", "app.exe", "1.1", "2,000", "", "", "", "", ""]]);

    // 화면에서 한 줄 추가·수정·삭제
    const added = (await api.post(`/projects/${pid}/artifact-files`, { deviceId: a, kind: "SOURCE", filename: "main.c", loc: 300, swCategory: "개발" }).expect(201)).body;
    expect(added.seq).toBe(1);
    await api.patch(`/artifact-files/${added.id}`, { loc: 320 }).expect(200);
    expect((await table(pid, sps, "2.2", "sps-files-source"))!.rows![0]).toEqual(["1", "main.c", "", "", "", "", "320", "", "개발"]);

    const down = await sheetRows((await getBuffer(`/projects/${pid}/artifact-files/export?deviceId=${encodeURIComponent(a)}&kind=EXECUTABLE`).expect(200)).body as Buffer);
    expect(down[0]).toEqual(["순번", "파일명", "버전", "크기(Byte)", "첵섬", "수정일", "SW부품번호", "기능설명", "SW구분"]);
    expect(down[1].slice(0, 4)).toEqual(["1", "app.exe", "1.1", "2000"]);
    await api.delete(`/artifact-files/${added.id}`).expect(204);
    // 마지막 줄을 지우면 이미 만든 자동 표는 "해당 사항 없음"이 된다(지운 파일이 문서에 남지 않게)
    expect((await table(pid, sps, "2.2", "sps-files-source"))!.rows).toEqual([["해당 사항 없음", "", "", "", "", "", "", "", ""]]);
    // 디바이스·종류가 잘못된 올리기는 422(올라온 임시 파일도 지운다)
    await up(await xlsx([["파일명"], ["x.exe"]]), "NOPE").expect(422);
    await getBuffer(`/projects/${pid}/artifact-files/export?deviceId=${encodeURIComponent(a)}&kind=NOPE`).expect(422);
  });

  it("디바이스 이름·식별자를 바꾸면 탑재 SW 표가 따라가고, 산출 파일이 있는 디바이스는 확인 후에 지운다", async () => {
    const { pid, b, sps, scs } = await setup();
    await api.post(`/projects/${pid}/external-libraries`, { name: "RTOS", libraryType: "COMMERCIAL", deviceIds: [b] }).expect(201);
    await api.post(`/projects/${pid}/artifact-files`, { deviceId: b, kind: "EXECUTABLE", filename: "console.exe" }).expect(201);
    await api.patch(`/projects/${pid}/devices/${encodeURIComponent(b)}`, { name: "상황 콘솔" }).expect(200);
    expect((await table(pid, sps, "2.1", "sps-files-executable"))!.rows![0][0]).toBe("상황 콘솔");
    expect((await table(pid, scs, "4", "scs-sw-summary"))!.rows!.map((r) => r[0])).toContain("상황 콘솔");

    const guarded = await api.delete(`/projects/${pid}/devices/${encodeURIComponent(b)}`).expect(409);
    expect(guarded.body.detail).toMatch(/산출 파일 목록 1줄.*외부 라이브러리 적용 1건/);
    await api.delete(`/projects/${pid}/devices/${encodeURIComponent(b)}?confirm=true`).expect(204);
    expect((await table(pid, sps, "2.1", "sps-files-executable"))!.rows).toEqual([["해당 사항 없음", "", "", "", "", "", "", "", "", ""]]);
    expect((await table(pid, scs, "4", "scs-sw-summary"))!.rows!.map((r) => r[0])).toEqual(["운용 서버"]);
  });

  it("식별자를 빈 값으로 고치면 '식별자 없음'이 되어 여러 라이브러리가 함께 비워 둘 수 있다", async () => {
    const { pid } = await setup();
    const x = (await api.post(`/projects/${pid}/external-libraries`, { name: "X", libraryType: "OTHER" }).expect(201)).body;
    const y = (await api.post(`/projects/${pid}/external-libraries`, { name: "Y", libraryType: "OTHER" }).expect(201)).body;
    await api.patch(`/external-libraries/${x.id}`, { code: "" }).expect(200);
    expect((await api.patch(`/external-libraries/${y.id}`, { code: "" }).expect(200)).body.code).toBeNull();
  });

  it("별첨1-17 체계 탑재 SW 목록 엑셀: 디바이스마다 개발 SW 한 줄과 적용한 외부 라이브러리 줄", async () => {
    const { pid, a, b } = await setup();
    await api.patch(`/projects/${pid}/devices/${encodeURIComponent(b)}`, { parentDeviceId: a }).expect(200);
    await api.post(`/projects/${pid}/external-libraries`, { name: "RTOS", version: "7.1", libraryType: "COMMERCIAL", origin: "FOREIGN", swKind: "OS", language: "C", license: "", supplier: "OO상사", deviceIds: [b] }).expect(201);
    await api.post(`/projects/${pid}/artifact-files`, { deviceId: a, kind: "EXECUTABLE", filename: "app.exe", version: "2.0" }).expect(201);
    await api.post(`/projects/${pid}/artifact-files`, { deviceId: a, kind: "SOURCE", filename: "a.c", loc: 100 }).expect(201);
    await api.post(`/projects/${pid}/artifact-files`, { deviceId: a, kind: "SOURCE", filename: "b.c", loc: 50 }).expect(201);
    const rows = await sheetRows((await getBuffer(`/projects/${pid}/installed-software.xlsx`).expect(200)).body as Buffer);
    expect(rows[0].slice(0, 8)).toEqual(["순번", "분야", "장비명", "CSCI 기술자료번호", "디바이스 도면번호", "디바이스 부품번호", "개발구분", "소프트웨어명"]);
    expect(rows[0]).toHaveLength(18); // 순번 + 17칸
    const devA = rows.find((r) => r[7] === a)!;
    expect(devA).toEqual(["1", "", "운용 서버", "", "D-100", "P-100", "개발", a, "2.0", "임무SW", "국내", "", "150", "", "", "", "", ""]);
    const lib = rows.find((r) => r[7] === "RTOS")!;
    expect(lib.slice(2, 15)).toEqual(["운용 서버", "", "", "", "상용", "RTOS", "7.1", "운영체제", "외산", "C", "-", "", "OO상사"]); // 장비명은 최상위 장비
  });
});
