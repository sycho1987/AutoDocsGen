import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CHROME_PATH } from "../src/services/chrome";
import { closeDiagramRenderer, renderMermaid } from "../src/services/diagramRender";
import {
  buildDeviceSoftwareBreakdown, buildHardwareFamilyTree, buildHardwareSoftwareLink, HardwareDevice,
} from "../src/services/hardwareDiagrams";
import {
  buildInterfaceDiagram, buildOrganizationDiagram, buildScheduleGantt, parseDate, parseInterfaceLinks,
} from "../src/services/tableDiagrams";
import { pool } from "../src/db";
import { Api, getDocumentDetail, loginClient, uniq } from "./helpers";

const needsChrome = describe.skipIf(!CHROME_PATH);
afterAll(async () => {
  await closeDiagramRenderer();
});

const dev = (id: string, parent: string | null = null, cscs: string[] = []): HardwareDevice => ({
  id, name: `${id}장비`, parentDeviceId: parent, cscCount: cscs.length, cscs: cscs.map((name) => ({ name, designIdentifier: null })),
});

describe("하드웨어 도식 (순수 함수)", () => {
  it("패밀리 트리: 체계 → 최상위 장비 → 하위 장비, 색 구분 없음", () => {
    const d = buildHardwareFamilyTree({ rootLabel: "체계", devices: [dev("A"), dev("B", "A"), dev("C", "B")] })!;
    expect(d.nodeCount).toBe(4);
    expect(d.source).toMatch(/^flowchart TD/);
    expect(d.source).toContain("R --> D1");
    expect(d.source).toMatch(/D1 --> D2/);
    expect(d.source).toMatch(/D2 --> D3/);
    expect(d.source).not.toMatch(/style |classDef|fill:/);
  });

  it("상위 장비가 없는 id거나 순환이면 최상위로 취급하고 모든 장비를 한 번씩만 그린다", () => {
    const d = buildHardwareFamilyTree({ rootLabel: "체계", devices: [dev("A", "없음"), dev("X", "Y"), dev("Y", "X")] })!;
    expect(d.nodeCount).toBe(4); // 뿌리 + 3
    expect((d.source.match(/\[".*?"\]/g) ?? []).length).toBe(4);
  });

  it("장비가 없으면 null", () => {
    expect(buildHardwareFamilyTree({ rootLabel: "체계", devices: [] })).toBeNull();
  });

  it("HW/SW 연계: CSC가 있는 장비만 '포함'으로 잇고, 하나도 없으면 null", () => {
    expect(buildHardwareSoftwareLink({ devices: [dev("A"), dev("B")] })).toBeNull();
    const d = buildHardwareSoftwareLink({ devices: [dev("A", null, ["c1", "c2"]), dev("B")] })!;
    expect(d.nodeCount).toBe(2);
    expect(d.source).toContain("|포함|");
    expect(d.source).toContain("CSC 2개");
    expect(d.source).not.toContain("B장비");
  });

  it("SDD 3: 상위 장비 → 이 장비 → CSC들, CSC가 없으면 null", () => {
    const devices = [dev("TOP"), dev("MID", "TOP"), dev("ME", "MID", ["제어", "통신"])];
    const d = buildDeviceSoftwareBreakdown({ devices, deviceId: "ME" })!;
    expect(d.nodeCount).toBe(5);
    expect(d.source).toContain("H0 --> H1");
    expect(d.source).toContain("H1 --> H2");
    expect(d.source).toContain("H2 --> C0");
    expect(buildDeviceSoftwareBreakdown({ devices, deviceId: "TOP" })).toBeNull();
  });
});

const table = (columns: string[], rows: string[][]) => ({ columns, rows });

describe("표 기반 도식 (순수 함수)", () => {
  const ifCols = ["식별자", "연동기능", "연동대상", "통신방법"];

  it("인터페이스 목록: 같은 대상은 한 선에 식별자를 모으고, 예시([…]) 행은 무시한다", () => {
    const links = parseInterfaceLinks(
      [table(ifCols, [["IEIR-001", "f", "지휘통제체계", "TCP"], ["IEIR-002", "f", "지휘통제체계", "UDP"], ["IEIR-003", "f", "레이다", "TCP"], ["[식별자]", "f", "[연동대상]", ""]])],
      "list"
    );
    expect(links).toHaveLength(3);
    const d = buildInterfaceDiagram("우리체계", links)!;
    expect(d.nodeCount).toBe(3);
    expect(d.source).toContain('SYS <-->|"IEIR-001, IEIR-002"|');
    expect(d.source).toContain('SYS["우리체계"]');
  });

  it("예시 행뿐이면 null (예시 도식을 그대로 둔다)", () => {
    expect(buildInterfaceDiagram("x", parseInterfaceLinks([table(ifCols, [["[식별자]", "", "[연동대상]", ""]])], "list"))).toBeNull();
  });

  it("SRS 요구목록: '이름(식별자)' 형식에서 식별자를 뽑는다", () => {
    const links = parseInterfaceLinks(
      [table(["식별자명(식별자)", "대상체계 체계명"], [["전술데이터링크(R-ABC-IEIR-001)", "링크체계"], ["[인터페이스명](R-{{X}}-001)", "[대상체계]"]])],
      "requirement"
    );
    expect(links).toEqual([{ id: "R-ABC-IEIR-001", target: "링크체계" }]);
  });

  it("참가조직: 구분 → 조직으로 묶고 중복 조직은 한 번만", () => {
    const d = buildOrganizationDiagram([table(["구분", "참가조직", "역할"], [["시험준비", "A팀", "x"], ["시험준비", "A팀", "y"], ["시험준비", "B팀", "z"], ["시험실시", "C사", "w"], ["결과확인", "[조직명]", ""]])])!;
    expect(d.source).toContain('"시험준비"');
    expect(d.source).toContain('"B팀"');
    expect(d.source.match(/"A팀"/g)).toHaveLength(1);
    expect(d.source).not.toContain("결과확인");
    expect(buildOrganizationDiagram([table(["구분", "참가조직"], [["[구분]", "[조직명]"]])])).toBeNull();
  });

  it("날짜 파싱: 점·하이픈·슬래시 형식, 존재하지 않는 날짜는 null", () => {
    expect(parseDate("2026.3.5")).toBe("2026-03-05");
    expect(parseDate("2026-03-05")).toBe("2026-03-05");
    expect(parseDate("2026/12/31")).toBe("2026-12-31");
    expect(parseDate("2026.02.30")).toBeNull();
    expect(parseDate("[YYYY.MM.DD]")).toBeNull();
    expect(parseDate("")).toBeNull();
  });

  it("일정 간트: 구분별 section, 날짜가 잘못됐거나 완료가 시작보다 빠른 행은 제외, 작업명의 구문 문자는 제거", () => {
    const d = buildScheduleGantt([
      table(["구분", "일정", "시험장소", "시작날짜", "완료날짜"], [
        ["통합시험", "준비: 환경;구축", "개발실", "2026.03.01", "2026.03.05"],
        ["통합시험", "수행", "개발실", "2026.03.06", "2026.03.10"],
        ["보안시험", "역전", "x", "2026.04.10", "2026.04.01"],
        ["보안시험", "미정", "x", "[YYYY.MM.DD]", "[YYYY.MM.DD]"],
      ]),
    ])!;
    expect(d.nodeCount).toBe(2);
    expect(d.source).toContain("section 통합시험");
    expect(d.source).toContain("준비 환경 구축 :t1, 2026-03-01, 2026-03-05");
    expect(d.source).not.toContain("보안시험");
    expect(buildScheduleGantt([table(["구분", "일정", "장소", "시작", "완료"], [["a", "b", "c", "", ""]])])).toBeNull();
  });
});

needsChrome("생성기 출력 → 실제 렌더링", () => {
  it("모든 종류가 Mermaid로 렌더링된다(따옴표·특수문자 포함)", async () => {
    const sources = [
      buildHardwareFamilyTree({ rootLabel: 'A"체계', devices: [dev("A"), dev("B", "A")] })!.source,
      buildHardwareSoftwareLink({ devices: [dev("A", null, ["c"])] })!.source,
      buildDeviceSoftwareBreakdown({ devices: [dev("A"), dev("B", "A", ["제어"])], deviceId: "B" })!.source,
      buildInterfaceDiagram('우리 "체계"', [{ id: "I-1", target: "대상<1>" }, { id: "I-2", target: "대상<1>" }])!.source,
      buildOrganizationDiagram([table(["구분", "참가조직"], [["가", "나"], ["가", "다"]])])!.source,
      buildScheduleGantt([table(["구분", "일정", "장소", "시작", "완료"], [["가", "나", "", "2026.01.01", "2026.01.09"]])])!.source,
    ];
    for (const s of sources) expect((await renderMermaid(s)).svg, s).toContain("<svg");
  });
});

// ---- API 통합 ----
type Block = { id: string; blockType: string; latestRevision: { revisionNo: number; payload: Record<string, any> } | null; regenerable?: boolean };
type Sec = { id: string; chapterNo: string; blocks: Block[] };

needsChrome("장비 계층·표 기반 자동 생성 (API)", () => {
  let api: Api;
  beforeAll(async () => {
    api = await loginClient();
  });
  const newProject = async () => (await api.post("/projects", { name: uniq("GEN") }).expect(201)).body as { id: string };
  const selectDoc = async (projectId: string, code: string) => {
    await api.put(`/projects/${projectId}/documents`, [{ documentTypeCode: code, status: "PLANNED" }]).expect(200);
    return ((await api.get(`/projects/${projectId}/documents`).expect(200)).body as { id: string; documentTypeCode: string }[]).find((d) => d.documentTypeCode === code)!;
  };
  const section = async (projectId: string, docId: string, chapterNo: string) =>
    ((await getDocumentDetail(api, projectId, docId)) as unknown as { sections: Sec[] }).sections.find((s) => s.chapterNo === chapterNo)!;
  const diagram = async (projectId: string, docId: string, chapterNo: string) =>
    (await section(projectId, docId, chapterNo)).blocks.filter((b) => b.blockType === "DIAGRAM");

  /** 표 블록을 찾아 내용을 저장한다(첫 표 블록이 없으면 만든다) */
  async function saveTable(projectId: string, docId: string, chapterNo: string, columns: string[], rows: string[][]) {
    const sec = await section(projectId, docId, chapterNo);
    let block = sec.blocks.find((b) => b.blockType === "TABLE");
    if (!block) block = (await api.post(`/sections/${sec.id}/blocks`, { blockType: "TABLE", scope: "LOCAL", orderIndex: 90 }).expect(201)).body;
    await api.post(`/blocks/${block!.id}/revisions`, { payload: { caption: "표", columns, rows } }).expect(201);
  }

  it("장비 계층: 등록·상위 지정에 따라 SCS 3.1 패밀리 트리와 3.3 연계 구조도가 만들어지고 갱신된다", async () => {
    const p = await newProject();
    await api.post(`/projects/${p.id}/devices`, { id: "TOP", name: "최상위" }).expect(201);
    await api.post(`/projects/${p.id}/devices`, { id: "SUB", name: "하위", parentDeviceId: "TOP" }).expect(201);
    await api.post(`/projects/${p.id}/devices/SUB/units`, { level: "CSC", name: "제어 CSC" }).expect(201);
    const scs = await selectDoc(p.id, "SCS");

    const fam = (await diagram(p.id, scs.id, "3.1"))[0].latestRevision!.payload;
    expect(fam.generator).toMatchObject({ kind: "hw-family" });
    expect(fam.mermaidSource).toContain("SUB");
    expect(fam.mermaidSource).toMatch(/D1 --> D2/); // TOP → SUB
    expect(fam.svg).toContain("<svg");
    const link = (await diagram(p.id, scs.id, "3.3"))[0].latestRevision!.payload;
    expect(link.generator).toMatchObject({ kind: "hw-sw-link" });
    expect(link.mermaidSource).toContain("|포함|");

    // 장비 계층과 무관한 변경(CSU 추가)에는 패밀리 트리를 다시 그리지 않는다(리비전이 그대로).
    const famRev = (await diagram(p.id, scs.id, "3.1"))[0].latestRevision!.revisionNo;
    const csc = (await api.get(`/projects/${p.id}/devices/SUB/units`).expect(200)).body.find((u: { level: string }) => u.level === "CSC");
    await api.post(`/projects/${p.id}/devices/SUB/units`, { level: "CSU", name: "제어 CSU", parentUnitId: csc.id }).expect(201);
    expect((await diagram(p.id, scs.id, "3.1"))[0].latestRevision!.revisionNo).toBe(famRev);

    // 상위를 없애면 SUB가 뿌리 바로 아래로 올라온다.
    await api.patch(`/projects/${p.id}/devices/SUB`, { parentDeviceId: null }).expect(200);
    const after = (await diagram(p.id, scs.id, "3.1"))[0].latestRevision!.payload;
    expect(after.mermaidSource).not.toMatch(/D1 --> D2/);
    expect(after.mermaidSource).toContain("R --> D2");
  });

  it("장비 API: 순환·자기 자신·다른 프로젝트 장비를 상위로 지정하면 422, 없는 장비 수정은 404", async () => {
    const p = await newProject();
    const other = await newProject();
    await api.post(`/projects/${p.id}/devices`, { id: uniq("A"), name: "a" }).expect(201);
    const devs = (await api.get(`/projects/${p.id}/devices`).expect(200)).body as { id: string; parentDeviceId: string | null }[];
    const a = devs[0].id;
    const b = uniq("B");
    await api.post(`/projects/${p.id}/devices`, { id: b, name: "b", parentDeviceId: a }).expect(201);
    expect(((await api.get(`/projects/${p.id}/devices`).expect(200)).body as { id: string; parentDeviceId: string | null }[]).find((d) => d.id === b)!.parentDeviceId).toBe(a);
    await api.patch(`/projects/${p.id}/devices/${a}`, { parentDeviceId: b }).expect(422); // 순환
    await api.patch(`/projects/${p.id}/devices/${a}`, { parentDeviceId: a }).expect(422); // 자기 자신
    const foreign = uniq("F");
    await api.post(`/projects/${other.id}/devices`, { id: foreign, name: "f" }).expect(201);
    await api.patch(`/projects/${p.id}/devices/${a}`, { parentDeviceId: foreign }).expect(422);
    await api.post(`/projects/${p.id}/devices`, { id: uniq("C"), name: "c", parentDeviceId: "없는장비" }).expect(422);
    await api.patch(`/projects/${p.id}/devices/${uniq("NONE")}`, { name: "x" }).expect(404);
    await api.patch(`/projects/${p.id}/devices/${a}`, {}).expect(422);
  });

  it("SDD 3: CSCI별 SDD는 상위 장비 → 장비 → CSC를 그리고, 프로젝트 공통 SDD의 예시는 그대로 둔다", async () => {
    const p = await newProject();
    await api.post(`/projects/${p.id}/devices`, { id: "UP", name: "상위" }).expect(201);
    await api.post(`/projects/${p.id}/devices`, { id: "ME", name: "나", parentDeviceId: "UP" }).expect(201);
    await api.post(`/projects/${p.id}/devices/ME/units`, { level: "CSC", name: "제어 CSC" }).expect(201);
    await api.post(`/projects/${p.id}/documents/instances`, { documentTypeCode: "SDD", deviceId: "ME" }).expect(201);
    const docs = (await api.get(`/projects/${p.id}/documents`).expect(200)).body as { id: string; documentTypeCode: string; deviceId: string | null }[];
    const sdd = docs.find((d) => d.documentTypeCode === "SDD" && d.deviceId === "ME")!;
    const gen = (await diagram(p.id, sdd.id, "3")).find((b) => b.latestRevision?.payload.generator);
    expect(gen!.latestRevision!.payload.mermaidSource).toContain("H0 --> H1");
    expect(gen!.latestRevision!.payload.mermaidSource).toContain("제어 CSC");

    const common = await selectDoc(p.id, "SDD");
    expect((await diagram(p.id, common.id, "3")).every((b) => !b.latestRevision?.payload.generator)).toBe(true);
  });

  it("IDD 외부 인터페이스 목록 표를 저장하면 3.1.1.1.1 구성도가 갱신되고, 예시 행만 있으면 예시 도식이 남는다", async () => {
    const p = await newProject();
    const idd = await selectDoc(p.id, "IDD");
    const sample = (await diagram(p.id, idd.id, "3.1.1.1.1"))[0].latestRevision!.payload;
    expect(sample.generator).toBeUndefined();

    const cols = ["식별자", "연동기능", "연동대상", "통신방법", "상호운용성수준", "프로토콜", "데이터요소"];
    await saveTable(p.id, idd.id, "3.1.1.1.2", cols, [["[식별자]", "", "[연동대상]", "", "", "", ""]]);
    expect((await diagram(p.id, idd.id, "3.1.1.1.1"))[0].latestRevision!.payload.generator).toBeUndefined();

    await saveTable(p.id, idd.id, "3.1.1.1.2", cols, [["IEIR-001", "위치전송", "지휘통제체계", "TCP", "", "", ""], ["IEIR-002", "명령수신", "지휘통제체계", "TCP", "", "", ""]]);
    const blocks = await diagram(p.id, idd.id, "3.1.1.1.1");
    expect(blocks).toHaveLength(1);
    const g = blocks[0].latestRevision!.payload;
    expect(g.generator).toMatchObject({ kind: "interface-diagram", sourceChapterNo: "3.1.1.1.2" });
    expect(g.mermaidSource).toContain('"IEIR-001, IEIR-002"');
    expect(g.mermaidSource).toContain("지휘통제체계");
    expect(g.svg).toContain("<svg");
    // 내부 인터페이스 구성도는 영향받지 않는다.
    expect((await diagram(p.id, idd.id, "3.1.1.2.1"))[0].latestRevision!.payload.generator).toBeUndefined();
  });

  it("STD: 참가조직 표(같은 절) → 조직도, 세부 일정 표(5.2) → 5.1 간트", async () => {
    const p = await newProject();
    const std = await selectDoc(p.id, "STD");
    await saveTable(p.id, std.id, "3.5.1", ["구분", "참가조직", "주요 역할 및 책임"], [["시험준비", "개발팀", "환경 구축"], ["시험실시", "시험팀", "시험 수행"]]);
    const org = (await diagram(p.id, std.id, "3.5.1")).find((b) => b.latestRevision!.payload.generator)!.latestRevision!.payload;
    expect(org.generator.kind).toBe("organization-chart");
    expect(org.mermaidSource).toContain("개발팀");

    await saveTable(p.id, std.id, "5.2", ["구분", "일정", "시험장소", "시작날짜", "완료날짜"], [["소프트웨어 통합시험", "통합시험 수행", "개발실", "2026.05.04", "2026.05.15"]]);
    const gantt = (await diagram(p.id, std.id, "5.1"))[0].latestRevision!.payload;
    expect(gantt.generator.kind).toBe("schedule-gantt");
    expect(gantt.mermaidSource).toContain("2026-05-04, 2026-05-15");
    expect(gantt.svg).toContain("<svg");
  });

  it("SRS 2.3.1: 요구목록 표를 고치면 같은 절의 관계도가 갱신되고, 도식을 직접 고치면 더는 덮어쓰지 않으며 '다시 생성'으로 되돌린다", async () => {
    const p = await newProject();
    const srs = await selectDoc(p.id, "SRS");
    const cols = ["식별자명(식별자)", "대상체계 체계명", "연동관련항목", "사용자", "버전", "참조문서"];
    await saveTable(p.id, srs.id, "2.3.1", cols, [["링크(R-A-IEIR-001)", "링크체계", "", "", "1.0", ""]]);
    const block = (await diagram(p.id, srs.id, "2.3.1")).find((b) => b.latestRevision!.payload.generator)!;
    expect(block.latestRevision!.payload.mermaidSource).toContain("링크체계");

    const custom = 'flowchart LR\n  A["직접"] --> B["그림"]';
    await api.post(`/blocks/${block.id}/revisions`, { payload: { diagramType: "flowchart", mermaidSource: custom, caption: "직접" } }).expect(201);
    await saveTable(p.id, srs.id, "2.3.1", cols, [["링크(R-A-IEIR-001)", "링크체계", "", "", "1.0", ""], ["레이다(R-A-IEIR-002)", "레이다체계", "", "", "1.0", ""]]);
    expect((await diagram(p.id, srs.id, "2.3.1")).find((b) => b.id === block.id)!.latestRevision!.payload.mermaidSource).toBe(custom);

    await api.post(`/blocks/${block.id}/regenerate`).expect(204);
    const back = (await diagram(p.id, srs.id, "2.3.1")).find((b) => b.id === block.id)!;
    expect(back.latestRevision!.payload.mermaidSource).toContain("레이다체계");
    expect(back.regenerable).toBe(true);
  });

  it("SDD 3.1 표: 자동 생성 표는 구성 변경으로 갱신되고, 표를 직접 고쳐 저장(표시 없음)하면 보호된다", async () => {
    const p = await newProject();
    await api.post(`/projects/${p.id}/devices`, { id: "HDEV-T", name: "표 장비" }).expect(201);
    await api.post(`/projects/${p.id}/devices/HDEV-T/units`, { level: "CSC", name: "첫 CSC" }).expect(201);
    await api.post(`/projects/${p.id}/documents/instances`, { documentTypeCode: "SDD", deviceId: "HDEV-T" }).expect(201);
    const sdd = ((await api.get(`/projects/${p.id}/documents`).expect(200)).body as { id: string; documentTypeCode: string; deviceId: string | null }[]).find((d) => d.deviceId === "HDEV-T" && d.documentTypeCode === "SDD")!;
    const tableBlock = async () => (await section(p.id, sdd.id, "3.1")).blocks.find((b) => b.blockType === "TABLE" && b.latestRevision?.payload.generator)!;
    const first = await tableBlock();
    expect(first.latestRevision!.payload.rows.flat().join("|")).toContain("첫 CSC");

    await api.post(`/projects/${p.id}/devices/HDEV-T/units`, { level: "CSC", name: "둘째 CSC" }).expect(201);
    expect((await tableBlock()).latestRevision!.payload.rows.flat().join("|")).toContain("둘째 CSC");

    await api.post(`/blocks/${first.id}/revisions`, { payload: { caption: "직접", columns: ["a"], rows: [["내 표"]] } }).expect(201);
    await api.post(`/projects/${p.id}/devices/HDEV-T/units`, { level: "CSC", name: "셋째 CSC" }).expect(201);
    const kept = (await section(p.id, sdd.id, "3.1")).blocks.find((b) => b.id === first.id)!;
    expect(kept.latestRevision!.payload.rows).toEqual([["내 표"]]);
    expect(kept.regenerable).toBe(true);
  });

  it("CSCI 삭제: 딸린 데이터가 있으면 409로 영향을 알리고 확인 후 삭제하며, 하위 장비는 최상위가 되고 구조도가 갱신된다", async () => {
    const p = await newProject();
    const other = await newProject();
    await api.post(`/projects/${p.id}/devices`, { id: "DEL-TOP", name: "지울 장비" }).expect(201);
    await api.post(`/projects/${p.id}/devices`, { id: "DEL-SUB", name: "남을 장비", parentDeviceId: "DEL-TOP" }).expect(201);
    await api.post(`/projects/${p.id}/devices/DEL-TOP/units`, { level: "CSC", name: "지워질 CSC" }).expect(201);
    await api.post(`/projects/${p.id}/documents/instances`, { documentTypeCode: "SDD", deviceId: "DEL-TOP" }).expect(201);
    const scs = await selectDoc(p.id, "SCS");

    const warn = await api.delete(`/projects/${p.id}/devices/DEL-TOP`).expect(409);
    expect(warn.body.detail).toContain("CSC/CSU 1개");
    expect(warn.body.detail).toContain("전용 문서 1개");
    expect(warn.body.detail).toContain("하위 장비 1개");
    await api.delete(`/projects/${other.id}/devices/DEL-TOP`).expect(404); // 다른 프로젝트에서는 지울 수 없다
    expect(((await api.get(`/projects/${p.id}/devices`).expect(200)).body as { id: string }[]).map((d) => d.id)).toContain("DEL-TOP");

    await api.delete(`/projects/${p.id}/devices/DEL-TOP?confirm=true`).expect(204);
    const devices = (await api.get(`/projects/${p.id}/devices`).expect(200)).body as { id: string; parentDeviceId: string | null }[];
    expect(devices.map((d) => d.id)).toEqual(["DEL-SUB"]);
    expect(devices[0].parentDeviceId).toBeNull();
    const docs = (await api.get(`/projects/${p.id}/documents`).expect(200)).body as { deviceId: string | null }[];
    expect(docs.some((d) => d.deviceId === "DEL-TOP")).toBe(false);
    const fam = (await diagram(p.id, scs.id, "3.1"))[0].latestRevision!.payload;
    expect(fam.mermaidSource).toContain("DEL-SUB");
    expect(fam.mermaidSource).not.toContain("DEL-TOP");

    // 딸린 것이 없으면 확인 없이 바로 지워진다.
    await api.delete(`/projects/${p.id}/devices/DEL-SUB`).expect(204);
    await api.delete(`/projects/${p.id}/devices/DEL-SUB`).expect(404);
  });

  it("CSCI 식별자·이름 수정: 딸린 CSC/CSU·전용 문서·하위 장비·추적 연결이 새 식별자로 따라가고, 중복은 409", async () => {
    const p = await newProject();
    const oldId = uniq("OLD");
    const newId = uniq("NEW");
    await api.post(`/projects/${p.id}/devices`, { id: oldId, name: "이전 이름" }).expect(201);
    await api.post(`/projects/${p.id}/devices`, { id: uniq("KID"), name: "하위", parentDeviceId: oldId }).expect(201);
    const csc = (await api.post(`/projects/${p.id}/devices/${oldId}/units`, { level: "CSC", name: "제어 CSC" }).expect(201)).body;
    await api.post(`/projects/${p.id}/documents/instances`, { documentTypeCode: "SDD", deviceId: oldId }).expect(201);
    await api.post(`/projects/${p.id}/requirements`, { id: uniq("R"), category: "SFR" }).expect(201);
    const reqId = ((await api.get(`/projects/${p.id}/requirements`).expect(200)).body as { id: string }[])[0].id;
    await api.post("/traceability-links", { requirementId: reqId, deviceId: oldId }).expect(201);

    const taken = uniq("TAKEN");
    await api.post(`/projects/${p.id}/devices`, { id: taken, name: "다른" }).expect(201);
    await api.patch(`/projects/${p.id}/devices/${oldId}`, { id: taken }).expect(409);

    const res = await api.patch(`/projects/${p.id}/devices/${oldId}`, { id: newId, name: "새 이름" }).expect(200);
    expect(res.body).toMatchObject({ id: newId, name: "새 이름" });
    const devices = (await api.get(`/projects/${p.id}/devices`).expect(200)).body as { id: string; parentDeviceId: string | null }[];
    expect(devices.map((d) => d.id)).not.toContain(oldId);
    expect(devices.find((d) => d.parentDeviceId === newId)).toBeTruthy(); // 하위 장비의 상위가 따라감
    const units = (await api.get(`/projects/${p.id}/devices/${newId}/units`).expect(200)).body as { id: string }[];
    expect(units.map((u) => u.id)).toContain(csc.id);
    const docs = (await api.get(`/projects/${p.id}/documents`).expect(200)).body as { deviceId: string | null; documentTypeCode: string }[];
    expect(docs.some((d) => d.deviceId === newId && d.documentTypeCode === "SDD")).toBe(true);
    const link = (await pool.query(`SELECT device_id FROM traceability_links WHERE requirement_id = $1`, [reqId])).rows[0];
    expect(link.device_id).toBe(newId); // 추적 연결도 새 식별자를 가리킨다
    await api.patch(`/projects/${p.id}/devices/${oldId}`, { name: "x" }).expect(404);
    await api.patch(`/projects/${p.id}/devices/${newId}`, { id: "  " }).expect(422);
  });

  it("CSC/CSU 수정·삭제: 이름·설계식별자 수정(비우면 해제), CSC 삭제는 하위 CSU가 있으면 확인을 요구하고 함께 지운다", async () => {
    const p = await newProject();
    const dev = uniq("U");
    await api.post(`/projects/${p.id}/devices`, { id: dev, name: "장비" }).expect(201);
    const csc = (await api.post(`/projects/${p.id}/devices/${dev}/units`, { level: "CSC", name: "첫 CSC", designIdentifier: "CSC-1" }).expect(201)).body;
    const csu = (await api.post(`/projects/${p.id}/devices/${dev}/units`, { level: "CSU", name: "첫 CSU", parentUnitId: csc.id }).expect(201)).body;

    const r = await api.patch(`/units/${csc.id}`, { name: "바뀐 CSC", designIdentifier: "CSC-9" }).expect(200);
    expect(r.body).toMatchObject({ name: "바뀐 CSC", designIdentifier: "CSC-9" });
    expect((await api.patch(`/units/${csc.id}`, { designIdentifier: "  " }).expect(200)).body.designIdentifier).toBeNull();
    await api.patch(`/units/${csu.id}`, { name: "바뀐 CSU" }).expect(200);

    const warn = await api.delete(`/units/${csc.id}`).expect(409);
    expect(warn.body.detail).toContain("CSU 1개");
    await api.delete(`/units/${csu.id}`).expect(204); // 하위가 없는 CSU는 바로 삭제
    await api.delete(`/units/${csc.id}`).expect(204); // 이제 하위가 없어 바로 삭제
    const csc2 = (await api.post(`/projects/${p.id}/devices/${dev}/units`, { level: "CSC", name: "둘째" }).expect(201)).body;
    await api.post(`/projects/${p.id}/devices/${dev}/units`, { level: "CSU", name: "딸림", parentUnitId: csc2.id }).expect(201);
    await api.delete(`/units/${csc2.id}?confirm=true`).expect(204);
    expect(((await api.get(`/projects/${p.id}/devices/${dev}/units`).expect(200)).body as unknown[]).length).toBe(0);
  });
});
