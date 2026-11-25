import { beforeAll, describe, expect, it } from "vitest";
import { Api, loginClient, OVERRIDE_APPROVAL, uniq } from "./helpers";

// 형상관리 2단계: 변경요청 상태 흐름(services/changeRequests.ts), 기준선(services/configBaselines.ts),
// 엄격 프로젝트에서 기준선 문서의 새 버전은 승인된 변경요청이 근거여야 하고, 대상 문서가 모두 확정되면 변경요청이 '반영'이 된다.
let api: Api;
beforeAll(async () => {
  api = await loginClient();
});

/** SRS·SDD를 고른 프로젝트. 두 문서 모두 승인된 Ver 1.0과 개발 기준선이 있다. */
async function baselinedProject(fields: Record<string, string> = {}) {
  const project = (await api.post("/projects", { name: uniq("형상"), ...fields }).expect(201)).body;
  await api.put(`/projects/${project.id}/documents`, [
    { documentTypeCode: "SRS", status: "PLANNED" },
    { documentTypeCode: "SDD", status: "PLANNED" },
  ]).expect(200);
  const docs = (await api.get(`/projects/${project.id}/documents`).expect(200)).body as { id: string; documentTypeCode: string }[];
  const srs = docs.find((d) => d.documentTypeCode === "SRS")!.id;
  const sdd = docs.find((d) => d.documentTypeCode === "SDD")!.id;
  for (const id of [srs, sdd]) {
    const v = (await api.post(`/documents/${id}/versions`, { changeSummary: "신규 제정" }).expect(201)).body;
    // 엄격은 관리자 예외 승인 사유, 유연은 오류 확인 표시로 승인된다
    await api.post(`/document-versions/${v.id}/workflow`, { ...OVERRIDE_APPROVAL, acknowledgeChecks: true }).expect(201);
  }
  await api.post(`/projects/${project.id}/baselines`, { baselineType: "DEVELOPMENT" }).expect(201);
  return { project, srs, sdd };
}

const newCr = async (projectId: string, title = "표적 정보 갱신 주기 변경") =>
  (await api.post(`/projects/${projectId}/change-requests`, { controlClass: "CLASS2_TECHNICAL", priority: "NORMAL", title }).expect(201)).body as { crNo: string; status: string };

/** 사전검토를 거쳐 결정까지 */
async function decide(crNo: string, decision: "APPROVED" | "CONDITIONAL" | "REJECTED" = "APPROVED") {
  await api.post(`/change-requests/${crNo}/transitions`, { toStatus: "UNDER_REVIEW" }).expect(201);
  await api.post(`/change-requests/${crNo}/decisions`, { decision, meetingDate: "2026-11-25" }).expect(201);
}

describe("변경요청 상태 흐름", () => {
  it("요청 → 사전검토 → (보완 요구로 요청) → 사전검토 → 결정, 이력이 남고 결정 뒤에는 내용을 고칠 수 없다", async () => {
    const { project, sdd } = await baselinedProject();
    const cr = await newCr(project.id);
    expect(cr.crNo).toMatch(/^CR-\d{4}-\d{4}-\d{3}$/);
    expect(cr.status).toBe("REQUESTED");
    const second = await newCr(project.id, "둘째");
    expect(Number(second.crNo.slice(-3))).toBeGreaterThan(Number(cr.crNo.slice(-3)));

    // 사전검토 없이 결정할 수 없고, 요청에서 요청으로는 못 간다
    await api.post(`/change-requests/${cr.crNo}/decisions`, { decision: "APPROVED" }).expect(409);
    await api.post(`/change-requests/${cr.crNo}/transitions`, { toStatus: "REQUESTED" }).expect(409);
    await api.post(`/change-requests/${cr.crNo}/transitions`, { toStatus: "UNDER_REVIEW" }).expect(201);
    await api.post(`/change-requests/${cr.crNo}/transitions`, { toStatus: "REQUESTED" }).expect(422); // 보완 요구는 사유 필수
    await api.post(`/change-requests/${cr.crNo}/transitions`, { toStatus: "REQUESTED", comment: "영향 분석 보완" }).expect(201);

    const item = (await api.post(`/change-requests/${cr.crNo}/detail-items`, { targetDocumentId: sdd, sectionRef: "3.2", beforeContent: "1초", afterContent: "0.5초" }).expect(201)).body;
    expect(item).toMatchObject({ documentTypeCode: "SDD", sectionRef: "3.2" });
    const extra = (await api.post(`/change-requests/${cr.crNo}/detail-items`, { targetDocumentId: sdd, sectionRef: "4.1" }).expect(201)).body;
    await api.delete(`/change-requests/${cr.crNo}/detail-items/${extra.id}`).expect(204);
    await api.put(`/change-requests/${cr.crNo}/impact-analysis`, { performanceImpact: "없음", conclusion: "승인 건의" }).expect(200);

    await decide(cr.crNo, "CONDITIONAL");
    await api.post(`/change-requests/${cr.crNo}/decisions`, { decision: "REJECTED" }).expect(409); // 결정은 한 번
    await api.post(`/change-requests/${cr.crNo}/detail-items`, { targetDocumentId: sdd }).expect(409);
    await api.put(`/change-requests/${cr.crNo}/impact-analysis`, { conclusion: "바꿈" }).expect(409);
    await api.delete(`/change-requests/${cr.crNo}/detail-items/${item.id}`).expect(409);

    const detail = (await api.get(`/change-requests/${cr.crNo}`).expect(200)).body;
    expect(detail.status).toBe("CONDITIONAL");
    expect(detail.events.map((e: { toStatus: string }) => e.toStatus)).toEqual(["REQUESTED", "UNDER_REVIEW", "REQUESTED", "UNDER_REVIEW", "CONDITIONAL"]);
    expect(detail.events[2].comment).toBe("영향 분석 보완");
    expect(detail.detailItems).toHaveLength(1);
    expect(detail.impactAnalysis.conclusion).toBe("승인 건의");
    expect(detail.decisions).toHaveLength(1);
  });
});

describe("엄격 프로젝트: 기준선 문서의 새 버전", () => {
  it("승인된 변경요청(이 문서 대상)이 있어야 확정되고, 대상 문서가 모두 확정되면 변경요청이 반영된다", async () => {
    const { project, srs, sdd } = await baselinedProject();
    const control = (await api.get(`/documents/${sdd}/change-control`).expect(200)).body;
    expect(control).toMatchObject({ controlLevel: "STRICT", baselined: true, required: true, candidates: [] });

    // 근거 없이, 승인 전 변경요청으로, 이 문서를 대상으로 하지 않는 변경요청으로는 확정되지 않는다
    const cr = await newCr(project.id);
    await api.post(`/change-requests/${cr.crNo}/detail-items`, { targetDocumentId: srs, sectionRef: "3.2" }).expect(201);
    await api.post(`/change-requests/${cr.crNo}/detail-items`, { targetDocumentId: sdd, sectionRef: "4.1" }).expect(201);
    const other = await newCr(project.id, "SRS만");
    await api.post(`/change-requests/${other.crNo}/detail-items`, { targetDocumentId: srs }).expect(201);
    await decide(other.crNo);

    expect((await api.post(`/documents/${sdd}/versions`, { changeSummary: "개정" }).expect(409)).body.detail).toMatch(/형상 기준선에 든 문서/);
    await api.post(`/documents/${sdd}/versions`, { changeSummary: "개정", changeRequestNos: [cr.crNo] }).expect(422);
    await api.post(`/documents/${sdd}/versions`, { changeSummary: "개정", changeRequestNos: [other.crNo] }).expect(409);
    await api.post(`/documents/${sdd}/versions`, { changeSummary: "개정", changeRequestNos: ["CR-0000-0000-999"] }).expect(422);

    await decide(cr.crNo);
    const candidates = (await api.get(`/documents/${sdd}/change-control`).expect(200)).body.candidates as { crNo: string; targetsDocument: boolean }[];
    expect(candidates.find((c) => c.crNo === cr.crNo)!.targetsDocument).toBe(true);
    expect(candidates.find((c) => c.crNo === other.crNo)!.targetsDocument).toBe(false);

    const v = (await api.post(`/documents/${sdd}/versions`, { changeSummary: "개정", relatedBasis: "CDR 조치", changeRequestNos: [cr.crNo] }).expect(201)).body;
    expect(v).toMatchObject({ versionNo: "Ver 1.1", relatedBasis: `${cr.crNo} / CDR 조치` });
    // SRS가 아직이라 반영 전
    expect((await api.get(`/change-requests/${cr.crNo}`).expect(200)).body.status).toBe("APPROVED");

    await api.post(`/documents/${srs}/versions`, { changeSummary: "개정", changeRequestNos: [cr.crNo, other.crNo] }).expect(201);
    const done = (await api.get(`/change-requests/${cr.crNo}`).expect(200)).body;
    expect(done.status).toBe("REFLECTED");
    expect(done.versions.map((x: { documentTypeCode: string }) => x.documentTypeCode).sort()).toEqual(["SDD", "SRS"]);
    expect(done.events.at(-1)).toMatchObject({ fromStatus: "APPROVED", toStatus: "REFLECTED" });
    // other는 대상(SRS)이 확정돼 반영
    expect((await api.get(`/change-requests/${other.crNo}`).expect(200)).body.status).toBe("REFLECTED");
  });

  it("기준선에 들지 않은 문서는 변경요청 없이 확정된다", async () => {
    const project = (await api.post("/projects", { name: uniq("형상") }).expect(201)).body;
    await api.put(`/projects/${project.id}/documents`, [{ documentTypeCode: "STD", status: "PLANNED" }]).expect(200);
    const std = ((await api.get(`/projects/${project.id}/documents`).expect(200)).body as { id: string; documentTypeCode: string }[]).find((d) => d.documentTypeCode === "STD")!.id;
    expect((await api.get(`/documents/${std}/change-control`).expect(200)).body).toMatchObject({ baselined: false, required: false });
    await api.post(`/documents/${std}/versions`, { changeSummary: "신규" }).expect(201);
    await api.post(`/documents/${std}/versions`, { changeSummary: "개정" }).expect(201);
  });
});

describe("유연 프로젝트: 기준선 문서의 새 버전", () => {
  it("변경요청 없이 확정되고, 근거로 든 변경요청은 기록으로 남아 반영된다", async () => {
    const { project, sdd } = await baselinedProject({ programType: "CORE_TECH" });
    expect((await api.get(`/documents/${sdd}/change-control`).expect(200)).body).toMatchObject({ controlLevel: "FLEXIBLE", baselined: true, required: false });
    await api.post(`/documents/${sdd}/versions`, { changeSummary: "개정" }).expect(201);

    const cr = await newCr(project.id);
    await api.post(`/documents/${sdd}/versions`, { changeSummary: "개정", changeRequestNos: [cr.crNo] }).expect(422); // 승인 전은 근거가 될 수 없다
    await decide(cr.crNo);
    await api.post(`/documents/${sdd}/versions`, { changeSummary: "개정", changeRequestNos: [cr.crNo] }).expect(201);
    expect((await api.get(`/change-requests/${cr.crNo}`).expect(200)).body.status).toBe("REFLECTED"); // 세부내역이 없으면 근거로 든 버전이 있으면 반영
  });
});
