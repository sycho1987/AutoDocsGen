import JSZip from "jszip";
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { testServer } from "./server";
import { Api, getDocumentDetail, loginClient, uniq } from "./helpers";
import { applyRules, canonicalChapterOf, chapterIn, docsFor, docTypesOf, MANUAL_2022, MANUAL_2024 } from "../src/services/manualVersions";
import { desiredUnitSections } from "../src/services/unitSections";
import map2022 from "../src/seed-data/manual-2022-map.json";
import sections2022 from "../src/seed-data/format-sections-2022.json";

// 적용 규정(매뉴얼 판): 프로젝트를 만들 때 2024-6호 또는 2022-6호를 고른다(services/manualVersions.ts).
// 2022-6호는 시험 문서가 STP·STD·STR 3종이고, 모든 문서에 1.2 체계개요·2장 관련문서가 있어 장 번호가 다르다.
// 자동 생성(요구사항·시험·구성)은 2024 서식 번호로 적은 규칙을 2022 서식의 번호로 바꿔 넣는다.

describe("적용 규정: 장절번호 변환", () => {
  it("2024 번호를 2022 번호로 바꾸고 되돌린다", () => {
    expect(chapterIn(MANUAL_2024, "SRS", "SRS", "2.2.1")).toBe("2.2.1");
    expect(chapterIn(MANUAL_2024, "STP", "STD", "4.2")).toBeNull();
    expect(chapterIn(MANUAL_2022, "SRS", "SRS", "2.2.1")).toBe("3.2.1");
    expect(chapterIn(MANUAL_2022, "SRS", "SRS", "2.5")).toBe("3.4.2"); // 사용자 인터페이스는 2022 내부 인터페이스 아래
    expect(chapterIn(MANUAL_2022, "SRS", "SRS", "3")).toBe("5");
    expect(chapterIn(MANUAL_2022, "SRS", "SRS", "1.2.3.1")).toBe("1.3.4.1");
    expect(chapterIn(MANUAL_2022, "SDD", "SDD", "2.7.1")).toBe("3.7.1");
    expect(chapterIn(MANUAL_2022, "SDD", "SDD", "4.1.2.1")).toBe("5.2.1");
    expect(chapterIn(MANUAL_2022, "SDD", "SDD", "4.2")).toBeNull(); // 2022 SDD의 인터페이스 절은 CSC 절 다음 번호로 서버가 만든다(고정 번호가 없다)
    // 2024 통합시험서는 2022에서 세 문서로 나뉜다
    expect(docsFor(MANUAL_2022, "STD").sort()).toEqual(["STD", "STP", "STR"]);
    expect(chapterIn(MANUAL_2022, "STP", "STD", "4.2")).toBe("6.2");
    expect(chapterIn(MANUAL_2022, "STD", "STD", "4.2")).toBe("5.1");
    expect(chapterIn(MANUAL_2022, "STR", "STD", "4.2")).toBeNull();
    expect(chapterIn(MANUAL_2022, "STP", "STD", "9")).toBe("8");
    expect(chapterIn(MANUAL_2022, "STD", "STD", "9")).toBe("6");
    expect(chapterIn(MANUAL_2022, "STR", "STD", "8.1")).toBe("5.1");
    expect(chapterIn(MANUAL_2022, "STP", "SRS", "2")).toBeNull();
    // 되돌리기
    expect(canonicalChapterOf(MANUAL_2022, "SRS", "3.2.1")).toBe("2.2.1");
    expect(canonicalChapterOf(MANUAL_2022, "STD", "5.1")).toBe("4.2");
    expect(canonicalChapterOf(MANUAL_2022, "SRS", "1.2.1")).toBeNull(); // 2022 전용(체계개발경위)
    expect(canonicalChapterOf(MANUAL_2024, "SRS", "2.2")).toBe("2.2");
  });

  it("2022 서식 데이터의 모든 절은 원본 2024 절을 규칙대로 옮긴 것이다(변환 규칙과 데이터가 어긋나지 않는다)", () => {
    const rules = (map2022 as unknown as { docs: Record<string, { source: string; default: "same" | "drop"; rules: [string, string | null][] }> }).docs;
    for (const doc of sections2022 as { code: string; sections: { chapterNo: string; source?: { doc: string; chapterNo: string } | null }[] }[]) {
      for (const s of doc.sections) {
        if (!s.source || s.source.doc !== rules[doc.code].source) continue; // 공통 1·2장(SDP에서 복사)과 2022 전용 절
        expect(applyRules(rules[doc.code], s.source.chapterNo), `${doc.code} ${s.chapterNo}`).toBe(s.chapterNo);
      }
    }
  });

  it("2022 서식에 하위 절 없는 구분용 절(내용을 넣을 수 없는 빈 절)이 없다", async () => {
    const { pool } = await import("../src/db");
    const leaf = (
      await pool.query(
        `SELECT t.document_type_code AS doc, t.chapter_no AS ch FROM section_templates t
         WHERE t.manual_version = $1 AND t.content_lock = 'NO_CONTENT' AND NOT EXISTS (SELECT 1 FROM section_templates c WHERE c.parent_section_id = t.id)`,
        [MANUAL_2022]
      )
    ).rows;
    expect(leaf).toEqual([]);
  });

  it("2022 SDD의 CSC/CSU 절은 4.2.2.x(실행개념)와 5.x(상세설계)에 CSU 설명·단위설계 제한사항·함수설명으로 만든다", () => {
    const csc = { id: "c1", level: "CSC" as const, parentUnitId: null, name: "제어 CSC" };
    const csu = { id: "u1", level: "CSU" as const, parentUnitId: "c1", name: "통신 CSU" };
    const all2022 = desiredUnitSections([{ csc, csus: [csu] }], MANUAL_2022).map((d) => `${d.chapterNo} ${d.title}`);
    const d2022 = all2022.filter((x) => !x.startsWith("5.2"));
    // 마지막 CSC 다음 번호는 인터페이스 절(원안 5.XX)이고, CSC가 없으면 5.1이다
    expect(all2022.filter((x) => x.startsWith("5.2"))).toEqual([
      "5.2 인터페이스 대상과 상호연동 내역",
      "5.2.1 외부 인터페이스 설계", "5.2.1.1 데이터요소 목록", "5.2.1.2 통신방법 특성", "5.2.1.3 프로토콜 특성", "5.2.1.4 물리적 호환성 등 기타 특성",
      "5.2.2 내부 인터페이스 설계", "5.2.2.1 데이터요소 목록", "5.2.2.2 통신방법 특성", "5.2.2.3 프로토콜 특성", "5.2.2.4 물리적 호환성 등 기타 특성",
      "5.2.3 사용자 인터페이스 설계",
    ]);
    const empty = desiredUnitSections([], MANUAL_2022);
    expect(empty).toHaveLength(12);
    expect(empty[0].chapterNo).toBe("5.1");
    expect(d2022).toEqual(["4.2.1 실행 개념", "4.2.2 구성요소별 실행개념", "4.2.2.1 제어 CSC", "5.1 제어 CSC", "4.2.2.1.1 통신 CSU", "5.1.1 통신 CSU", "5.1.1.1 CSU 설명", "5.1.1.2 단위설계 제한사항", "5.1.1.3 함수설명"]);
    const d2024 = desiredUnitSections([{ csc, csus: [csu] }], MANUAL_2024).map((d) => d.chapterNo);
    expect(d2024).toContain("3.2.2.1.1.1");
    expect(d2024).toContain("4.1.1.1.2");
  });
});

describe("적용 규정: 문서 종류", () => {
  let api: Api;
  beforeAll(async () => {
    api = await loginClient();
  });

  it("규정마다 문서 종류·이름·필수 규격화 대상이 다르다", async () => {
    type T = { code: string; nameKr: string; standardizationRequired: boolean; defaultTarget: boolean };
    const d2024 = (await api.get("/document-types").expect(200)).body as T[];
    expect(d2024.map((t) => t.code)).not.toContain("STP");
    expect(d2024.find((t) => t.code === "STD")!.nameKr).toBe("소프트웨어통합시험서");
    expect(d2024.find((t) => t.code === "SDP")!.standardizationRequired).toBe(false);

    const d2022 = (await api.get(`/document-types?manual=${MANUAL_2022}`).expect(200)).body as T[];
    expect(d2022.filter((t) => ["STP", "STD", "STR"].includes(t.code)).map((t) => t.nameKr)).toEqual(["소프트웨어통합시험계획서", "소프트웨어통합시험절차서", "소프트웨어통합시험결과서"]);
    expect(d2022.filter((t) => t.standardizationRequired).map((t) => t.code).sort()).toEqual(["DBDD", "IDD", "SCS", "SDD", "SDP", "SIG", "SPS", "SRS", "STD", "STP", "STR", "SVD"]);
    expect(d2022).toHaveLength(24);
    const flex = (await api.get(`/document-types?manual=${MANUAL_2022}&level=FLEXIBLE`).expect(200)).body as T[];
    expect(flex.filter((t) => t.standardizationRequired).map((t) => t.code).sort()).toEqual(["SDD", "SRS", "STD", "STP", "STR"]);
    await api.get("/document-types?manual=2019-01-01").expect(422);

    const catalog = (await api.get("/document-types/program-types").expect(200)).body;
    expect(catalog.defaultManualVersion).toBe(MANUAL_2024);
    expect(catalog.manualVersions.map((m: { code: string }) => m.code)).toEqual([MANUAL_2024, MANUAL_2022]);
    expect(docTypesOf(MANUAL_2022).map((t) => t.code).slice(0, 12)).toEqual(["SSRS", "SDP", "SSDD", "SRS", "ICD", "SDD", "IDD", "DBDD", "STP", "STD", "STR", "SUM"]);
  });

  it("만들 때 정하고 바꿀 수 없으며, 복제해도 같다. 규정에 없는 문서는 고를 수 없다", async () => {
    await api.post("/projects", { name: uniq("규정"), manualVersion: "2019-01-01" }).expect(422);
    const p = (await api.post("/projects", { name: uniq("규정"), manualVersion: MANUAL_2022 }).expect(201)).body;
    expect(p.manualVersion).toBe(MANUAL_2022);
    expect((await api.post("/projects", { name: uniq("규정") }).expect(201)).body.manualVersion).toBe(MANUAL_2024);
    await api.patch(`/projects/${p.id}`, { manualVersion: MANUAL_2024 }).expect(422);
    expect((await api.post(`/projects/${p.id}/clone`, { name: uniq("복제") }).expect(201)).body.manualVersion).toBe(MANUAL_2022);

    // 2022 엄격: SDP는 필수 규격화 대상(규정상 표시)이라 빼려면 사유가 필요하다
    const res = await api.put(`/projects/${p.id}/documents`, [{ documentTypeCode: "SDP", status: "TAILORED_OUT" }]);
    expect(res.status).toBe(422);
    expect(res.body.detail).toMatch(/필수 규격화 대상/);
    // 2024 프로젝트에 STP는 없다
    const p24 = (await api.post("/projects", { name: uniq("규정") }).expect(201)).body;
    await api.put(`/projects/${p24.id}/documents`, [{ documentTypeCode: "STP", status: "PLANNED" }]).expect(422);
  });
});

describe("적용 규정: 2022-6호 문서", () => {
  let api: Api;
  let pid: string;
  const dev = uniq("M22-HW");
  type Block = { id: string; blockType: string; payload: { caption?: string; columns?: string[]; rows?: string[][]; markdown?: string; generator?: { kind: string } } };
  type Section = { id: string; chapterNo: string; title: string; autoGenerated?: boolean; blocks: Block[] };
  const docId = new Map<string, string>();
  const sections = async (code: string): Promise<Section[]> =>
    ((await getDocumentDetail(api, pid, docId.get(code)!)).sections as unknown as (Omit<Section, "blocks"> & { blocks: { id: string; blockType: string; latestRevision: { payload: Block["payload"] } | null }[] })[]).map((s) => ({
      ...s,
      blocks: s.blocks.map((b) => ({ id: b.id, blockType: b.blockType, payload: b.latestRevision?.payload ?? {} })),
    }));
  const auto = (list: Section[], chapterNo: string, kind: string) => list.find((s) => s.chapterNo === chapterNo)?.blocks.find((b) => b.payload.generator?.kind === kind);

  beforeAll(async () => {
    api = await loginClient();
    pid = (await api.post("/projects", { name: uniq("2022체계"), modelNo: "M-22", manualVersion: MANUAL_2022 }).expect(201)).body.id;
    const codes = ["SDP", "SRS", "SDD", "STP", "STD", "STR"];
    await api.put(`/projects/${pid}/documents`, codes.map((c) => ({ documentTypeCode: c, status: "PLANNED" }))).expect(200);
    for (const d of (await api.get(`/projects/${pid}/documents`).expect(200)).body as { id: string; documentTypeCode: string; deviceId: string | null }[]) {
      if (!d.deviceId) docId.set(d.documentTypeCode, d.id);
    }
    await api.post(`/projects/${pid}/devices`, { id: dev, name: "2022 CSCI", idCode: uniq("T").replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(0, 10) }).expect(201);
  });

  it("문서 목록은 2022 서식 번호 순(STP·STD·STR)이고, 절은 2022 서식으로 만든다", async () => {
    const order = ((await api.get(`/projects/${pid}/documents`).expect(200)).body as { documentTypeCode: string }[]).map((d) => d.documentTypeCode);
    expect(order).toEqual(["SDP", "SRS", "SDD", "STP", "STD", "STR"]);
    const srs = await sections("SRS");
    const title = (n: string) => srs.find((s) => s.chapterNo === n)?.title;
    expect([title("1.2"), title("1.3.2"), title("2"), title("3"), title("4"), title("5")]).toEqual(["체계개요", "문서내용의 요약", "관련문서", "요구사항", "개발시험평가방법", "요구사항 추적성"]);
    const str = await sections("STR");
    expect(str.find((s) => s.chapterNo === "7")?.title).toBe("요구사항기반 시험 완료여부");
    // 안내문이 있어도 하위 절만 묶는 구분용 절(STP 4 시험 개요)은 "필수 절 비어 있음"으로 알리지 않는다(내용을 넣을 수 없다)
    const checks = (await api.get(`/projects/${pid}/documents/${docId.get("STP")}/checks`).expect(200)).body as { findings: { code: string; chapterNo?: string }[] };
    const empty = checks.findings.filter((f) => f.code === "REQUIRED_SECTION_EMPTY").map((f) => f.chapterNo);
    expect(empty).not.toContain("4");
  });

  it("요구사항·시험·구성이 2022 서식의 절에 들어간다", async () => {
    const r = (await api.post(`/projects/${pid}/requirements`, { category: "SFR", deviceId: dev, title: "에러정정 기능", description: "에러를 정정한다.", verificationMethods: ["TEST"] }).expect(201)).body;
    const t = (await api.post(`/projects/${pid}/test-cases`, { category: "SFR", deviceId: dev, description: "에러정정 시험" }).expect(201)).body;
    await api.post(`/traceability-links`, { requirementId: r.id, testId: t.id }).expect(201);
    await api.patch(`/projects/${pid}/test-cases/${encodeURIComponent(t.id)}`, { spec: { steps: [{ procedure: "실행한다.", expected: "정정됨", result: "PASS" }] } }).expect(200);

    // SRS: 3장 목록, 3.2.n 기능 요구사항 절, 4장 자격부여방법, 5장 추적성
    const srs = await sections("SRS");
    expect(auto(srs, "3", "req-list")!.payload.rows).toEqual([[r.id, "에러정정 기능"]]);
    expect(srs.find((s) => s.chapterNo === "3.2.1")!.title).toBe(`에러정정 기능(${r.id})`);
    expect(auto(srs, "3.2.1", "req-item-spec")).toBeDefined();
    expect(auto(srs, "4", "req-verify")!.payload.rows).toEqual([[r.id, "시험", "에러정정 기능"]]);
    expect(auto(srs, "5", "req-trace")!.payload.rows![0]).toEqual([r.id, "-", "추후결정", t.id]);
    expect(srs.some((s) => s.chapterNo === "2.2.1")).toBe(false);

    // STP: 6.2 시험 계획(목록)·8장 추적성, 시험별 절은 없다
    const stp = await sections("STP");
    expect(auto(stp, "6.2", "test-list")!.payload.rows![0][3]).toBe(t.id);
    expect(auto(stp, "8", "req-trace")!.payload.rows![0]).toEqual([t.id, r.id, "추후결정"]);
    expect(stp.some((s) => s.autoGenerated)).toBe(false);

    // STD(절차서): 5.1 시험 항목 목록, 5.2 시험 절(요구사항~가정 및 제약사항, 결과는 없다), 6장 추적성
    const std = await sections("STD");
    expect(auto(std, "5.1", "test-list")!.payload.rows![0][3]).toBe(t.id);
    expect(std.find((s) => s.chapterNo === "5.2")!.title).toBe(`${t.id}(에러정정 시험)`);
    expect(std.filter((s) => s.chapterNo.startsWith("5.2.") && s.chapterNo.split(".").length === 3).map((s) => s.title)).toEqual(["요구사항", "선행 조건", "시험 입력자료", "시험 예상 결과", "결과 평가를 위한 기준", "시험 절차", "가정 및 제약사항"]);
    expect(auto(std, "5.2.6.1", "test-steps")!.payload.rows).toEqual([["1", "실행한다.", "정정됨"]]);
    expect(auto(std, "6", "req-trace")).toBeDefined();

    // STR: 6.1 시험결과·직면한 문제점, 7장 요구사항기반 시험 완료여부
    const str = await sections("STR");
    expect(str.find((s) => s.chapterNo === "6.1")!.title).toBe(`${t.id}(에러정정 시험)`);
    expect(str.filter((s) => s.chapterNo.startsWith("6.1.")).map((s) => s.title)).toEqual(["시험결과", "직면한 문제점", "시험사례/절차에서의 편차"]);
    expect(auto(str, "6.1.3", "test-deviation")!.payload.markdown).toBe("해당 사항 없음"); // 모든 단계가 양호
    expect(auto(str, "6.1.1", "test-result-steps")!.payload.rows![0]).toEqual(["1", "실행한다.", "양호", ""]);
    expect(auto(str, "7", "req-test-done")!.payload.rows).toEqual([[r.id, t.id, "양호"]]);

    // SDD: 4.2.2.x 실행개념, 5.x 상세설계. 인터페이스 절은 CSC가 늘면 뒤로 밀리고 사람이 쓴 내용은 그대로 따라간다
    const before = await sections("SDD");
    expect(before.find((s) => s.chapterNo === "4.1.4")?.title).toBe("하드웨어 자원");
    expect(before.find((s) => s.chapterNo === "5.1")?.title).toBe("인터페이스 대상과 상호연동 내역");
    const user = before.find((s) => s.chapterNo === "5.1.3")!;
    await api.post(`/blocks/${user.blocks[0].id}/revisions`, { payload: { markdown: "운용자는 콘솔로 조작한다." } }).expect(201);
    const csc = (await api.post(`/projects/${pid}/devices/${dev}/units`, { level: "CSC", name: "제어 CSC" }).expect(201)).body.id as string;
    await api.post(`/projects/${pid}/devices/${dev}/units`, { level: "CSU", name: "통신 CSU", parentUnitId: csc }).expect(201);
    const sdd = await sections("SDD");
    expect(sdd.find((s) => s.chapterNo === "4.2.2.1")?.title).toBe("제어 CSC");
    expect(sdd.find((s) => s.chapterNo === "5.1.1.1")?.title).toBe("CSU 설명");
    expect(sdd.filter((s) => s.title === "인터페이스 대상과 상호연동 내역").map((s) => s.chapterNo)).toEqual(["5.2"]);
    expect(sdd.find((s) => s.chapterNo === "5.2.3")).toMatchObject({ id: user.id, blocks: [{ payload: { markdown: "운용자는 콘솔로 조작한다." } }] });
  });

  it("한글(HWPX)로 내보내면 2022 서식 조각(STP)을 쓴다", async () => {
    const res = await request(testServer)
      .get(`/api/v1/documents/${docId.get("STP")}/hwpx`)
      .set("Authorization", `Bearer ${api.token}`)
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on("data", (c: Buffer) => chunks.push(c));
        r.on("end", () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const zip = await JSZip.loadAsync(res.body as Buffer);
    const xml = (await Promise.all(Object.keys(zip.files).filter((f) => /^Contents\/section\d+\.xml$/.test(f)).map((f) => zip.file(f)!.async("string")))).join("");
    expect(xml).toContain("소프트웨어통합시험계획서");
    expect(xml).toContain("6.1.3.1");
  }, 60_000);
});

describe("적용 규정: 2022-6호 표준 목차 문서와 준비도", () => {
  const title = (code: string, no: string) => (sections2022 as { code: string; sections: { chapterNo: string; title: string }[] }[]).find((d) => d.code === code)!.sections.find((s) => s.chapterNo === no)?.title;

  it("STrP·SIR은 1.2 체계개요·2장 관련문서가 있고 본문이 3장부터다. SCS 4.2에는 설치 절차만 있다", () => {
    for (const code of ["STrP", "SIR"]) expect([title(code, "1.2"), title(code, "1.3"), title(code, "2")], code).toEqual(["체계개요", "문서개요", "관련문서"]);
    expect([title("STrP", "3"), title("STrP", "3.1"), title("STrP", "7"), title("STrP", "8")]).toEqual(["소프트웨어 지원자원", "설비", "전이계획", "참고사항/부록(필요시)"]);
    expect([title("SIR", "3"), title("SIR", "4"), title("SIR", "5")]).toEqual(["설치 개요", "설치 결과", "참고사항/부록(필요시)"]);
    expect([title("SCS", "4.2"), title("SCS", "4.2.1"), title("SCS", "4.2.2"), title("SCS", "부록A")]).toEqual(["구매 소프트웨어 목록", "구매 소프트웨어별 설치 절차", undefined, undefined]);
  });

  it("SSR: 검증 방법이 없는 SW 요구사항은 2022-6호에서 미비(오류)다", async () => {
    const api = await loginClient();
    const pid = (await api.post("/projects", { name: uniq("2022준비도"), manualVersion: MANUAL_2022 }).expect(201)).body.id as string;
    const dev = uniq("M22-RDY");
    await api.post(`/projects/${pid}/devices`, { id: dev, name: "준비도 CSCI", idCode: uniq("V").replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(0, 10) }).expect(201);
    await api.post(`/projects/${pid}/requirements`, { category: "SFR", deviceId: dev, title: "기능" }).expect(201);
    const ms = (await api.get(`/projects/${pid}/milestone-readiness`).expect(200)).body.milestones as { code: string; findings: { code: string; severity: string }[] }[];
    expect(ms.find((m) => m.code === "SSR")!.findings.find((f) => f.code === "VERIFICATION_MISSING")!.severity).toBe("error");
  });
});
