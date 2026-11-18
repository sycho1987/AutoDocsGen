import { describe, expect, it } from "vitest";
import { Api, createProjectWithDoc, getDocumentDetail, loginClient, uniq } from "./helpers";

// 문서에 손으로 적어 둔 표를 요구사항 자료로 읽어 들이기(미리보기 → 반영 → 자동 생성 표로 바꾸기).
describe("손글 읽어 들이기", () => {
  type Block = { id: string; blockType: string; latestRevision: { payload: { columns?: string[]; rows?: string[][]; generator?: { kind: string } } } | null };
  type Sec = { id: string; chapterNo: string; locked: boolean; blocks: Block[] };
  const sectionsOf = async (api: Api, pid: string, docId: string) => (await getDocumentDetail(api, pid, docId)).sections as unknown as Sec[];
  /** 절의 첫 표를 고쳐 쓴다(없으면 만든다) — 사람이 쓴 표가 된다 */
  async function writeTable(api: Api, pid: string, docId: string, chapterNo: string, columns: string[], rows: string[][]) {
    const sec = (await sectionsOf(api, pid, docId)).find((s) => s.chapterNo === chapterNo)!;
    let block = sec.blocks.find((b) => b.blockType === "TABLE");
    if (!block) block = (await api.post(`/sections/${sec.id}/blocks`, { blockType: "TABLE", scope: "LOCAL", orderIndex: 99 }).expect(201)).body as Block;
    await api.post(`/blocks/${block.id}/revisions`, { payload: { caption: "손으로 쓴 표", columns, rows } }).expect(201);
    return block.id;
  }

  it("SRS·SDD·STD의 손글 표에서 요구사항·설계 결정사항·시험·연결을 읽고, 덮어쓰지 않으며, 표를 자동 생성으로 바꿀 수 있다", async () => {
    const api = await loginClient();
    const { project, doc: srs } = await createProjectWithDoc(api, "SRS", { name: "손글체계" });
    const pid = project.id as string;
    await api.put(`/projects/${pid}/documents`, ["SRS", "SDD", "STD"].map((c) => ({ documentTypeCode: c, status: "PLANNED" }))).expect(200);
    const docs = (await api.get(`/projects/${pid}/documents`).expect(200)).body as { id: string; documentTypeCode: string }[];
    const sdd = docs.find((d) => d.documentTypeCode === "SDD")!;
    const std = docs.find((d) => d.documentTypeCode === "STD")!;
    const [r1, r2, r3, t1] = [uniq("R-HV-SFR"), uniq("R-HV-SSR"), uniq("R-HV-OLD"), uniq("T-HV")];
    // 이미 등록된 요구사항: 제목은 그대로 두고 빈 칸만 채워야 한다
    await api.post(`/projects/${pid}/requirements`, { id: r3, category: "SFR", title: "원래 제목" }).expect(201);
    const design = (await api.post(`/projects/${pid}/design-items`, { type: "STRUCTURE", category: "SFR" }).expect(201)).body;

    const listBlock = await writeTable(api, pid, srs.id, "2", ["요구사항 식별자", "요구사항 식별자명"], [[r1, "에러정정 기능"], [r3, "문서의 제목"], ["R-AAA-SFR-0XX", "[요구사항 식별자명]"]]);
    await writeTable(api, pid, srs.id, "2.8", ["식별자", "요구사항", "출처"], [[r2, "[접속 기록]\n접속 기록을 남긴다.", "보안 지침"], ["", "빈 식별자", ""]]);
    await writeTable(api, pid, srs.id, "2.2", ["식별자", "요구사항", "출처", "관련 Use Case"], [[r3, "[문서의 제목]\n문서에 적은 본문", "계획서", "UC-1"]]);
    const traceBlock = await writeTable(api, pid, srs.id, "3", ["SW 요구사항 식별자", "체계 요구사항 식별자", "SW 설계 식별자", "SW 시험 식별자"], [[r1, "-", design.id, t1], [r2, "R-NO-PARENT", "\"추후결정\"", "추후결정"]]);
    await writeTable(api, pid, sdd.id, "2.7.1", ["요구사항 식별자", "설계결정사항"], [[r1, "[요구사항 : 에러정정 기능]\nFEC 모듈로 구현한다.\n[설계결정사항]\n○ RS 부호 사용\n○ 인터리빙 적용"]]);
    await writeTable(api, pid, std.id, "4.2", ["항목구분", "부체계명", "시험명", "시험 식별자"], [["운용 컴퓨터", "통신", "에러정정 시험", t1]]);

    // 미리보기는 저장하지 않는다
    const preview = (await api.post(`/projects/${pid}/requirements-harvest?dryRun=true`, {}).expect(200)).body;
    expect(preview).toMatchObject({ dryRun: true, requirements: { added: 2, filled: 1 }, tests: { added: 1 }, links: { added: 2 } });
    expect(((await api.get(`/projects/${pid}/requirements`).expect(200)).body as unknown[]).length).toBe(1);

    const res = (await api.post(`/projects/${pid}/requirements-harvest`, {}).expect(200)).body;
    expect(res).toMatchObject({ dryRun: false, requirements: { added: 2, filled: 1, unchanged: 0 }, tests: { added: 1 }, links: { added: 2 } });
    expect(res.skipped.map((s: { reason: string }) => s.reason).join("|")).toContain("R-NO-PARENT");
    expect(res.tables.map((t: { chapterNo: string }) => t.chapterNo).sort()).toEqual(["2", "2.2", "2.7.1", "2.8", "3", "4.2"]);
    expect(res.tables.find((t: { chapterNo: string }) => t.chapterNo === "2.2").convertible).toBe(false);

    const reqs = (await api.get(`/projects/${pid}/requirements`).expect(200)).body as Record<string, string>[];
    expect(reqs.find((r) => r.id === r1)).toMatchObject({ category: "SFR", title: "에러정정 기능", designOverview: "FEC 모듈로 구현한다.", designDecisions: "RS 부호 사용\n인터리빙 적용" });
    expect(reqs.find((r) => r.id === r2)).toMatchObject({ category: "SSR", subcategory: "SECURITY", title: "접속 기록", description: "접속 기록을 남긴다.", source: "보안 지침" });
    expect(reqs.find((r) => r.id === r3)).toMatchObject({ title: "원래 제목", description: "문서에 적은 본문", source: "계획서" }); // 있던 제목은 덮어쓰지 않는다
    expect(((await api.get(`/projects/${pid}/test-cases`).expect(200)).body as Record<string, string>[]).find((t) => t.id === t1)!.description).toBe("에러정정 시험");
    const links = (await api.get(`/projects/${pid}/traceability-links`).expect(200)).body as Record<string, string>[];
    expect(links.filter((l) => l.requirementId === r1).map((l) => l.designId ?? l.testId).sort()).toEqual([design.id, t1].sort());

    // 다시 실행하면 더 들어오는 것이 없다
    expect((await api.post(`/projects/${pid}/requirements-harvest`, {}).expect(200)).body).toMatchObject({ requirements: { added: 0, filled: 0, unchanged: 3 }, tests: { added: 0, unchanged: 1 }, links: { added: 0 } });

    // 사람이 쓴 표는 그대로다 → 자동 생성 표로 바꾸면 자료를 따라간다
    const before = (await sectionsOf(api, pid, srs.id)).find((s) => s.chapterNo === "2")!.blocks.find((b) => b.id === listBlock)!;
    expect(before.latestRevision!.payload.generator).toBeUndefined();
    const converted = (await api.post(`/projects/${pid}/requirements-harvest/convert`, { blockIds: [listBlock, traceBlock] }).expect(200)).body;
    expect(converted).toEqual({ converted: 2, notConverted: [] });
    const after = (await sectionsOf(api, pid, srs.id)).find((s) => s.chapterNo === "2")!.blocks.find((b) => b.id === listBlock)!;
    expect(after.latestRevision!.payload.generator!.kind).toBe("req-list");
    expect(after.latestRevision!.payload.rows!.map((r) => r[0]).sort()).toEqual([r1, r2, r3].sort());

    // 다른 프로젝트의 블록은 바꾸지 않는다
    const other = (await createProjectWithDoc(api, "SRS")).project.id as string;
    expect((await api.post(`/projects/${other}/requirements-harvest/convert`, { blockIds: [listBlock] }).expect(200)).body).toEqual({ converted: 0, notConverted: [listBlock] });
  });
});
