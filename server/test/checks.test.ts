import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { testServer } from "./server";
import { addTextBlock, Api, createProjectWithDoc, getDocumentDetail, loginClient, OVERRIDE_APPROVAL, uniq } from "./helpers";

interface Finding { severity: "ERROR" | "WARNING" | "INFO"; code: string; message: string; chapterNo?: string }
interface Checks { mode: string; findings: Finding[]; summary: { errors: number; warnings: number; infos: number } }

let api: Api;
beforeAll(async () => {
  api = await loginClient();
});

const liveChecks = async (projectId: string, docId: string) => (await api.get(`/projects/${projectId}/documents/${docId}/checks`).expect(200)).body as Checks;
const versionChecks = async (versionId: string) => (await api.get(`/document-versions/${versionId}/checks`).expect(200)).body as Checks;
const codes = (c: Checks, severity?: string) => c.findings.filter((f) => !severity || f.severity === severity).map((f) => f.code);

async function confirmedVersion(fields: Record<string, string> = {}) {
  const { project, doc } = await createProjectWithDoc(api, "SDD", fields);
  const version = (await api.post(`/documents/${doc.id}/versions`, { changeSummary: "신규 제정" }).expect(201)).body;
  return { project, doc, version };
}

describe("프로젝트·내용 점검", () => {
  it("기관명이 없으면 오류, 프로젝트 정보가 빠졌거나 자리표시자가 남아 있으면 경고", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDD"); // 기관명·장비약어·버전번호 없음
    const checks = await liveChecks(project.id, doc.id);
    expect(checks.mode).toBe("LIVE");
    expect(codes(checks, "ERROR")).toContain("COVER_ORG_MISSING");
    expect(codes(checks, "WARNING")).toContain("PROJECT_INFO_MISSING");
    const token = checks.findings.find((f) => f.code === "PROJECT_TOKEN_LEFT");
    expect(token?.chapterNo).toBe("1.1");
    expect(checks.summary.errors).toBe(checks.findings.filter((f) => f.severity === "ERROR").length);

    await api.patch(`/projects/${project.id}`, { managingOrg: "방위사업청 000팀" }).expect(200);
    expect(codes(await liveChecks(project.id, doc.id), "ERROR")).not.toContain("COVER_ORG_MISSING");
  });

  it("내용이 없는 필수 절은 오류이고, 사유를 남겨 '해당없음'으로 표시하면 오류가 사라진다", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDD");
    const before = await liveChecks(project.id, doc.id);
    const empty = before.findings.find((f) => f.code === "REQUIRED_SECTION_EMPTY");
    expect(empty, "새 문서에는 내용이 비어 있는 필수 절이 있어야 한다").toBeTruthy();

    const detail = await getDocumentDetail(api, project.id, doc.id);
    const section = detail.sections.find((s) => s.chapterNo === empty!.chapterNo)!;
    await api.post(`/projects/${project.id}/documents/${doc.id}/sections/${section.id}/not-applicable`, { reason: "해당 없음" }).expect(204);

    const after = await liveChecks(project.id, doc.id);
    expect(after.findings.some((f) => f.code === "REQUIRED_SECTION_EMPTY" && f.chapterNo === empty!.chapterNo)).toBe(false);
    expect(after.findings.some((f) => f.code === "REQUIRED_MARKED_NA" && f.chapterNo === empty!.chapterNo)).toBe(true);
  });

  it("번호·제목이 없는 표는 경고", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDD");
    const sec = (await getDocumentDetail(api, project.id, doc.id)).sections.find((s) => s.chapterNo === "2.2")!;
    const block = (await api.post(`/sections/${sec.id}/blocks`, { blockType: "TABLE", scope: "LOCAL", orderIndex: 5 }).expect(201)).body;
    await api.post(`/blocks/${block.id}/revisions`, { payload: { columns: ["a"], rows: [["1"]] } }).expect(201);
    const w = (await liveChecks(project.id, doc.id)).findings.filter((f) => f.code === "CAPTION_MISSING" && f.chapterNo === "2.2");
    expect(w.length).toBeGreaterThan(0);
    await api.post(`/blocks/${block.id}/revisions`, { payload: { columns: ["a"], rows: [["1"]], caption: "제목" } }).expect(201);
    expect((await liveChecks(project.id, doc.id)).findings.filter((f) => f.code === "CAPTION_MISSING" && f.chapterNo === "2.2").length).toBe(w.length - 1);
  });

  it("설계·시험과 연결되지 않은 요구사항이 있으면 경고(SRS)", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SRS");
    await api.post(`/projects/${project.id}/requirements`, { id: "R-C-001", category: "SFR" }).expect(201);
    expect(codes(await liveChecks(project.id, doc.id), "WARNING")).toContain("COVERAGE_GAP");
    await api.post(`/projects/${project.id}/design-items`, { id: "D-C-001", type: "STRUCTURE" }).expect(201);
    await api.post("/traceability-links", { requirementId: "R-C-001", designId: "D-C-001" }).expect(201);
    expect(codes(await liveChecks(project.id, doc.id), "WARNING")).not.toContain("COVERAGE_GAP");
  });
});

describe("병합 문서 정합성", () => {
  it("IDD를 SDD에 포함했는데 SDD의 인터페이스 절을 제외하면 오류, 복원하면 해소된다", async () => {
    const project = (await api.post("/projects", { name: uniq("MERGE") }).expect(201)).body;
    await api.put(`/projects/${project.id}/documents`, [
      { documentTypeCode: "SDD", status: "PLANNED" },
      { documentTypeCode: "IDD", status: "TAILORED_OUT", mergedIntoDocumentTypeCode: "SDD", tailoringNote: "SDD에 포함" },
    ]).expect(200);
    const sdd = ((await api.get(`/projects/${project.id}/documents`).expect(200)).body as { id: string; documentTypeCode: string }[]).find((d) => d.documentTypeCode === "SDD")!;

    const sec42 = (await getDocumentDetail(api, project.id, sdd.id)).sections.find((s) => s.chapterNo === "4.2")!;
    await api.delete(`/projects/${project.id}/documents/${sdd.id}/sections/${sec42.id}?reason=${encodeURIComponent("잘못 제외")}`).expect(204);
    const broken = await liveChecks(project.id, sdd.id);
    expect(broken.findings.find((f) => f.code === "MERGED_SECTION_REMOVED")).toMatchObject({ severity: "ERROR", chapterNo: "4.2" });

    await api.post(`/projects/${project.id}/documents/${sdd.id}/sections/restore`, { chapterNo: "4.2" }).expect(201);
    expect(codes(await liveChecks(project.id, sdd.id))).not.toContain("MERGED_SECTION_REMOVED");
  });

  it("IDD를 별도 문서로 작성하면 SDD의 중복 절은 삭제할 수 있다고 알려 준다", async () => {
    const project = (await api.post("/projects", { name: uniq("SEPARATE") }).expect(201)).body;
    await api.put(`/projects/${project.id}/documents`, [{ documentTypeCode: "SDD", status: "PLANNED" }, { documentTypeCode: "IDD", status: "PLANNED" }]).expect(200);
    const sdd = ((await api.get(`/projects/${project.id}/documents`).expect(200)).body as { id: string; documentTypeCode: string }[]).find((d) => d.documentTypeCode === "SDD")!;
    const info = (await liveChecks(project.id, sdd.id)).findings.find((f) => f.code === "SEPARATE_DOC_DUPLICATE");
    expect(info?.severity).toBe("INFO");
    expect(info?.message).toMatch(/IDD/);
  });
});

describe("확정 버전 점검과 승인 게이트", () => {
  it("버전 점검은 서명자(작성자·승인자)를 오류로, 검토자를 경고로 본다", async () => {
    const { version } = await confirmedVersion();
    const before = await versionChecks(version.id);
    expect(before.mode).toBe("VERSION");
    expect(codes(before, "ERROR")).toEqual(expect.arrayContaining(["SIGNER_AUTHOR_MISSING", "SIGNER_APPROVER_MISSING"]));
    expect(codes(before, "WARNING")).toContain("SIGNER_REVIEWER_MISSING");

    for (const role of ["AUTHOR", "REVIEWER", "APPROVER"]) {
      await api.post(`/document-versions/${version.id}/signers`, { role, org: "OO", name: `${role}-홍길동` }).expect(201);
    }
    const after = await versionChecks(version.id);
    expect(codes(after)).not.toEqual(expect.arrayContaining(["SIGNER_AUTHOR_MISSING"]));
    expect(codes(after)).not.toContain("SIGNER_APPROVER_MISSING");
    expect(codes(after)).not.toContain("SIGNER_REVIEWER_MISSING");
  });

  it("점검 오류가 있으면 승인이 409로 막히고, 응답에 오류 목록이 들어 있다", async () => {
    const { version } = await confirmedVersion();
    const res = await api.post(`/document-versions/${version.id}/workflow`, { toState: "APPROVED" }).expect(409);
    expect(res.body.detail).toMatch(/점검 오류 \d+건/);
    expect(res.body.errors.length).toBeGreaterThan(0);
    expect(res.body.errors[0]).toMatchObject({ severity: "ERROR" });
    expect((await api.get(`/document-versions/${version.id}/workflow`).expect(200)).body.state).toBe("DRAFTING");
  });

  it("관리자는 사유를 남기면 예외 승인할 수 있고, 사유는 워크플로 코멘트에 기록된다", async () => {
    const { version } = await confirmedVersion();
    const res = await api.post(`/document-versions/${version.id}/workflow`, { toState: "APPROVED", overrideReason: "협의 완료 후 보완 예정" }).expect(201);
    expect(res.body.state).toBe("APPROVED");
    expect(res.body.comment).toMatch(/예외 승인.*협의 완료 후 보완 예정/);
  });

  it("관리자가 아니면 사유가 있어도 예외 승인할 수 없다(403)", async () => {
    const { project, version } = await confirmedVersion();
    // 승인 권한이 있는 승인자라도 점검 오류가 있는 문서의 예외 승인은 관리자만 할 수 있다.
    const email = `${uniq("approver")}@example.com`;
    const user = (await api.post("/users", { name: "승인자", email, role: "APPROVER", password: "pw12345678" }).expect(201)).body;
    await api.post(`/projects/${project.id}/members`, { userId: user.id }).expect(201);
    const login = await request(testServer).post("/api/v1/auth/login").send({ email, password: "pw12345678" }).expect(200);
    const res = await request(testServer)
      .post(`/api/v1/document-versions/${version.id}/workflow`)
      .set("Authorization", `Bearer ${login.body.accessToken}`)
      .send(OVERRIDE_APPROVAL)
      .expect(403);
    expect(res.body.title).toBe("Forbidden");
    expect(res.body.detail).toMatch(/관리자만/);
    expect((await api.get(`/document-versions/${version.id}/workflow`).expect(200)).body.state).toBe("DRAFTING");
  });

  it("내용을 채운 절과 입력한 기관명은 확정 버전 점검에서 오류로 나오지 않는다", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDD", { managingOrg: "방위사업청 000팀" });
    // 표준 문안 절(1.2.1)은 고칠 수 없으므로, 내용이 비어 있는 필수 절 하나를 골라 채운다.
    const emptyNo = (await liveChecks(project.id, doc.id)).findings.find((f) => f.code === "REQUIRED_SECTION_EMPTY")!.chapterNo!;
    const sec = (await getDocumentDetail(api, project.id, doc.id)).sections.find((s) => s.chapterNo === emptyNo)!;
    await addTextBlock(api, sec.id, "문서 목적을 기술한다.");
    const version = (await api.post(`/documents/${doc.id}/versions`, { changeSummary: "v" }).expect(201)).body;
    const checks = await versionChecks(version.id);
    expect(checks.findings.some((f) => f.code === "REQUIRED_SECTION_EMPTY" && f.chapterNo === emptyNo)).toBe(false);
    expect(codes(checks, "ERROR")).not.toContain("COVER_ORG_MISSING");
  });

  it("자료에서 만든 하위 절(SRS 2.2.n)이 있는 상위 절은 비어 있어도 오류가 아니다", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SRS");
    await api.post(`/projects/${project.id}/requirements`, { category: "SFR", title: "표적 표시", description: "표적을 표시하여야 한다." }).expect(201);
    const sections = (await getDocumentDetail(api, project.id, doc.id)).sections;
    expect(sections.some((s) => s.chapterNo === "2.2.1")).toBe(true); // 양식 예시는 지워지고 하위 절이 생긴다
    const checks = await liveChecks(project.id, doc.id);
    expect(checks.findings.some((f) => f.code === "REQUIRED_SECTION_EMPTY" && f.chapterNo === "2.2")).toBe(false);
  });
});
