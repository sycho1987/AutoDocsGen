import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CHROME_PATH } from "../src/services/chrome";
import { closeDiagramRenderer, renderMermaid } from "../src/services/diagramRender";
import { buildStructureDiagram, MAX_BREADTH_TD, MAX_FULL_NODES, StructureDevice } from "../src/services/structureDiagrams";
import { Api, createProjectWithDoc, getDocumentDetail, loginClient, uniq } from "./helpers";

const needsChrome = describe.skipIf(!CHROME_PATH);

afterAll(async () => {
  await closeDiagramRenderer();
});

const unit = (id: string, level: "CSC" | "CSU", name: string, parent: string | null = null, designIdentifier: string | null = null) => ({
  id, level, name, parentUnitId: parent, designIdentifier,
});
const device = (n = 1): StructureDevice => ({
  id: "HDEV-001",
  name: "테스트 장비",
  units: [
    unit("c1", "CSC", "제어 CSC", null, "CSC-001"),
    unit("u1", "CSU", "입력처리 CSU", "c1", "D-AAA-001"),
    unit("u2", "CSU", "출력처리 CSU", "c1"),
    ...(n > 1 ? [unit("c2", "CSC", "통신 CSC")] : []),
  ],
});

describe("구조도 생성기 (순수 함수)", () => {
  it("CSCI 한 개: CSCI가 뿌리이고 CSC → CSU로 이어지며 노드 수를 센다", () => {
    const d = buildStructureDiagram({ rootLabel: "체계", devices: [device()], singleDevice: true })!;
    expect(d.detail).toBe("full");
    expect(d.nodeCount).toBe(4); // CSCI + CSC + CSU 2
    expect(d.source).toMatch(/^flowchart TD/);
    expect(d.source).toContain('D0["테스트 장비<br/>HDEV-001"]');
    expect(d.source).toContain("D0 --> D0C0");
    expect(d.source).toContain("D0C0 --> D0C0U0");
    expect(d.source).toContain('"입력처리 CSU<br/>D-AAA-001"'); // 설계식별자는 두 번째 줄
    expect(d.source).not.toContain("R["); // 체계 뿌리 노드가 없다
  });

  it("프로젝트 전체: 체계 → 모든 CSCI → CSC → CSU (색 구분 없이 구조만)", () => {
    const d2: StructureDevice = { ...device(2), id: "HDEV-002", name: "두번째" };
    const d = buildStructureDiagram({ rootLabel: "AAA체계", devices: [device(), d2], singleDevice: false })!;
    expect(d.source).toContain('R["AAA체계"]');
    expect(d.source).toContain("R --> D0");
    expect(d.source).toContain("R --> D1");
    expect(d.source).not.toMatch(/style |classDef|fill:/); // 색 구분 없음
  });

  it(`같은 층에 노드가 ${MAX_BREADTH_TD}개를 넘으면 가로(LR)로, 이하이면 세로(TD)로 그린다`, () => {
    const wide: StructureDevice = { id: "H", name: "장비", units: [] };
    for (let i = 0; i < MAX_BREADTH_TD + 1; i++) wide.units.push(unit(`c${i}`, "CSC", `CSC${i}`));
    expect(buildStructureDiagram({ rootLabel: "체계", devices: [wide], singleDevice: true })!.source).toMatch(/^flowchart LR/);
    wide.units.pop();
    expect(buildStructureDiagram({ rootLabel: "체계", devices: [wide], singleDevice: true })!.source).toMatch(/^flowchart TD/);
  });

  it("그릴 것이 없으면 null: CSCI 없음 / CSC가 없는 단일 CSCI", () => {
    expect(buildStructureDiagram({ rootLabel: "체계", devices: [], singleDevice: false })).toBeNull();
    expect(buildStructureDiagram({ rootLabel: "체계", devices: [{ id: "H", name: "n", units: [] }], singleDevice: true })).toBeNull();
    // 프로젝트 전체 문서는 CSC가 없어도 CSCI 목록은 그린다(예전 SCS 체계구조도와 같은 정보)
    expect(buildStructureDiagram({ rootLabel: "체계", devices: [{ id: "H", name: "n", units: [] }], singleDevice: false })!.nodeCount).toBe(2);
  });

  it(`노드가 ${MAX_FULL_NODES}개를 넘으면 CSU를 개수로 접어 CSC까지만 그린다`, () => {
    const units = [unit("c1", "CSC", "큰 CSC")];
    for (let i = 0; i < MAX_FULL_NODES + 5; i++) units.push(unit(`u${i}`, "CSU", `단위${i}`, "c1"));
    const d = buildStructureDiagram({ rootLabel: "체계", devices: [{ id: "H", name: "장비", units }], singleDevice: true })!;
    expect(d.detail).toBe("csc");
    expect(d.source).toContain(`CSU ${MAX_FULL_NODES + 5}개`);
    expect(d.source).not.toContain("단위0");
    expect(d.nodeCount).toBe(2);
  });

  it("따옴표·꺾쇠·줄바꿈이 든 이름은 라벨을 깨지 않게 바꾼다", () => {
    const d = buildStructureDiagram({
      rootLabel: "체계", singleDevice: true,
      devices: [{ id: "H", name: 'a"b<c>\nd', units: [unit("c1", "CSC", 'x"y')] }],
    })!;
    expect(d.source).not.toMatch(/\[[^\]]*"[^\]]*"[^\]]*"/); // 라벨 안에 따옴표가 새지 않는다
    expect(d.source).toContain("a'b＜c＞ d");
  });
});

needsChrome("구조도 생성기 → 실제 렌더링", () => {
  it("만든 코드는 그대로 Mermaid로 렌더링된다(작은 트리, 접힌 트리)", async () => {
    const units = [unit("c1", "CSC", "큰 CSC")];
    for (let i = 0; i < MAX_FULL_NODES + 2; i++) units.push(unit(`u${i}`, "CSU", `단위${i}`, "c1"));
    for (const input of [
      { rootLabel: "체계", devices: [device(2)], singleDevice: true },
      { rootLabel: 'AAA "체계"', devices: [device(), { ...device(2), id: "H2" }], singleDevice: false },
      { rootLabel: "체계", devices: [{ id: "H", name: "장비", units }], singleDevice: true },
    ]) {
      const r = await renderMermaid(buildStructureDiagram(input)!.source);
      expect(r.svg).toContain("<svg");
    }
  });
});

// ---- API 통합: 문서 생성 시 자동 생성, 구성 변경 시 갱신, 직접 수정한 도식 보존, 다시 생성 ----
type Detail = Awaited<ReturnType<typeof getDocumentDetail>> & {
  sections: { blocks: { id: string; blockType: string; latestRevision: { revisionNo: number; payload: Record<string, unknown> } | null }[] }[];
};

needsChrome("구조도 자동 생성·갱신 (API)", () => {
  let api: Api;
  beforeAll(async () => {
    api = await loginClient();
  });

  async function projectWithUnits() {
    const project = (await api.post("/projects", { name: uniq("STRUCT") }).expect(201)).body as { id: string };
    const deviceId = `HDEV-${Math.random().toString(36).slice(2, 6)}`;
    await api.post(`/projects/${project.id}/devices`, { id: deviceId, name: "구조 장비" }).expect(201);
    const csc = (await api.post(`/projects/${project.id}/devices/${deviceId}/units`, { level: "CSC", name: "제어 CSC", designIdentifier: "CSC-001" }).expect(201)).body;
    await api.post(`/projects/${project.id}/devices/${deviceId}/units`, { level: "CSU", name: "입력처리 CSU", parentUnitId: csc.id }).expect(201);
    return { project, deviceId, csc };
  }
  const docOf = async (projectId: string, code: string, deviceId?: string) => {
    const docs = (await api.get(`/projects/${projectId}/documents`).expect(200)).body as { id: string; documentTypeCode: string; deviceId: string | null }[];
    return docs.find((d) => d.documentTypeCode === code && d.deviceId === (deviceId ?? null))!;
  };
  const diagramsIn = async (projectId: string, docId: string, chapterNo: string) => {
    const d = (await getDocumentDetail(api, projectId, docId)) as unknown as Detail;
    return d.sections.find((s) => (s as unknown as { chapterNo: string }).chapterNo === chapterNo)!.blocks.filter((b) => b.blockType === "DIAGRAM");
  };

  it("SCS 3.2: 문서를 만들면 예시 도식 자리에 CSCI→CSC→CSU 구조도가 SVG와 함께 생성되고, 예시 도식이 중복되지 않는다", async () => {
    const { project, deviceId } = await projectWithUnits();
    await api.put(`/projects/${project.id}/documents`, [{ documentTypeCode: "SCS", status: "PLANNED" }]).expect(200);
    const scs = await docOf(project.id, "SCS");
    const blocks = await diagramsIn(project.id, scs.id, "3.2");
    expect(blocks).toHaveLength(1);
    const p = blocks[0].latestRevision!.payload as { mermaidSource: string; svg: string; caption: string; diagramType: string; generator: { kind: string; scope: string } };
    expect(p.diagramType).toBe("tree");
    expect(p.generator).toMatchObject({ kind: "csci-structure", scope: "project" });
    expect(p.mermaidSource).toContain(deviceId);
    expect(p.mermaidSource).toContain("제어 CSC");
    expect(p.mermaidSource).toContain("입력처리 CSU");
    expect(p.svg).toContain("<svg");
    expect(p.caption).toBe("소프트웨어 개발 형상항목 구조도");
    expect((await diagramsIn(project.id, scs.id, "3")).length).toBe(0); // 예전 3장 도식은 더 이상 만들지 않는다
  });

  it("구성이 없으면 예시 도식을 그대로 둔다", async () => {
    const project = (await api.post("/projects", { name: uniq("EMPTY") }).expect(201)).body as { id: string };
    await api.put(`/projects/${project.id}/documents`, [{ documentTypeCode: "SCS", status: "PLANNED" }]).expect(200);
    const blocks = await diagramsIn(project.id, (await docOf(project.id, "SCS")).id, "3.2");
    expect(blocks).toHaveLength(1);
    expect(blocks[0].latestRevision!.payload.generator).toBeUndefined();
  });

  it("CSC를 추가·이름 변경·삭제하면 자동 생성된 도식이 새 리비전으로 갱신된다", async () => {
    const { project, deviceId, csc } = await projectWithUnits();
    await api.put(`/projects/${project.id}/documents`, [{ documentTypeCode: "SCS", status: "PLANNED" }]).expect(200);
    const scs = await docOf(project.id, "SCS");
    const rev0 = (await diagramsIn(project.id, scs.id, "3.2"))[0].latestRevision!.revisionNo;

    const added = (await api.post(`/projects/${project.id}/devices/${deviceId}/units`, { level: "CSC", name: "통신 CSC" }).expect(201)).body;
    let p = (await diagramsIn(project.id, scs.id, "3.2"))[0].latestRevision!;
    expect(p.revisionNo).toBeGreaterThan(rev0);
    expect(p.payload.mermaidSource).toContain("통신 CSC");

    await api.patch(`/units/${csc.id}`, { name: "이름바뀐 CSC" }).expect(200);
    p = (await diagramsIn(project.id, scs.id, "3.2"))[0].latestRevision!;
    expect(p.payload.mermaidSource).toContain("이름바뀐 CSC");

    await api.delete(`/units/${added.id}`).expect(204);
    p = (await diagramsIn(project.id, scs.id, "3.2"))[0].latestRevision!;
    expect(p.payload.mermaidSource).not.toContain("통신 CSC");
  });

  it("문서가 먼저 있고 구성을 나중에 등록해도 예시 도식이 구조도로 바뀐다", async () => {
    const project = (await api.post("/projects", { name: uniq("LATE") }).expect(201)).body as { id: string };
    await api.put(`/projects/${project.id}/documents`, [{ documentTypeCode: "SCS", status: "PLANNED" }]).expect(200);
    await api.post(`/projects/${project.id}/devices`, { id: "HDEV-LATE", name: "늦은 장비" }).expect(201);
    const blocks = await diagramsIn(project.id, (await docOf(project.id, "SCS")).id, "3.2");
    expect(blocks).toHaveLength(1);
    expect(blocks[0].latestRevision!.payload.mermaidSource).toContain("HDEV-LATE");
  });

  it("사용자가 직접 고친 도식은 구성이 바뀌어도 덮어쓰지 않고, '다시 생성'으로 되돌릴 수 있다", async () => {
    const { project, deviceId } = await projectWithUnits();
    await api.put(`/projects/${project.id}/documents`, [{ documentTypeCode: "SCS", status: "PLANNED" }]).expect(200);
    const scs = await docOf(project.id, "SCS");
    const block = (await diagramsIn(project.id, scs.id, "3.2"))[0];

    // 직접 수정: 편집기는 generator 표시 없이 저장한다.
    const custom = 'flowchart TD\n  X["내가 그린 도식"] --> Y["끝"]';
    await api.post(`/blocks/${block.id}/revisions`, { payload: { diagramType: "tree", mermaidSource: custom, caption: "직접" } }).expect(201);
    await api.post(`/projects/${project.id}/devices/${deviceId}/units`, { level: "CSC", name: "새 CSC" }).expect(201);
    let latest = (await diagramsIn(project.id, scs.id, "3.2"))[0].latestRevision!;
    expect(latest.payload.mermaidSource).toBe(custom);

    await api.post(`/blocks/${block.id}/regenerate`).expect(204);
    latest = (await diagramsIn(project.id, scs.id, "3.2"))[0].latestRevision!;
    expect(latest.payload.generator).toMatchObject({ kind: "csci-structure" });
    expect(latest.payload.mermaidSource).toContain("새 CSC");
    expect((await diagramsIn(project.id, scs.id, "3.2")).length).toBe(1);
  });

  it("자동 생성된 적 없는 블록은 다시 생성할 수 없다(422)", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDD");
    const sec = (await getDocumentDetail(api, project.id, doc.id)).sections.find((s) => s.chapterNo === "3.2")!;
    const block = (await api.post(`/sections/${sec.id}/blocks`, { blockType: "DIAGRAM", scope: "LOCAL", orderIndex: 99 }).expect(201)).body;
    await api.post(`/blocks/${block.id}/regenerate`).expect(422);
  });

  it("SDD 3.1 / SPS 2: CSCI별 문서에는 그 CSCI의 트리만 들어간다", async () => {
    const { project, deviceId } = await projectWithUnits();
    await api.post(`/projects/${project.id}/devices`, { id: "HDEV-OTHER", name: "다른 장비" }).expect(201);
    await api.post(`/projects/${project.id}/devices/HDEV-OTHER/units`, { level: "CSC", name: "다른 CSC" }).expect(201);
    for (const code of ["SDD", "SPS"]) {
      await api.post(`/projects/${project.id}/documents/instances`, { documentTypeCode: code, deviceId }).expect(201);
    }
    const chapters: Record<string, string> = { SDD: "3.1", SPS: "2" };
    for (const code of ["SDD", "SPS"]) {
      const doc = await docOf(project.id, code, deviceId);
      const blocks = await diagramsIn(project.id, doc.id, chapters[code]);
      expect(blocks.length, `${code} ${chapters[code]}`).toBeGreaterThan(0);
      const p = blocks[blocks.length - 1].latestRevision!.payload as { mermaidSource: string; generator: { scope: string; deviceId: string } };
      expect(p.generator).toMatchObject({ scope: "device", deviceId });
      expect(p.mermaidSource).toContain("제어 CSC");
      expect(p.mermaidSource).not.toContain("다른 CSC");
    }
  });

  it("예전 방식으로 만든 SCS 3장의 '체계구조도'는 문서를 다시 채울 때 정리된다", async () => {
    const { project } = await projectWithUnits();
    await api.put(`/projects/${project.id}/documents`, [{ documentTypeCode: "SCS", status: "PLANNED" }]).expect(200);
    const scs = await docOf(project.id, "SCS");
    const sec3 = (await getDocumentDetail(api, project.id, scs.id)).sections.find((s) => s.chapterNo === "3")!;
    const legacy = (await api.post(`/sections/${sec3.id}/blocks`, { blockType: "DIAGRAM", scope: "LOCAL", orderIndex: 5 }).expect(201)).body;
    await api.post(`/blocks/${legacy.id}/revisions`, { payload: { mermaidSource: 'flowchart TD\n  ROOT["체계"] --> D0["장비"]', caption: "체계구조도" } }).expect(201);
    expect((await diagramsIn(project.id, scs.id, "3")).length).toBe(1);

    await api.put(`/projects/${project.id}/documents`, [{ documentTypeCode: "SCS", status: "PLANNED" }]).expect(200);
    expect((await diagramsIn(project.id, scs.id, "3")).length).toBe(0);
  });
});

describe("장비 식별자 변경", () => {
  it("Use Case의 담당 CSCI도 새 식별자로 옮긴다", async () => {
    const admin = await loginClient();
    const { project } = await createProjectWithDoc(admin, "SDD");
    const [before, after] = [uniq("UCA"), uniq("UCB")];
    await admin.post(`/projects/${project.id}/devices`, { id: before, name: "장비" }).expect(201);
    await admin.post(`/projects/${project.id}/use-cases`, { name: "감시", category: "SFR", deviceId: before }).expect(201);
    await admin.patch(`/projects/${project.id}/devices/${before}`, { id: after }).expect(200);
    const list = (await admin.get(`/projects/${project.id}/use-cases`).expect(200)).body as { deviceId: string | null }[];
    expect(list.map((u) => u.deviceId)).toEqual([after]);
  });
});
