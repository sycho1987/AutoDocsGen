import { beforeAll, describe, expect, it } from "vitest";
import { Api, createProjectWithDoc, loginClient, uniq } from "./helpers";

// 요구사항·설계·시험 식별자의 수정(식별자 변경 포함)·삭제와 추적 연결 목록·수정.
describe("추적성 관리", () => {
  let api: Api;
  let pid: string;
  let r1: string, r2: string, d1: string, d2: string, t1: string;
  let linkId: string;

  beforeAll(async () => {
    api = await loginClient();
    pid = (await createProjectWithDoc(api, "SRS", { name: "추적성관리체계" })).project.id;
    r1 = uniq("R-A");
    r2 = uniq("R-B");
    d1 = uniq("D-A");
    d2 = uniq("D-B");
    t1 = uniq("T-A");
    await api.post(`/projects/${pid}/requirements`, { id: r1, category: "SFR", description: "첫 요구사항" }).expect(201);
    await api.post(`/projects/${pid}/requirements`, { id: r2, category: "SSR", parentRequirementId: r1 }).expect(201);
    await api.post(`/projects/${pid}/design-items`, { id: d1, type: "STRUCTURE" }).expect(201);
    await api.post(`/projects/${pid}/design-items`, { id: d2, type: "INTERFACE" }).expect(201);
    const test = (await api.post(`/projects/${pid}/test-cases`, { id: t1, status: "PASS" }).expect(201)).body;
    expect(test.status).toBe("PASS"); // 시험 상태(절차별 결과가 없으면 보낸 값 그대로)
    linkId = (await api.post("/traceability-links", { requirementId: r1, designId: d1, testId: t1 }).expect(201)).body.id;
  });

  it("요구사항 이름·종류·상위를 고치고, 식별자를 바꾸면 연결·하위 요구사항이 따라간다", async () => {
    const ok = (await api.patch(`/projects/${pid}/requirements/${r1}`, { category: "IDR", description: "고친 이름" }).expect(200)).body;
    expect(ok).toMatchObject({ id: r1, category: "IDR", description: "고친 이름" });

    const renamed = uniq("R-NEW");
    const res = (await api.patch(`/projects/${pid}/requirements/${r1}`, { id: renamed }).expect(200)).body;
    expect(res.id).toBe(renamed);
    expect(res.description).toBe("고친 이름");
    const list = (await api.get(`/projects/${pid}/requirements`).expect(200)).body as { id: string; parentRequirementId: string | null }[];
    expect(list.some((r) => r.id === r1)).toBe(false);
    expect(list.find((r) => r.id === r2)!.parentRequirementId).toBe(renamed); // 하위 요구사항의 상위가 따라감
    const links = (await api.get(`/projects/${pid}/traceability-links`).expect(200)).body as { requirementId: string }[];
    expect(links.map((l) => l.requirementId)).toContain(renamed); // 연결도 따라감
    r1 = renamed;
  });

  it("이미 있는 식별자·자기 자신을 상위로 지정하는 것은 거절한다", async () => {
    await api.patch(`/projects/${pid}/requirements/${r1}`, { id: r2 }).expect(409);
    await api.patch(`/projects/${pid}/requirements/${r1}`, { parentRequirementId: r1 }).expect(422);
    await api.patch(`/projects/${pid}/requirements/없는식별자`, { category: "SFR" }).expect(404);
  });

  it("설계·시험 식별자 이름을 바꾸면 연결이 따라간다", async () => {
    const nd = uniq("D-NEW");
    await api.patch(`/projects/${pid}/design-items/${d1}`, { id: nd, type: "DATABASE" }).expect(200);
    const nt = uniq("T-NEW");
    await api.patch(`/projects/${pid}/test-cases/${t1}`, { id: nt }).expect(200);
    const links = (await api.get(`/projects/${pid}/traceability-links`).expect(200)).body as { designId: string; testId: string }[];
    expect(links.some((l) => l.designId === nd && l.testId === nt)).toBe(true);
    d1 = nd;
    t1 = nt;
  });

  it("추적 연결을 목록으로 보고 수정한다", async () => {
    const res = (await api.patch(`/traceability-links/${linkId}`, { designId: d2, testId: null }).expect(200)).body;
    expect(res).toMatchObject({ designId: d2, testId: null, requirementId: r1 });
    await api.patch(`/traceability-links/${linkId}`, { designId: "다른프로젝트의것" }).expect(422);
    await api.patch(`/traceability-links/00000000-0000-0000-0000-000000000000`, { designId: d2 }).expect(404);
  });

  it("삭제: 연결이 있으면 영향을 알리고(409) 확인하면 지운다", async () => {
    await api.delete(`/projects/${pid}/design-items/${d2}`).expect(409);
    await api.delete(`/projects/${pid}/design-items/${d2}?confirm=true`).expect(204);
    const link = ((await api.get(`/projects/${pid}/traceability-links`).expect(200)).body as { id: string; designId: string | null }[]).find((l) => l.id === linkId)!;
    expect(link.designId).toBeNull(); // 연결은 남고 설계만 비워진다
    await api.delete(`/projects/${pid}/test-cases/${t1}`).expect(204); // 연결이 없으면 바로 삭제
    await api.delete(`/projects/${pid}/requirements/${r1}`).expect(409);
    await api.delete(`/projects/${pid}/requirements/${r1}?confirm=true`).expect(204);
    const left = ((await api.get(`/projects/${pid}/traceability-links`).expect(200)).body as unknown[]).length;
    expect(left).toBe(0); // 요구사항을 지우면 그 연결도 함께 지워진다
  });
});
