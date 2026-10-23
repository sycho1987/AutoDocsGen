import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { testServer } from "./server";
import { Api, loginClient, uniq } from "./helpers";
import { hwpxWithTables } from "./hwpFixture";
import { extractHwpTables, sniffHwp, zipUnpackedSize } from "../src/services/hwpImport/extract";
import { idFinder, RecognizeLimitError, recognizeTables } from "../src/services/hwpImport/recognize";
import { DEFAULT_RULES } from "../src/services/identifiers";

// 한글 문서 가져오기: rhwp(@rhwp/core)로 표를 읽고(작업 스레드), 구성·식별자·추적표를 알아내 프로젝트에 덮어쓴다.

describe("표 인식 (순수 함수)", () => {
  const find = idFinder(DEFAULT_RULES);

  it("식별자를 찾고 장비명 뒤 괄호 설명·여러 가지 대시를 정리한다", () => {
    expect(find("R-VCS(Validation C2 System)-SFR-001, D–VCS–IEIR–012 / T-VCS-SFR-00x").map((f) => f.id)).toEqual(["R-VCS-SFR-001", "D-VCS-IEIR-012"]);
    expect(find("XR-VCS-SFR-001 R-VCS-ABC-001")).toEqual([]);
  });

  it("구성표·추적표·식별자표를 구분하고 규칙 설명 표는 건너뛴다", () => {
    const rec = recognizeTables(
      [
        { heading: "1.2.3.1 식별자 부여규칙", rows: [["구분", "내용"], ["식별자 사례", "R-SRV-SFR-101"]] },
        { heading: "3.1 구성", rows: [["구분", "명칭", "설계식별자"], ["CSC", "수집 CSC", "D-AAA-SFR-100"], ["CSU", "　└ 입력 CSU", "D-AAA-SFR-101"], ["CSC", "표시 CSC", ""]] },
        { heading: "2 요구사항", rows: [["식별자", "요구사항", "출처"], ["R-AAA-SFR-001", "○ 표적 추적\n상세", "ROC"], ["R-AAA-IEIR-002", "연동", ""]] },
        { heading: "인터페이스", rows: [["식별자명(식별자)", "대상"], ["표적정보 수신(R-AAA-IEIR-003)", "레이다"]] },
        { heading: "5 추적성", rows: [["SW 요구사항 식별자", "SW 설계 식별자", "SW 시험 식별자"], ["R-AAA-SFR-001", "D-AAA-SFR-100, D-AAA-SFR-101", "T-AAA-SFR-001"], ["R-AAA-IEIR-002", "\"추후결정\"", "T-AAA-IEIR-001"]] },
        { heading: "부록", rows: [["구성요소(CSU)", "설계 식별자"], ["CSU 예시", "D-AAA-SFR-0XX"]] },
      ],
      DEFAULT_RULES
    );
    expect(rec.tables.map((t) => t.kind)).toEqual(["other", "structure", "items", "items", "trace", "other"]);
    expect(rec.units).toEqual([
      { level: "CSC", name: "수집 CSC", designIdentifier: "D-AAA-SFR-100", parent: null },
      { level: "CSU", name: "입력 CSU", designIdentifier: "D-AAA-SFR-101", parent: 0 },
      { level: "CSC", name: "표시 CSC", designIdentifier: null, parent: null },
    ]);
    const name = (id: string) => rec.items.find((i) => i.id === id)?.name;
    expect(name("R-AAA-SFR-001")).toBe("표적 추적");
    expect(name("R-AAA-IEIR-003")).toBe("표적정보 수신");
    expect(name("D-AAA-SFR-100")).toBe("수집 CSC");
    expect(rec.items.some((i) => i.id === "R-SRV-SFR-101")).toBe(false);
    // 설계마다 연결 하나, 시험은 앞에서부터 짝짓는다
    expect(rec.links).toEqual([
      { requirementId: "R-AAA-SFR-001", designId: "D-AAA-SFR-100", testId: "T-AAA-SFR-001" },
      { requirementId: "R-AAA-SFR-001", designId: "D-AAA-SFR-101", testId: null },
      { requirementId: "R-AAA-IEIR-002", designId: null, testId: "T-AAA-IEIR-001" },
    ]);
  });

  it("세로로 병합된 칸(빈 칸)은 위 행의 값을 이어받고, 규칙 형식이 아닌 설계식별자는 쓰지 않는다", () => {
    const rec = recognizeTables(
      [
        { heading: "구성", rows: [["구분", "명칭", "설계식별자"], ["CSC", "가 CSC", "해당없음"], ["CSU", "나 CSU", "D-AAA-SFR-101"], ["", "다 CSU", "D-AAA-SFR-102"]] },
        { heading: "추적성", rows: [["요구사항 식별자", "설계 식별자", "시험 식별자"], ["R-AAA-SFR-001", "D-AAA-SFR-101", "T-AAA-SFR-001"], ["", "D-AAA-SFR-102", "T-AAA-SFR-002"], ["\"추후결정\"", "D-AAA-SFR-103", ""]] },
      ],
      DEFAULT_RULES
    );
    expect(rec.units.map((u) => [u.level, u.name, u.designIdentifier, u.parent])).toEqual([["CSC", "가 CSC", null, null], ["CSU", "나 CSU", "D-AAA-SFR-101", 0], ["CSU", "다 CSU", "D-AAA-SFR-102", 0]]);
    expect(rec.notes.join(" ")).toContain("규칙 형식이 아닌 설계식별자 1개");
    // 빈 요구사항 칸은 위 행을 잇고, 글자가 있는데 식별자가 아니면("추후결정") 잇지 않는다
    expect(rec.links).toEqual([
      { requirementId: "R-AAA-SFR-001", designId: "D-AAA-SFR-101", testId: "T-AAA-SFR-001" },
      { requirementId: "R-AAA-SFR-001", designId: "D-AAA-SFR-102", testId: "T-AAA-SFR-002" },
    ]);
  });

  it("한 파일에서 알아낼 연결 수에 상한이 있다(서버 본체가 멈추지 않게)", () => {
    const ids = (k: string) => Array.from({ length: 30 }, (_, i) => `${k}-AAA-SFR-${String(i + 1).padStart(3, "0")}`).join(" ");
    expect(() => recognizeTables([{ heading: "추적성", rows: [["요구사항 식별자", "설계 식별자"], [ids("R"), ids("D")]] }], DEFAULT_RULES)).toThrow(RecognizeLimitError);
  });

  it("한글 파일 형식을 앞부분으로 가린다", () => {
    expect(sniffHwp(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0]))).toBe("HWP");
    expect(sniffHwp(Buffer.from("PK\x03\x04"))).toBe("HWPX");
    expect(sniffHwp(Buffer.from("%PDF-1.7"))).toBeNull();
  });
});

describe("한글 표 읽기 (rhwp)", () => {
  it("우리가 만든 HWPX의 표를 행·열 그대로 읽는다", async () => {
    const buf = await hwpxWithTables([{ heading: "구성", columns: ["구분", "명칭"], rows: [["CSC", "가 CSC"], ["CSU", "나 CSU"]] }]);
    const doc = await extractHwpTables(buf);
    expect(doc.format).toBe("HWPX");
    expect(doc.pageCount).toBeGreaterThan(0);
    expect(doc.tables.some((t) => JSON.stringify(t.rows) === JSON.stringify([["구분", "명칭"], ["CSC", "가 CSC"], ["CSU", "나 CSU"]]))).toBe(true);
  }, 60_000);

  it("HWPX를 모두 풀었을 때 200MB를 넘으면 파서에 넘기기 전에 거절한다(압축 폭탄)", async () => {
    const buf = await hwpxWithTables([{ heading: "표", columns: ["a"], rows: [["1"]] }]);
    expect(zipUnpackedSize(buf)).toBeGreaterThan(0);
    // 중앙 디렉터리 첫 항목의 "풀린 크기"를 크게 고친다
    const bomb = Buffer.from(buf);
    const cd = bomb.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    bomb.writeUInt32LE(0xf0000000, cd + 24);
    await expect(extractHwpTables(bomb)).rejects.toThrow("200MB");
  }, 60_000);

  it("한글 파일이 아니거나 깨진 파일은 알기 쉬운 오류로 거절한다", async () => {
    await expect(extractHwpTables(Buffer.from("not a document"))).rejects.toThrow("한글 파일");
    await expect(extractHwpTables(Buffer.from("PK\x03\x04broken zip"))).rejects.toThrow(/한글|파일/);
  }, 60_000);
});

describe("한글 문서 가져오기 API", () => {
  let api: Api;
  let pid: string;
  const code = `H${Date.now().toString(36).toUpperCase().slice(-5)}`;
  const dev = uniq("HWP-DEV");
  const id = (kind: "R" | "D" | "T", cat: string, n: number) => `${kind}-${code}-${cat}-${String(n).padStart(3, "0")}`;
  let file: Buffer;

  const send = (path: string, buf: Buffer, fields: Record<string, string> = {}) => {
    let r = request(testServer).post(`/api/v1/projects/${pid}/${path}`).set("Authorization", `Bearer ${api.token}`).attach("file", buf, "기존 SDD.hwpx");
    for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
    return r;
  };

  beforeAll(async () => {
    api = await loginClient();
    pid = (await api.post("/projects", { name: uniq("한글가져오기") }).expect(201)).body.id;
    await api.post(`/projects/${pid}/devices`, { id: dev, name: "가져오기 CSCI", idCode: code }).expect(201);
    file = await hwpxWithTables([
      { heading: "소프트웨어 형상항목 구성", columns: ["구분", "명칭", "설계식별자"], rows: [["CSC", "수집 CSC", id("D", "SFR", 100)], ["CSU", "　└ 입력 CSU", id("D", "SFR", 101)], ["CSC", "표시 CSC", ""]] },
      { heading: "요구사항", columns: ["요구사항 식별자", "요구사항명"], rows: [[id("R", "SFR", 1), "표적 추적"], [id("R", "IEIR", 2), "레이다 연동"]] },
      { heading: "시험 항목 목록", columns: ["시험 식별자", "시험명"], rows: [[id("T", "SFR", 1), "추적 시험"]] },
      { heading: "요구사항 추적성", columns: ["SW 요구사항 식별자", "SW 설계 식별자", "SW 시험 식별자"], rows: [[id("R", "SFR", 1), id("D", "SFR", 101), id("T", "SFR", 1)]] },
    ]);
  }, 60_000);

  it("미리보기: 아무것도 저장하지 않고 CSCI를 짐작해 추가될 내용을 보여 준다", async () => {
    const res = await send("hwp-imports/preview", file).expect(200);
    expect(res.body.format).toBe("HWPX");
    expect(res.body.structure.deviceId).toBe(dev);
    expect(res.body.structure.guessed).toBe(true);
    expect(res.body.summary).toMatchObject({ unitsNew: 3, itemsNew: 5, itemsSkip: 0, links: 1 });
    expect((await api.get(`/projects/${pid}/requirements`).expect(200)).body).toEqual([]);
  }, 60_000);

  it("가져오기: 구성·식별자·연결을 넣고, 다시 가져오면 덮어쓴다(중복 없음)", async () => {
    const first = await send("hwp-imports", file).expect(200);
    expect(first.body.counts).toMatchObject({ unitsAdded: 3, itemsAdded: 5, linksAdded: 1 });

    const units = (await api.get(`/projects/${pid}/devices/${dev}/units`).expect(200)).body as { id: string; level: string; name: string; parentUnitId: string | null; designIdentifier: string }[];
    const csc = units.find((u) => u.name === "수집 CSC")!;
    expect(units.find((u) => u.name === "입력 CSU")!.parentUnitId).toBe(csc.id);
    expect(units.find((u) => u.name === "표시 CSC")!.designIdentifier).toBe(id("D", "SFR", 200)); // 설계식별자가 없으면 규칙대로 붙인다

    const reqs = (await api.get(`/projects/${pid}/requirements`).expect(200)).body as { id: string; description: string; deviceId: string; category: string }[];
    expect(reqs.find((r) => r.id === id("R", "SFR", 1))).toMatchObject({ description: "표적 추적", deviceId: dev, category: "SFR" });
    expect(reqs.find((r) => r.id === id("R", "IEIR", 2))!.category).toBe("IEIR");
    const designs = (await api.get(`/projects/${pid}/design-items`).expect(200)).body as { id: string; softwareUnitId: string; description: string }[];
    expect(designs.find((d) => d.id === id("D", "SFR", 101))).toMatchObject({ description: "입력 CSU", softwareUnitId: units.find((u) => u.name === "입력 CSU")!.id });
    const matrix = (await api.get(`/projects/${pid}/traceability-matrix`).expect(200)).body as { requirement: { id: string }; designs: { id: string }[]; tests: { id: string }[] }[];
    const row = matrix.find((r) => r.requirement.id === id("R", "SFR", 1))!;
    expect(row.designs.map((d) => d.id)).toEqual([id("D", "SFR", 101)]);
    expect(row.tests.map((t) => t.id)).toEqual([id("T", "SFR", 1)]);

    // 화면에서 이름을 바꾸고 연결을 하나 더 만든 뒤 다시 가져오면 파일 내용으로 돌아간다.
    await api.patch(`/projects/${pid}/requirements/${id("R", "SFR", 1)}`, { description: "바꾼 이름" }).expect(200);
    await api.post("/traceability-links", { requirementId: id("R", "SFR", 1), designId: id("D", "SFR", 100) }).expect(201);
    const again = await send("hwp-imports", file).expect(200);
    expect(again.body.counts).toMatchObject({ unitsAdded: 0, itemsAdded: 0, itemsUpdated: 5, linksRemoved: 2, linksAdded: 1 });
    expect((await api.get(`/projects/${pid}/devices/${dev}/units`).expect(200)).body).toHaveLength(3);
    const after = (await api.get(`/projects/${pid}/requirements`).expect(200)).body as { id: string; description: string }[];
    expect(after.find((r) => r.id === id("R", "SFR", 1))!.description).toBe("표적 추적");
    const row2 = ((await api.get(`/projects/${pid}/traceability-matrix`).expect(200)).body as typeof matrix).find((r) => r.requirement.id === id("R", "SFR", 1))!;
    expect(row2.designs.map((d) => d.id)).toEqual([id("D", "SFR", 101)]);

    const logs = (await api.get(`/audit-logs?action=HWP_IMPORTED`).expect(200)).body;
    expect(JSON.stringify(logs)).toContain("HWP_IMPORTED");
  }, 120_000);

  it("추적표만 고르면 이미 있는 식별자는 그대로 두고, 장비명을 못 찾은 식별자는 기존 담당 CSCI를 지우지 않는다", async () => {
    await api.patch(`/projects/${pid}/requirements/${id("R", "SFR", 1)}`, { description: "화면에서 고친 이름" }).expect(200);
    const res = await send("hwp-imports", file, { structure: "false", items: "false" }).expect(200);
    expect(res.body.counts).toMatchObject({ itemsAdded: 0, itemsUpdated: 0, linksAdded: 1 });
    const reqs = (await api.get(`/projects/${pid}/requirements`).expect(200)).body as { id: string; description: string }[];
    expect(reqs.find((r) => r.id === id("R", "SFR", 1))!.description).toBe("화면에서 고친 이름");

    // 장비명 ZQ…는 어느 CSCI와도 맞지 않는다 → 화면에서 정한 담당 CSCI가 남아야 한다
    const odd = `R-ZQ${code.slice(1)}-SFR-001`;
    await api.post(`/projects/${pid}/requirements`, { id: odd, category: "SFR", deviceId: dev }).expect(201);
    const oddFile = await hwpxWithTables([{ heading: "요구사항", columns: ["요구사항 식별자", "요구사항명"], rows: [[odd, "장비명 모름"]] }]);
    await send("hwp-imports", oddFile, { structure: "false" }).expect(200);
    const after = ((await api.get(`/projects/${pid}/requirements`).expect(200)).body as { id: string; description: string; deviceId: string }[]).find((r) => r.id === odd)!;
    expect(after).toMatchObject({ description: "장비명 모름", deviceId: dev });
  }, 120_000);

  it("CSC/CSU의 설계식별자가 바뀌면 설계 항목과 연결도 새 식별자로 옮긴다", async () => {
    const before = (await api.get(`/projects/${pid}/devices/${dev}/units`).expect(200)).body as { name: string; designIdentifier: string }[];
    const old = before.find((u) => u.name === "입력 CSU")!.designIdentifier; // D-…-101(추적 연결이 있다)
    const moved = id("D", "SFR", 150);
    const renamed = await hwpxWithTables([{ heading: "구성", columns: ["구분", "명칭", "설계식별자"], rows: [["CSC", "수집 CSC", id("D", "SFR", 100)], ["CSU", "입력 CSU", moved]] }]);
    const res = await send("hwp-imports", renamed, { items: "false", trace: "false" }).expect(200);
    expect(res.body.counts).toMatchObject({ unitsAdded: 0, unitsUpdated: 1 });
    const units = (await api.get(`/projects/${pid}/devices/${dev}/units`).expect(200)).body as { name: string; designIdentifier: string }[];
    expect(units.find((u) => u.name === "입력 CSU")!.designIdentifier).toBe(moved);
    const designs = (await api.get(`/projects/${pid}/design-items`).expect(200)).body as { id: string }[];
    expect(designs.map((d) => d.id)).toContain(moved);
    expect(designs.map((d) => d.id)).not.toContain(old);
    const row = ((await api.get(`/projects/${pid}/traceability-matrix`).expect(200)).body as { requirement: { id: string }; designs: { id: string }[] }[]).find((r) => r.requirement.id === id("R", "SFR", 1))!;
    expect(row.designs.map((d) => d.id)).toEqual([moved]);

    // 원래 파일을 다시 가져오면 원래 식별자로 되돌아간다
    await send("hwp-imports", file, { items: "false", trace: "false" }).expect(200);
    const back = (await api.get(`/projects/${pid}/design-items`).expect(200)).body as { id: string }[];
    expect(back.map((d) => d.id)).toContain(old);
    expect(back.map((d) => d.id)).not.toContain(moved);
  }, 120_000);

  it("다른 프로젝트가 쓰는 식별자는 덮어쓰지 않고 건너뛴다", async () => {
    const nameOf = async (projectId: string) => ((await api.get(`/projects/${projectId}/requirements`).expect(200)).body as { id: string; description: string }[]).find((r) => r.id === id("R", "SFR", 1))!.description;
    const original = await nameOf(pid);
    const other = (await api.post("/projects", { name: uniq("다른프로젝트") }).expect(201)).body.id;
    const save = pid;
    pid = other;
    try {
      const res = await send("hwp-imports/preview", file, { structure: "false" }).expect(200);
      expect(res.body.summary).toMatchObject({ itemsNew: 0, itemsSkip: 5, links: 0 });
      expect(res.body.notes.join(" ")).toContain("다른 프로젝트");
      await send("hwp-imports", file, { structure: "false" }).expect(200);
      expect(await nameOf(save)).toBe(original); // 원래 프로젝트의 항목은 그대로
    } finally {
      pid = save;
    }
  }, 60_000);

  it("고른 CSCI가 이 프로젝트의 것이 아니거나 한글 파일이 아니면 422", async () => {
    await send("hwp-imports/preview", file, { deviceId: "없는-CSCI" }).expect(422);
    await send("hwp-imports/preview", Buffer.from("%PDF-1.7 not hwp")).expect(422);
    await request(testServer).post(`/api/v1/projects/${pid}/hwp-imports/preview`).set("Authorization", `Bearer ${api.token}`).expect(422);
  }, 60_000);
});
