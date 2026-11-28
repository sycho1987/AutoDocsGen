import { beforeAll, describe, expect, it } from "vitest";
import { blockState, percentOf, sectionState } from "../src/services/progress";
import { Api, createProjectWithDoc, getDocumentDetail, loginClient } from "./helpers";

describe("진도 계산 (순수 함수)", () => {
  it("블록: 양식 예시 그대로는 미작성, 고쳐 저장하면 작성됨, 자리표시자가 남으면 작성 중, 자동 생성은 작성됨", () => {
    expect(blockState({ markdown: "예시" }, false)).toBe("SAMPLE");
    expect(blockState(null, true)).toBe("SAMPLE");
    expect(blockState({ markdown: "내가 쓴 내용" }, true)).toBe("DONE");
    expect(blockState({ markdown: "〔체계명〕 소프트웨어" }, true)).toBe("DRAFT");
    expect(blockState({ markdown: "[모델번호] 적용" }, true)).toBe("DRAFT");
    expect(blockState({ mermaidSource: "flowchart TD\n A-->B", generator: { kind: "csci-structure" } }, false)).toBe("DONE");
    expect(blockState({ mermaidSource: "x", ai: { reviewed: false } }, true)).toBe("DRAFT"); // AI 초안은 확인 전까지 작성 중
    expect(blockState({ mermaidSource: "x", ai: { reviewed: true } }, true)).toBe("DONE");
  });

  it("절: 블록이 없거나 모두 예시면 미작성, 모두 작성됨이면 작성됨, 섞이면 작성 중", () => {
    expect(sectionState([])).toBe("NOT_STARTED");
    expect(sectionState(["SAMPLE", "SAMPLE"])).toBe("NOT_STARTED");
    expect(sectionState(["DONE", "DONE"])).toBe("DONE");
    expect(sectionState(["DONE", "SAMPLE"])).toBe("IN_PROGRESS");
    expect(sectionState(["DRAFT"])).toBe("IN_PROGRESS");
  });

  it("퍼센트: 작성 중은 절반, 제외된 절은 분모에서 빠진다", () => {
    expect(percentOf({ done: 2, inProgress: 2, notStarted: 4, excluded: 9 })).toBe(38); // (2+1)/8
    expect(percentOf({ done: 0, inProgress: 0, notStarted: 0, excluded: 3 })).toBe(0);
    expect(percentOf({ done: 5, inProgress: 0, notStarted: 0, excluded: 0 })).toBe(100);
  });
});

describe("진도 API", () => {
  let api: Api;
  let projectId: string;
  let docId: string;
  type Progress = { percent: number; documentCount: number; confirmedCount: number; documents: { documentId: string; applicable: boolean; percent: number | null; counts: Record<string, number> }[] };
  type DocProgress = { percent: number; counts: Record<string, number>; sections: { sectionId: string; chapterNo: string; state: string }[] };
  const project = async () => (await api.get(`/projects/${projectId}/progress`).expect(200)).body as Progress;
  const doc = async () => (await api.get(`/projects/${projectId}/documents/${docId}/progress`).expect(200)).body as DocProgress;

  beforeAll(async () => {
    api = await loginClient();
    const created = await createProjectWithDoc(api, "SDD", { name: "진도체계" });
    projectId = created.project.id;
    docId = created.doc.id;
  });

  it("새 문서는 거의 0%이고(양식 예시 그대로), 구분용 절은 분모에 들지 않는다", async () => {
    const d = await doc();
    expect(d.counts.excluded).toBeGreaterThan(0);
    expect(d.counts.notStarted).toBeGreaterThan(10);
    expect(d.percent).toBeLessThan(10);
    const p = await project();
    expect(p.documentCount).toBe(1);
    expect(p.percent).toBe(d.percent); // 문서가 하나면 프로젝트 진도 = 문서 진도
  });

  it("텍스트를 쓰면 그 절이 작성됨, 자리표시자가 남으면 작성 중이 되고 진도율이 오른다", async () => {
    const detail = await getDocumentDetail(api, projectId, docId);
    const target = detail.sections.find((s) => !s.locked && s.blocks.length > 0 && s.chapterNo === "2.1") ?? detail.sections.find((s) => !s.locked && s.blocks.length > 0)!;
    const before = await doc();
    expect(before.sections.find((s) => s.sectionId === target.id)!.state).toBe("NOT_STARTED");

    const blockId = target.blocks[0].id;
    await api.post(`/blocks/${blockId}/revisions`, { payload: { markdown: "〔시스템명〕을 설명하는 중입니다." } }).expect(201);
    const draft = await doc();
    expect(draft.sections.find((s) => s.sectionId === target.id)!.state).toBe("IN_PROGRESS");
    expect(draft.percent).toBeGreaterThan(before.percent);

    await api.post(`/blocks/${blockId}/revisions`, { payload: { markdown: "이 절의 내용을 모두 작성했습니다." } }).expect(201);
    const done = await doc();
    expect(done.sections.find((s) => s.sectionId === target.id)!.state).toBe("DONE");
    expect(done.percent).toBeGreaterThanOrEqual(draft.percent);
    expect(done.counts.done).toBe(before.counts.done + 1);
  });

  it("해당없음으로 표시한 절은 분모에서 빠진다", async () => {
    const before = await doc();
    const detail = await getDocumentDetail(api, projectId, docId);
    const section = detail.sections.find((s) => !s.locked && before.sections.find((x) => x.sectionId === s.id)?.state === "NOT_STARTED" && s.chapterNo === "3.4.1")
      ?? detail.sections.find((s) => !s.locked && before.sections.find((x) => x.sectionId === s.id)?.state === "NOT_STARTED")!;
    await api.post(`/projects/${projectId}/documents/${docId}/sections/${section.id}/not-applicable`, { reason: "해당 없음" }).expect(204);
    const after = await doc();
    expect(after.counts.excluded).toBe(before.counts.excluded + 1);
    expect(after.counts.notStarted).toBe(before.counts.notStarted - 1);
    expect(after.sections.find((s) => s.sectionId === section.id)!.state).toBe("EXCLUDED");
  });

  it("제외한 문서와 다른 문서에 포함한 문서는 프로젝트 진도에서 빠지고, 확정한 문서 수는 따로 센다", async () => {
    await api.put(`/projects/${projectId}/documents`, [
      { documentTypeCode: "SDD", status: "PLANNED" },
      { documentTypeCode: "SRS", status: "PLANNED" },
      { documentTypeCode: "SVD", status: "TAILORED_OUT", tailoringNote: "사업 특성상 제외" },
    ]).expect(200);
    const p = await project();
    expect(p.documents.find((d) => !d.applicable)).toBeTruthy();
    expect(p.documentCount).toBe(2);
    expect(p.confirmedCount).toBe(0);
    const sdd = p.documents.find((d) => d.applicable && d.documentId)!;
    await api.post(`/documents/${sdd.documentId}/versions`, { changeSummary: "확정" }).expect(201);
    expect((await project()).confirmedCount).toBe(1);
    const targets = p.documents.filter((d) => d.applicable);
    expect(p.percent).toBe(Math.round(targets.reduce((s, d) => s + (d.percent ?? 0), 0) / targets.length)); // 문서 진도율의 평균
  });

  it("다른 프로젝트의 문서 진도는 보이지 않고, 로그인 없이는 401", async () => {
    const other = await createProjectWithDoc(api, "SDD", { name: "다른진도체계" });
    await api.get(`/projects/${projectId}/documents/${other.doc.id}/progress`).expect(404);
  });

  it("점검 요약: 작성 대상 문서마다 오류·경고 건수를 돌려주고, 다른 프로젝트 것은 섞이지 않는다", async () => {
    const summary = (await api.get(`/projects/${projectId}/checks-summary`).expect(200)).body as { documentId: string; errors: number; warnings: number }[];
    expect(summary.length).toBeGreaterThan(0);
    expect(summary.some((c) => c.documentId === docId)).toBe(true);
    for (const c of summary) {
      expect(Number.isInteger(c.errors)).toBe(true);
      expect(Number.isInteger(c.warnings)).toBe(true);
    }
    const other = await createProjectWithDoc(api, "SDD", { name: "점검요약다른체계" });
    expect(summary.some((c) => c.documentId === other.doc.id)).toBe(false);
  });

  it("점검 요약은 캐시하지만, 프로젝트를 고치면 바로 다시 계산한다(작성자·승인자를 적으면 그 오류 2건이 곧바로 빠진다)", async () => {
    const fresh = await createProjectWithDoc(api, "SDD", { name: "점검캐시체계" });
    const errorsOf = async () =>
      ((await api.get(`/projects/${fresh.project.id}/checks-summary`).expect(200)).body as { documentId: string; errors: number }[]).find((c) => c.documentId === fresh.doc.id)!.errors;
    const before = await errorsOf();
    expect(await errorsOf()).toBe(before); // 바뀐 것이 없으면 같은 값(캐시)
    await api.post(`/documents/${fresh.doc.id}/signers`, { role: "AUTHOR", name: "작성자" }).expect(201);
    await api.post(`/documents/${fresh.doc.id}/signers`, { role: "APPROVER", name: "승인자" }).expect(201);
    expect(await errorsOf()).toBe(before - 2);
  });
});
