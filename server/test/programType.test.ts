import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { testServer } from "./server";
import { Api, createProjectWithDoc, loginClient, uniq } from "./helpers";
import { effectiveDocRule } from "../src/services/programType";

// 사업 유형과 절차 적용 수준(엄격/유연): services/programType.ts.
// 유연이면 SRS·SDD·STD만 필수 문서, 점검 오류는 확인 후 승인, 준비도 오류는 경고, 열지 않는 회의를 뺀다.
let api: Api;
beforeAll(async () => {
  api = await loginClient();
});

const newProject = async (fields: Record<string, unknown> = {}) => (await api.post("/projects", { name: uniq("유형"), ...fields }).expect(201)).body;

describe("사업 유형과 수준", () => {
  it("문서 규칙: 유연이면 SRS·SDD·STD만 필수·기본 작성이다", () => {
    const sdp = { code: "SDP", defaultTarget: true, standardizationRequired: false };
    const sps = { code: "SPS", defaultTarget: true, standardizationRequired: true };
    const srs = { code: "SRS", defaultTarget: true, standardizationRequired: true };
    expect(effectiveDocRule(sps, "STRICT")).toBe(sps);
    expect(effectiveDocRule(sdp, "FLEXIBLE")).toMatchObject({ defaultTarget: false, standardizationRequired: false });
    expect(effectiveDocRule(sps, "FLEXIBLE")).toMatchObject({ defaultTarget: false, standardizationRequired: false });
    expect(effectiveDocRule(srs, "FLEXIBLE")).toMatchObject({ defaultTarget: true, standardizationRequired: true });
  });

  it("사업 유형 목록과 수준별 문서 규칙을 내려준다", async () => {
    const pt = (await api.get("/document-types/program-types").expect(200)).body;
    expect(pt.flexibleRequiredDocs).toEqual(["SRS", "SDD", "STD"]);
    expect(pt.programTypes.find((t: { code: string }) => t.code === "SYSTEM_DEV").defaultLevel).toBe("STRICT");
    expect(pt.programTypes.find((t: { code: string }) => t.code === "CORE_TECH").defaultLevel).toBe("FLEXIBLE");

    const flex = (await api.get("/document-types?level=FLEXIBLE").expect(200)).body as { code: string; defaultTarget: boolean; standardizationRequired: boolean }[];
    expect(flex.filter((t) => t.standardizationRequired).map((t) => t.code).sort()).toEqual(["SDD", "SRS", "STD"]);
    expect(flex.filter((t) => t.defaultTarget).map((t) => t.code).sort()).toEqual(["SDD", "SRS", "STD"]);
    const strict = (await api.get("/document-types").expect(200)).body as { code: string; standardizationRequired: boolean }[];
    expect(strict.find((t) => t.code === "SPS")!.standardizationRequired).toBe(true);
    await api.get("/document-types?level=LOOSE").expect(422);
  });

  it("만들 때 유형의 기본 수준을 쓰고, 다르게 정하려면 사유가 필요하다", async () => {
    expect(await newProject()).toMatchObject({ programType: "SYSTEM_DEV", controlLevel: "STRICT", controlLevelReason: null, skippedMilestones: [] });
    expect(await newProject({ programType: "CORE_TECH" })).toMatchObject({ programType: "CORE_TECH", controlLevel: "FLEXIBLE" });
    await api.post("/projects", { name: uniq("유형"), programType: "CORE_TECH", controlLevel: "STRICT" }).expect(422);
    expect(await newProject({ programType: "CORE_TECH", controlLevel: "STRICT", controlLevelReason: "체계 탑재 예정" })).toMatchObject({ controlLevel: "STRICT", controlLevelReason: "체계 탑재 예정" });
    // 기본 수준과 같으면 사유를 남기지 않는다.
    expect(await newProject({ programType: "SYSTEM_DEV", controlLevel: "STRICT", controlLevelReason: "필요 없음" })).toMatchObject({ controlLevelReason: null });
    await api.post("/projects", { name: uniq("유형"), programType: "WHATEVER" }).expect(422);
  });

  it("만든 뒤에는 유형·수준을 바꿀 수 없고, 복제할 때 다시 고른다", async () => {
    const p = await newProject({ programType: "CORE_SW" });
    await api.patch(`/projects/${p.id}`, { programType: "SYSTEM_DEV", controlLevel: "STRICT" }).expect(422);
    expect((await api.get(`/projects/${p.id}`).expect(200)).body).toMatchObject({ programType: "CORE_SW", controlLevel: "FLEXIBLE" });

    const same = (await api.post(`/projects/${p.id}/clone`, { name: uniq("복제") }).expect(201)).body;
    expect(same).toMatchObject({ programType: "CORE_SW", controlLevel: "FLEXIBLE" });
    const changed = (await api.post(`/projects/${p.id}/clone`, { name: uniq("복제"), programType: "SYSTEM_DEV" }).expect(201)).body;
    expect(changed).toMatchObject({ programType: "SYSTEM_DEV", controlLevel: "STRICT", controlLevelReason: null });
    await api.post(`/projects/${p.id}/clone`, { name: uniq("복제"), controlLevel: "STRICT" }).expect(422);
  });

  it("열지 않는 검토회의는 유연 프로젝트에서만 정한다", async () => {
    const strict = await newProject();
    await api.patch(`/projects/${strict.id}`, { skippedMilestones: ["SFR"] }).expect(422);
    const flex = await newProject({ programType: "FUTURE_CHALLENGE" });
    expect((await api.patch(`/projects/${flex.id}`, { skippedMilestones: ["TRR", "SFR", "SFR"] }).expect(200)).body.skippedMilestones).toEqual(["TRR", "SFR"]);
    await api.patch(`/projects/${flex.id}`, { skippedMilestones: ["XYZ"] }).expect(422);
    expect((await api.patch(`/projects/${flex.id}`, { skippedMilestones: [] }).expect(200)).body.skippedMilestones).toEqual([]);
  });
});

describe("유연 프로젝트의 테일러링", () => {
  it("SRS·SDD·STD는 뺄 수 없고, 나머지(SDP·필수 규격화 대상 포함)는 사유 없이 뺄 수 있다", async () => {
    const p = await newProject({ programType: "CORE_TECH" });
    await api.put(`/projects/${p.id}/documents`, [
      { documentTypeCode: "SRS", status: "PLANNED" },
      { documentTypeCode: "SDD", status: "PLANNED" },
      { documentTypeCode: "STD", status: "PLANNED" },
      { documentTypeCode: "SDP", status: "TAILORED_OUT" },
      { documentTypeCode: "SPS", status: "TAILORED_OUT" },
      { documentTypeCode: "IDD", status: "TAILORED_OUT" },
    ]).expect(200);
    const res = await api.put(`/projects/${p.id}/documents`, [{ documentTypeCode: "STD", status: "TAILORED_OUT" }]).expect(409);
    expect(res.body.detail).toMatch(/필수 문서라 제외할 수 없습니다/);

    const summary = (await api.get(`/projects/${p.id}/tailoring-summary`).expect(200)).body as { code: string; category: string; applied: string }[];
    expect(summary.find((r) => r.code === "SRS")).toMatchObject({ category: "필수", applied: "작성" });
    expect(summary.find((r) => r.code === "SPS")).toMatchObject({ category: "선택", applied: "제외" });
  });

  it("엄격 프로젝트는 지금 규칙 그대로다(필수 규격화 대상은 뺄 수 없고 기본 작성 대상은 사유가 필요하다)", async () => {
    const p = await newProject();
    await api.put(`/projects/${p.id}/documents`, [{ documentTypeCode: "SPS", status: "TAILORED_OUT" }]).expect(409);
    await api.put(`/projects/${p.id}/documents`, [{ documentTypeCode: "SDP", status: "TAILORED_OUT" }]).expect(422);
  });

  it("작성 규칙 점검은 유연 프로젝트에서 SRS·SDD·STD가 빠졌을 때만 필수 문서 제외를 경고한다", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDD", { programType: "CORE_TECH" });
    await api.put(`/projects/${project.id}/documents`, [{ documentTypeCode: "SPS", status: "TAILORED_OUT" }]).expect(200);
    const checks = (await api.get(`/projects/${project.id}/documents/${doc.id}/checks`).expect(200)).body as { findings: { code: string }[] };
    expect(checks.findings.map((f) => f.code)).not.toContain("REQUIRED_DOC_EXCLUDED");
  });
});

describe("유연 프로젝트의 승인과 준비도", () => {
  async function approverClient(projectId: string) {
    const email = `${uniq("flex-approver")}@example.com`;
    const user = (await api.post("/users", { name: "승인자", email, role: "APPROVER", password: "pw12345678" }).expect(201)).body;
    await api.post(`/projects/${projectId}/members`, { userId: user.id }).expect(201);
    const login = await request(testServer).post("/api/v1/auth/login").send({ email, password: "pw12345678" }).expect(200);
    return (versionId: string, body: object) =>
      request(testServer).post(`/api/v1/document-versions/${versionId}/workflow`).set("Authorization", `Bearer ${login.body.accessToken}`).send(body);
  }

  it("점검 오류가 있으면 확인을 요구하고, 확인하면 관리자가 아니어도 승인된다", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDD", { programType: "CORE_TECH" });
    const version = (await api.post(`/documents/${doc.id}/versions`, { changeSummary: "신규 제정" }).expect(201)).body;
    const approve = await approverClient(project.id);
    const blocked = await approve(version.id, { toState: "APPROVED" }).expect(409);
    expect(blocked.body.detail).toMatch(/확인한 뒤 승인/);
    expect(blocked.body.errors.length).toBeGreaterThan(0);
    const ok = await approve(version.id, { toState: "APPROVED", acknowledgeChecks: true }).expect(201);
    expect(ok.body.state).toBe("APPROVED");
    expect(ok.body.comment).toMatch(/확인 후 승인\(유연 프로젝트\)/);
  });

  it("엄격 프로젝트는 확인 표시만으로 승인되지 않는다", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDD");
    const version = (await api.post(`/documents/${doc.id}/versions`, { changeSummary: "신규 제정" }).expect(201)).body;
    const approve = await approverClient(project.id);
    await approve(version.id, { toState: "APPROVED", acknowledgeChecks: true }).expect(409);
  });

  it("준비도: 유연이면 오류를 경고로 낮추고, 열지 않는 회의는 빠지며 그 회의의 발표자료도 없다", async () => {
    const strict = await newProject();
    const strictReady = (await api.get(`/projects/${strict.id}/milestone-readiness`).expect(200)).body;
    expect(strictReady.controlLevel).toBe("STRICT");
    expect(strictReady.milestones.some((m: { status: string }) => m.status === "blocked")).toBe(true);

    const flex = await newProject({ programType: "BASIC_RESEARCH" });
    await api.patch(`/projects/${flex.id}`, { skippedMilestones: ["SRR", "SFR"] }).expect(200);
    const ready = (await api.get(`/projects/${flex.id}/milestone-readiness`).expect(200)).body as {
      controlLevel: string; skipped: string[]; milestones: { code: string; status: string; findings: { severity: string }[] }[];
    };
    expect(ready.controlLevel).toBe("FLEXIBLE");
    expect(ready.skipped).toEqual(["SRR", "SFR"]);
    expect(ready.milestones.map((m) => m.code)).toEqual(["SSR", "PDR", "CDR", "TRR"]);
    expect(ready.milestones.some((m) => m.status === "blocked")).toBe(false);
    expect(ready.milestones.flatMap((m) => m.findings).every((f) => f.severity === "warning")).toBe(true);
    await api.get(`/projects/${flex.id}/milestones/SRR/slides`).expect(404);
  });
});
