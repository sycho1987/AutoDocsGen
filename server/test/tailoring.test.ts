import { beforeAll, describe, expect, it } from "vitest";
import { pool } from "../src/db";
import { Api, createProjectWithDoc, loginClient, uniq } from "./helpers";

let api: Api;
beforeAll(async () => {
  api = await loginClient();
});

const newProject = async () => (await api.post("/projects", { name: uniq("TAILOR") }).expect(201)).body as { id: string };
const putDocs = (projectId: string, items: object[]) => api.put(`/projects/${projectId}/documents`, items);

type Detail = Awaited<ReturnType<typeof detailOf>>;
async function detailOf(projectId: string, docId: string) {
  return (await api.get(`/projects/${projectId}/documents/${docId}`).expect(200)).body as {
    sections: {
      id: string; chapterNo: string; title: string; requirementLevel: string | null; naAllowed: boolean; ruleNote: string | null;
      notApplicable: { reason: string | null } | null; blocks: { id: string; latestRevision: { payload: { markdown?: string; rows?: string[][] } } | null }[];
    }[];
    removedSections: { chapterNo: string; reason: string | null }[];
  };
}
const sectionOf = (d: Detail, no: string) => d.sections.find((s) => s.chapterNo === no)!;
const sectionUrl = (p: string, d: string, s: string) => `/projects/${p}/documents/${d}/sections/${s}`;

describe("문서 단위 규칙 (필수 규격화 대상 / 테일러링)", () => {
  it("문서 종류 목록에 필수 규격화 여부와 병합 대상이 들어 있다", async () => {
    const types = (await api.get("/document-types").expect(200)).body as { code: string; standardizationRequired: boolean; mergeableInto: string | null; defaultTarget: boolean }[];
    const by = Object.fromEntries(types.map((t) => [t.code, t]));
    // 2024-6호 개정안 본문 1장 산출물 표의 ○
    for (const code of ["SRS", "SDD", "IDD", "DBDD", "STD", "SVD", "SPS", "SIG", "SCS"]) expect(by[code].standardizationRequired, code).toBe(true);
    for (const code of ["SDP", "SIP"]) expect(by[code].standardizationRequired, code).toBe(false);
    expect(by.SVD.mergeableInto).toBe("SPS");
    expect(by.IDD.mergeableInto).toBe("SDD");
    expect(by.SIG.mergeableInto).toBe("SPS");
    expect(by.SDP.defaultTarget).toBe(true);
  });

  it("필수 규격화 대상은 규정상 표시이고 뺄 수 있다(사유 필수), 점검은 알림만 한다", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDD");
    const res = await putDocs(project.id, [{ documentTypeCode: "SRS", status: "TAILORED_OUT" }]).expect(422);
    expect(res.body.detail).toMatch(/필수 규격화 대상/);
    await putDocs(project.id, [{ documentTypeCode: "SRS", status: "TAILORED_OUT", tailoringNote: "체계 요구사항으로 대신" }]).expect(200);
    const checks = (await api.get(`/projects/${project.id}/documents/${doc.id}/checks`).expect(200)).body as { findings: { code: string; severity: string }[] };
    expect(checks.findings.find((f) => f.code === "REQUIRED_DOC_EXCLUDED")?.severity).toBe("INFO");
  });

  it("IDD는 SDD에 포함하는 경우에만, 사유와 함께 별도 작성을 생략할 수 있다", async () => {
    const p = await newProject();
    const merged = { documentTypeCode: "IDD", status: "TAILORED_OUT", mergedIntoDocumentTypeCode: "SDD", tailoringNote: "SDD 3.3/4.2에 포함" };

    // SDD가 없으면 포함할 곳이 없다
    await putDocs(p.id, [merged]).expect(409);
    // 사유가 없으면 422
    await putDocs(p.id, [{ documentTypeCode: "SDD", status: "PLANNED" }, { ...merged, tailoringNote: undefined }]).expect(422);
    // 엉뚱한 문서에는 포함할 수 없다
    await putDocs(p.id, [{ documentTypeCode: "SDD", status: "PLANNED" }, { ...merged, mergedIntoDocumentTypeCode: "SRS" }]).expect(422);

    const ok = (await putDocs(p.id, [{ documentTypeCode: "SDD", status: "PLANNED" }, merged]).expect(200)).body as { documentTypeCode: string; mergedIntoDocumentId: string | null }[];
    const sdd = ok.find((d) => d.documentTypeCode === "SDD")!;
    expect(ok.find((d) => d.documentTypeCode === "IDD")!.mergedIntoDocumentId).toBeTruthy();
    expect(sdd).toBeTruthy();

    // 다시 작성 대상으로 되돌리면 병합 연결이 풀린다
    const back = (await putDocs(p.id, [{ documentTypeCode: "SDD", status: "PLANNED" }, { documentTypeCode: "IDD", status: "PLANNED" }]).expect(200)).body as typeof ok;
    expect(back.find((d) => d.documentTypeCode === "IDD")!.mergedIntoDocumentId).toBeNull();
  });

  it("기본 작성 대상(SDP)을 제외하려면 사유가 필요하고, 선택 문서(SSRS)는 사유 없이 제외된다", async () => {
    const p = await newProject();
    await putDocs(p.id, [{ documentTypeCode: "SDP", status: "TAILORED_OUT" }]).expect(422);
    await putDocs(p.id, [{ documentTypeCode: "SDP", status: "TAILORED_OUT", tailoringNote: "체계개발실행계획서로 대체", tailoringSubstitute: "체계개발실행계획서" }]).expect(200);
    await putDocs(p.id, [{ documentTypeCode: "SSRS", status: "TAILORED_OUT" }]).expect(200);
    const docs = (await api.get(`/projects/${p.id}/documents`).expect(200)).body as { documentTypeCode: string; tailoringNote: string | null; tailoringSubstitute: string | null }[];
    expect(docs.find((d) => d.documentTypeCode === "SDP")).toMatchObject({ tailoringNote: "체계개발실행계획서로 대체", tailoringSubstitute: "체계개발실행계획서" });
  });

  it("규칙이 생기기 전에 이미 제외되어 있던 필수 문서는 다른 항목을 저장할 때 막지 않는다", async () => {
    const p = await newProject();
    await putDocs(p.id, [{ documentTypeCode: "SRS", status: "PLANNED" }]).expect(200);
    await pool.query(`UPDATE project_documents SET status = 'TAILORED_OUT' WHERE project_id = $1 AND document_type_code = 'SRS'`, [p.id]);
    await putDocs(p.id, [{ documentTypeCode: "SRS", status: "TAILORED_OUT" }, { documentTypeCode: "SSRS", status: "TAILORED_OUT" }]).expect(200);
  });

  it("테일러링 결과가 SDP 3.2에 표로 자동 반영된다", async () => {
    const p = await newProject();
    await putDocs(p.id, [
      { documentTypeCode: "SDP", status: "PLANNED" },
      { documentTypeCode: "SDD", status: "PLANNED" },
      { documentTypeCode: "IDD", status: "TAILORED_OUT", mergedIntoDocumentTypeCode: "SDD", tailoringNote: "SDD에 포함" },
      { documentTypeCode: "SVD", status: "TAILORED_OUT", tailoringNote: "버전 정보는 SPS에 적는다" },
    ]).expect(200);
    const sdp = ((await api.get(`/projects/${p.id}/documents`).expect(200)).body as { id: string; documentTypeCode: string }[]).find((d) => d.documentTypeCode === "SDP")!;
    const detail = await detailOf(p.id, sdp.id);
    const table = sectionOf(detail, "3.2").blocks.map((b) => b.latestRevision?.payload).find((pl) => pl?.rows?.some((r) => r[0].includes("(IDD)")));
    expect(table, "3.2에 테일러링 결과 표가 있어야 한다").toBeTruthy();
    const idd = table!.rows!.find((r) => r[0].includes("(IDD)"))!;
    expect(idd.slice(1, 4)).toEqual(["필수 규격화 대상", "SDD에 포함", "SDD에 포함"]);

    const summary = (await api.get(`/projects/${p.id}/tailoring-summary`).expect(200)).body as { code: string; applied: string }[];
    expect(summary.find((r) => r.code === "SVD")!.applied).toBe("제외");
    expect(summary.find((r) => r.code === "SDD")!.applied).toBe("작성");
  });
});

describe("절 단위 규칙 (필수 / 조건부 / 생략 가능 / 해당없음)", () => {
  it("문서 상세에 절별 규칙이 내려온다", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDD");
    const d = await detailOf(project.id, doc.id);
    expect(sectionOf(d, "1.1").requirementLevel).toBe("REQUIRED");
    expect(sectionOf(d, "4.3")).toMatchObject({ requirementLevel: "CONDITIONAL" });
    expect(sectionOf(d, "4.3").ruleNote).toMatch(/DBDD/);
    expect(sectionOf(d, "부록A").requirementLevel).toBe("OPTIONAL");
  });

  it("필수 절은 삭제할 수 없다", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDD");
    const s = sectionOf(await detailOf(project.id, doc.id), "1.1");
    const res = await api.delete(sectionUrl(project.id, doc.id, s.id)).expect(409);
    expect(res.body.detail).toMatch(/필수 절/);
  });

  it("조건부 절은 사유가 있어야 삭제되고, 하위 절과 함께 제외되며, 복원할 수 있다", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDD");
    const before = await detailOf(project.id, doc.id);
    const s43 = sectionOf(before, "4.3");
    const children = before.sections.filter((s) => s.chapterNo.startsWith("4.3.")).length;
    expect(children).toBeGreaterThan(0);

    await api.delete(sectionUrl(project.id, doc.id, s43.id)).expect(422); // 사유 없음
    await api.delete(`${sectionUrl(project.id, doc.id, s43.id)}?reason=${encodeURIComponent("DBDD를 별도로 작성한다")}`).expect(204);

    const after = await detailOf(project.id, doc.id);
    expect(after.sections.some((s) => s.chapterNo === "4.3" || s.chapterNo.startsWith("4.3."))).toBe(false);
    expect(after.removedSections).toEqual([expect.objectContaining({ chapterNo: "4.3", reason: "DBDD를 별도로 작성한다" })]);

    const restored = (await api.post(`/projects/${project.id}/documents/${doc.id}/sections/restore`, { chapterNo: "4.3" }).expect(201)).body;
    expect(restored.restoredCount).toBe(children + 1);
    const back = await detailOf(project.id, doc.id);
    expect(back.sections.filter((s) => s.chapterNo === "4.3" || s.chapterNo.startsWith("4.3.")).length).toBe(children + 1);
    expect(back.removedSections).toEqual([]);
    await api.post(`/projects/${project.id}/documents/${doc.id}/sections/restore`, { chapterNo: "4.3" }).expect(404);
  });

  it("상위 절이 제외된 상태에서는 하위 절만 복원할 수 없고, 직접 추가한 하위 절이 있으면 조건부 절을 삭제할 수 없다", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDD");
    const d = sectionOf(await detailOf(project.id, doc.id), "4.3");
    const base = `/projects/${project.id}/documents/${doc.id}/sections`;
    const own = (await api.post(base, { chapterNo: "4.3.9", title: "직접 추가", parentSectionId: d.id }).expect(201)).body;
    const blocked = await api.delete(`${sectionUrl(project.id, doc.id, d.id)}?reason=x`).expect(409);
    expect(blocked.body.detail).toMatch(/직접 추가한 하위 절/);

    await api.delete(sectionUrl(project.id, doc.id, own.id)).expect(204); // 직접 추가한 절은 자유롭게 삭제
    await api.delete(`${sectionUrl(project.id, doc.id, d.id)}?reason=x`).expect(204);
    await api.post(`${base}/restore`, { chapterNo: "4.3.1" }).expect(404); // 하위 절은 기록이 없다(상위와 함께 복원)
  });

  it("생략 가능한 절(부록)은 사유 없이 삭제할 수 있다", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDD");
    const appx = sectionOf(await detailOf(project.id, doc.id), "부록A");
    await api.delete(sectionUrl(project.id, doc.id, appx.id)).expect(204);
    expect((await detailOf(project.id, doc.id)).removedSections.map((r) => r.chapterNo)).toContain("부록A");
  });

  it("필수 절도 사유를 남기면 '해당없음'으로 표시할 수 있고, 절은 유지되며 내용이 '해당없음'이 된다", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDD");
    const s = sectionOf(await detailOf(project.id, doc.id), "2.2"); // 상태와 모드
    const url = `${sectionUrl(project.id, doc.id, s.id)}/not-applicable`;
    await api.post(url, {}).expect(422); // 필수 절은 사유가 필요
    await api.post(url, { reason: "상태와 모드가 요구되지 않음" }).expect(204);

    const after = sectionOf(await detailOf(project.id, doc.id), "2.2");
    expect(after.notApplicable).toMatchObject({ reason: "상태와 모드가 요구되지 않음" });
    expect(after.blocks.map((b) => b.latestRevision?.payload.markdown)).toEqual(["해당없음"]);

    await api.post(url, { reason: "사유 수정" }).expect(204); // 다시 표시해도 블록이 중복되지 않는다
    expect(sectionOf(await detailOf(project.id, doc.id), "2.2").blocks).toHaveLength(1);

    await api.delete(url).expect(204); // 표시 해제
    expect(sectionOf(await detailOf(project.id, doc.id), "2.2").notApplicable).toBeNull();
  });

  it("가이드가 해당없음을 허용하는 절(SDP 5.x)은 사유 없이 표시할 수 있다", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDP");
    const s = sectionOf(await detailOf(project.id, doc.id), "5.1.1");
    expect(s.naAllowed).toBe(true);
    await api.post(`${sectionUrl(project.id, doc.id, s.id)}/not-applicable`, {}).expect(204);
  });

  it("이미 작성한 내용은 '해당없음'으로 덮어쓰지 않는다", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDD");
    const s = sectionOf(await detailOf(project.id, doc.id), "2.1");
    const block = s.blocks[0];
    await api.post(`/blocks/${block.id}/revisions`, { payload: { markdown: "직접 쓴 내용" } }).expect(201);
    const res = await api.post(`${sectionUrl(project.id, doc.id, s.id)}/not-applicable`, { reason: "테스트" }).expect(409);
    expect(res.body.detail).toMatch(/이미 작성한 내용/);
  });

  it("직접 추가한 절은 규칙 없이 자유롭게 삭제할 수 있다", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDD");
    const own = (await api.post(`/projects/${project.id}/documents/${doc.id}/sections`, { chapterNo: "2.11", title: "추가" }).expect(201)).body;
    expect(sectionOf(await detailOf(project.id, doc.id), "2.11").requirementLevel).toBeNull();
    await api.delete(sectionUrl(project.id, doc.id, own.id)).expect(204);
  });
});

// 문서별 규칙 검토 결과(양식 PDF와 대조 완료, docs/rules/tailoring-rules.md 참고)를 고정한다. 규칙 파일을 고치면 여기도 함께 고친다.
describe("문서별 규칙 검토 결과", () => {
  type Expect = { level?: "REQUIRED" | "CONDITIONAL" | "OPTIONAL"; na?: boolean; flex?: boolean };
  const EXPECTED: Record<string, Record<string, Expect>> = {
    SDP: { "5.2.5": { na: true }, "7.2.4": { na: true }, "8.2": { na: true }, "3.2": { level: "REQUIRED" }, 부록A: { level: "OPTIONAL" } },
    SRS: { "2.1": { na: true }, "4.2": { na: true }, "1.2.3.1": { flex: true }, 부록A: { level: "OPTIONAL" }, "3": { level: "REQUIRED" } },
    SDD: { "2.8": { level: "CONDITIONAL" }, "3.4": { level: "CONDITIONAL" }, "2.7.1": { level: "OPTIONAL" }, "2.7": { level: "REQUIRED" }, 부록B: { level: "REQUIRED" } },
    IDD: { "5.2": { na: true }, "2.1": { level: "REQUIRED" }, 부록A: { level: "OPTIONAL" } },
    DBDD: { "2.3.3": { na: true }, "4": { flex: true, level: "REQUIRED" }, "6.2": { na: true }, 부록A: { level: "OPTIONAL" } },
    STD: { "8.1.4": { na: true }, "10.2": { na: true }, 부록B: { level: "REQUIRED" }, 부록A: { level: "OPTIONAL" } },
    SIP: { "3.6": { na: true, flex: true }, "4.2": { na: true }, "3.5": { level: "REQUIRED" } },
    SIG: { "3.2": { na: true }, "1.2.3": { flex: true }, 부록A: { level: "OPTIONAL" } },
    SVD: { "3.2": { na: true }, 부록A: { level: "OPTIONAL" } },
    SPS: { "2": { level: "CONDITIONAL", flex: true }, "5.2": { na: true }, 부록A: { level: "OPTIONAL" }, 부록B: { level: "REQUIRED" } },
    SCS: { "5.2": { na: true }, 부록A: { level: "OPTIONAL" }, "3": { level: "REQUIRED" } },
  };

  it.each(Object.keys(EXPECTED))("%s: 검토한 절의 규칙이 시드에 반영되어 있다", async (code) => {
    const sections = (await api.get(`/document-types/${code}/sections`).expect(200)).body as {
      chapterNo: string; requirementLevel: string; naAllowed: boolean; contentFlexible: boolean;
    }[];
    for (const [no, want] of Object.entries(EXPECTED[code])) {
      const s = sections.find((x) => x.chapterNo === no);
      expect(s, `${code} ${no} 절이 템플릿에 있어야 한다`).toBeTruthy();
      if (want.level) expect(s!.requirementLevel, `${code} ${no} 수준`).toBe(want.level);
      if (want.na !== undefined) expect(Boolean(s!.naAllowed), `${code} ${no} 해당없음 허용`).toBe(want.na);
      if (want.flex !== undefined) expect(Boolean(s!.contentFlexible), `${code} ${no} 첨삭 허용`).toBe(want.flex);
    }
  });

  it("해당없음을 허용하는 '기타 참고자료' 절은 사유 없이 표시할 수 있다(문서 종류별 대표 3종)", async () => {
    for (const [code, no] of [["SRS", "4.2"], ["DBDD", "6.2"], ["SIP", "4.2"]] as const) {
      const { project, doc } = await createProjectWithDoc(api, code);
      const s = sectionOf(await detailOf(project.id, doc.id), no);
      await api.post(`${sectionUrl(project.id, doc.id, s.id)}/not-applicable`, {}).expect(204);
      expect(sectionOf(await detailOf(project.id, doc.id), no).notApplicable, `${code} ${no}`).toBeTruthy();
    }
  });
});

describe("복제와 프로젝트 정보", () => {
  it("복제하면 문서의 테일러링 사유와 절 삭제·해당없음 기록도 같은 규칙으로 옮겨진다", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDD");
    const d = await detailOf(project.id, doc.id);
    await api.delete(`${sectionUrl(project.id, doc.id, sectionOf(d, "4.3").id)}?reason=${encodeURIComponent("DBDD를 별도로 작성한다")}`).expect(204);
    const naTarget = sectionOf(d, "2.1"); // 필수 절은 사유를 적어 해당없음으로 표시한다
    await api.post(`${sectionUrl(project.id, doc.id, naTarget.id)}/not-applicable`, { reason: "이 체계에는 없음" }).expect(204);
    await pool.query(`UPDATE project_documents SET tailoring_note = $1 WHERE id = $2`, ["문서 사유", doc.id]);

    const clone = (await api.post(`/projects/${project.id}/clone`, { name: uniq("CLONE") }).expect(201)).body as { id: string };
    const cloneDoc = ((await api.get(`/projects/${clone.id}/documents`).expect(200)).body as { id: string; documentTypeCode: string; tailoringNote?: string | null }[]).find((x) => x.documentTypeCode === "SDD")!;
    const c = await detailOf(clone.id, cloneDoc.id);
    expect(c.sections.some((x) => x.chapterNo === "4.3" || x.chapterNo.startsWith("4.3."))).toBe(false);
    expect(c.removedSections).toEqual([expect.objectContaining({ chapterNo: "4.3", reason: "DBDD를 별도로 작성한다" })]);
    expect(sectionOf(c, naTarget.chapterNo).notApplicable).toMatchObject({ reason: "이 체계에는 없음" });
    expect((await pool.query(`SELECT tailoring_note AS n FROM project_documents WHERE id = $1`, [cloneDoc.id])).rows[0].n).toBe("문서 사유");
  });

  it("프로젝트 정보를 나중에 채우면 이미 만든 절의 자리표시자가 그 값으로 바뀐다(손대지 않은 예시는 '작성함'으로 세지 않는다)", async () => {
    const project = await newProject(); // 모델번호 없이 만든다
    await putDocs(project.id, [{ documentTypeCode: "SDD", status: "PLANNED" }]).expect(200);
    const doc = ((await api.get(`/projects/${project.id}/documents`).expect(200)).body as { id: string; documentTypeCode: string }[]).find((x) => x.documentTypeCode === "SDD")!;
    const texts = async () => JSON.stringify((await detailOf(project.id, doc.id)).sections.flatMap((x) => x.blocks.map((b) => b.latestRevision?.payload)));
    const progress = async () => (await api.get(`/projects/${project.id}/documents/${doc.id}/progress`).expect(200)).body.percent as number;
    expect(await texts()).toContain("[모델번호]");
    const before = await progress();

    await api.patch(`/projects/${project.id}`, { modelNo: "K-9", deviceAbbr: "KS9(Korea System 9)" }).expect(200);
    const after = await texts();
    expect(after).not.toContain("[모델번호]");
    expect(after).toContain("K-9");
    // 장비약어: 적용범위식별 표에는 표기 그대로, 식별자 예시에는 괄호 앞 장비명만
    expect(after).not.toContain("[장비약어]");
    expect(after).toContain("KS9(Korea System 9)");
    expect(after).toMatch(/D-KS9-XXX-001/);
    expect(after).not.toMatch(/D-KS9\(Korea/);
    expect(await progress()).toBe(before);
  });

  it("프로젝트 정보를 다시 고치면 양식에서 온 글의 옛 값도 바뀌고, 직접 쓴 문장과 식별자는 그대로다", async () => {
    const project = await newProject();
    await api.patch(`/projects/${project.id}`, { name: uniq("처음이름"), modelNo: "K-9", deviceAbbr: "KS9", systemVersion: "1.0" }).expect(200);
    await putDocs(project.id, [{ documentTypeCode: "SDD", status: "PLANNED" }]).expect(200);
    const doc = ((await api.get(`/projects/${project.id}/documents`).expect(200)).body as { id: string; documentTypeCode: string }[]).find((x) => x.documentTypeCode === "SDD")!;
    const blocks = async () =>
      (await detailOf(project.id, doc.id)).sections.flatMap((x) => x.blocks.map((b) => ({ no: x.chapterNo, lock: (x as { contentLock?: string }).contentLock, id: b.id, payload: b.latestRevision?.payload as Record<string, unknown> })));
    // 사람이 고친 글: 양식에서 온 줄은 바뀌고, 직접 쓴 줄은 그대로
    const edited = (await blocks()).find((b) => (b.lock ?? "NONE") === "NONE" && typeof b.payload?.markdown === "string" && (b.payload.markdown as string).includes("(K-9)") && !b.payload.generator)!;
    await api.post(`/blocks/${edited.id}/revisions`, { payload: { markdown: `${edited.payload.markdown as string}\nK-9 체계는 1.0부터 쓴다` } }).expect(201);
    const name = uniq("나중이름");
    await api.patch(`/projects/${project.id}`, { name, modelNo: "K-10", systemVersion: "2.0" }).expect(200);
    const now = await blocks();
    expect(now.find((b) => b.no === "1.1")!.payload.rows).toEqual(expect.arrayContaining([["모델번호", "K-10"], ["버전번호", "2.0"], ["장비약어", "KS9"]]));
    const text = now.find((b) => b.id === edited.id)!.payload.markdown as string;
    expect(text).toContain(`${name}(K-10)`);
    expect(text).toContain("K-9 체계는 1.0부터 쓴다");
    expect(now.filter((b) => JSON.stringify(b.payload).includes("처음이름")).map((b) => [b.no, b.payload])).toEqual([]);
    // 값을 비우면 양식의 자리표시자로 돌아간다
    await api.patch(`/projects/${project.id}`, { modelNo: "" }).expect(200);
    expect(JSON.stringify((await blocks()).find((b) => b.no === "1.1")!.payload)).toContain("[모델번호]");
  });
});
