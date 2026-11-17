import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { testServer } from "./server";
import { pool } from "../src/db";
import { CHROME_PATH } from "../src/services/chrome";
import { createValidationProject, DEMO_PROJECT_NAME, DRAFT_DEMO_DOCS, DEMO_USER_PASSWORD, DEMO_USERS, DemoApi, fillPlaceholders } from "../src/demo/validationProject";
import { loginClient } from "./helpers";

describe("양식 예시 채우기 (순수 함수)", () => {
  it("자리표시자를 맥락 값으로 바꾸고, 숫자 대괄호·마크다운 링크는 그대로 둔다", () => {
    expect(fillPlaceholders("버전 [Ver x.y], 일자 [YYYY.MM.DD], 제조사 [제조사]")).toBe("버전 Ver 1.0, 일자 2026.03.02, 제조사 (주)가상전자");
    expect(fillPlaceholders("참고문헌 [1] 과 [링크](http://x)")).toBe("참고문헌 [1] 과 [링크](http://x)");
    expect(fillPlaceholders("처음 보는 [알수없는항목]")).toBe("처음 보는 알수없는항목"); // 모르면 대괄호만 벗긴다
    expect(fillPlaceholders("[CSC-01 명칭]")).toBe("표적 융합 CSC");
  });
});

describe.skipIf(!CHROME_PATH)("산출물 검증용 샘플 프로젝트", () => {
  let result: Awaited<ReturnType<typeof createValidationProject>>;
  let api: Awaited<ReturnType<typeof loginClient>>;
  let demoApi: DemoApi;

  beforeAll(async () => {
    api = await loginClient();
    const wrap = (r: request.Test) => r.then((res) => {
      if (res.status >= 400) throw new Error(`${res.req.method} ${res.req.path} → ${res.status} ${JSON.stringify(res.body)}`);
      return res.body;
    });
    demoApi = {
      get: (p) => wrap(api.get(p)),
      post: (p, b) => wrap(api.post(p, b)),
      put: (p, b) => wrap(api.put(p, b)),
      delete: (p) => wrap(api.delete(p)),
      upload: (p, filename, data, mime) => wrap(request(testServer).post(`/api/v1${p}`).set("Authorization", `Bearer ${api.token}`).attach("file", data, { filename, contentType: mime })),
    };
    result = await createValidationProject(demoApi);
  }, 600_000);

  it("CSCI 3 × CSC 3 × CSU 3 구성과 장비 계층이 만들어진다", async () => {
    const { projectId } = result;
    const devices = (await api.get(`/projects/${projectId}/devices`).expect(200)).body as { id: string; parentDeviceId: string | null }[];
    expect(devices).toHaveLength(3);
    expect(devices.filter((d) => d.parentDeviceId).length).toBe(2);
    const counts = (await pool.query(`SELECT level, COUNT(*) AS n FROM software_units su JOIN devices d ON d.id = su.device_id WHERE d.project_id = $1 GROUP BY level`, [projectId])).rows;
    const byLevel = Object.fromEntries(counts.map((r: { level: string; n: string }) => [r.level, Number(r.n)]));
    expect(byLevel).toEqual({ CSC: 9, CSU: 27 });
    for (const d of devices) {
      const units = (await api.get(`/projects/${projectId}/devices/${d.id}/units`).expect(200)).body as { level: string; parentUnitId: string | null }[];
      expect(units.filter((u) => u.level === "CSC")).toHaveLength(3);
      const cscs = units.filter((u) => u.level === "CSC");
      for (const c of cscs) expect(units.filter((u) => u.parentUnitId && u.level === "CSU" && u.parentUnitId === (c as unknown as { id: string }).id)).toHaveLength(3);
    }
  });

  it("기술문서 22종 + CSCI별 SDD·SRS가 작성 대상이다. 개별 서식이 있는 문서는 확정·서명, 표준 목차만 있는 새 문서는 작성 중(미확정)이다", async () => {
    const docs = (await api.get(`/projects/${result.projectId}/documents`).expect(200)).body as { id: string; documentTypeCode: string; deviceId: string | null; status: string }[];
    const types = (await api.get("/document-types").expect(200)).body as { code: string }[];
    expect(types).toHaveLength(22);
    expect(new Set(docs.map((d) => d.documentTypeCode))).toEqual(new Set(types.map((t) => t.code)));
    expect(docs.filter((d) => d.deviceId)).toHaveLength(6);
    expect(docs).toHaveLength(28);
    expect(docs.every((d) => d.status !== "TAILORED_OUT")).toBe(true);
    for (const d of docs) {
      const versions = (await api.get(`/documents/${d.id}/versions`).expect(200)).body as { id: string }[];
      if (DRAFT_DEMO_DOCS.includes(d.documentTypeCode)) {
        expect(versions, d.documentTypeCode).toHaveLength(0); // 확정하지 않았지만 미리보기·내보내기는 된다(draftExport.test)
        continue;
      }
      expect(versions.length, d.documentTypeCode).toBeGreaterThan(0);
      const signers = (await api.get(`/document-versions/${versions[0].id}/signers`).expect(200)).body as { signedDate: string | null; name: string; org: string; dept: string; title: string; role: string }[];
      expect(signers.length).toBe(4);
      expect(signers.every((s) => s.signedDate)).toBe(true);
      // 서명자는 데모 사용자의 프로필(소속·부서·직책/직급)이다
      const approver = signers.find((s) => s.role === "APPROVER")!;
      expect(approver).toMatchObject({ name: "박승인", org: "방위사업청", dept: "사업관리팀", title: "팀장" });
    }
  });

  it("작성 중인 새 문서도 확정 없이 HTML 미리보기가 되고 데모 문구가 들어 있다", async () => {
    const docs = (await api.get(`/projects/${result.projectId}/documents`).expect(200)).body as { id: string; documentTypeCode: string }[];
    const ssrs = docs.find((d) => d.documentTypeCode === "SSRS")!;
    const html = (await api.get(`/documents/${ssrs.id}/preview`).expect(200)).text;
    expect(html).toContain("체계요구사항명세서");
    expect(html).toContain("데모 문구");
  });

  it("남은 [자리표시자]가 본문·표에 없고, 자동 생성 구조도가 들어 있다", async () => {
    const docs = (await api.get(`/projects/${result.projectId}/documents`).expect(200)).body as { id: string; documentTypeCode: string }[];
    const leftovers: string[] = [];
    let generated = 0;
    for (const d of docs) {
      const detail = (await api.get(`/projects/${result.projectId}/documents/${d.id}`).expect(200)).body as { sections: { chapterNo: string; blocks: { blockType: string; latestRevision: { payload: Record<string, any> } | null }[] }[] };
      for (const s of detail.sections) for (const b of s.blocks) {
        const p = b.latestRevision?.payload;
        if (!p) continue;
        if (p.generator) generated += 1;
        // 요구사항 자료에서 만든 표의 [제목]·[요구사항 : …]·[설계결정사항]은 양식의 표기이지 자리표시자가 아니다.
        if (p.generator && /^(req-|test-|usecase-)/.test(String(p.generator.kind))) continue;
        const text = typeof p.markdown === "string" ? p.markdown : Array.isArray(p.rows) ? JSON.stringify([p.columns, p.rows]) : "";
        const bad = text.match(/\[[^\]\d"][^\]]*\]/g)?.filter((m) => !m.includes('","'));
        if (bad?.length) leftovers.push(`${d.documentTypeCode} ${s.chapterNo}: ${bad[0]}`);
        if (/\{\{/.test(text)) leftovers.push(`${d.documentTypeCode} ${s.chapterNo}: {{`);
      }
    }
    expect(leftovers.slice(0, 5)).toEqual([]);
    expect(generated).toBeGreaterThan(10);
  });

  it("추적성: 요구사항·설계·시험이 연결되고, 일부러 남긴 갭이 있다", async () => {
    const matrix = (await api.get(`/projects/${result.projectId}/traceability-matrix`).expect(200)).body as { requirement: { id: string }; hasCoverageGap: boolean }[];
    expect(matrix).toHaveLength(15); // 체계 요구사항 4 + SW 요구사항 11
    // 갭 시연용으로 연결을 비워 둔 요구사항(기타 요구사항)은 통신 중계 장치(RLY) 직속이라 R-RLY-ETR-001이다.
    // 체계 요구사항은 SW 요구사항에 할당되면 갭이 아니다. 하드웨어에만 해당하는 "체계 포장"만 남는다.
    const gapIds = matrix.filter((r) => r.hasCoverageGap).map((r) => r.requirement.id);
    expect(gapIds).toHaveLength(2);
    expect(gapIds).toContain("R-RLY-ETR-001");
    // 요구사항 연계 자료: 제목·설계 결정사항, 시험 절차와 결과에서 정해진 상태, Use Case
    const reqs = (await api.get(`/projects/${result.projectId}/requirements`).expect(200)).body as { title: string | null; designOverview: string | null; useCaseIds: string[] }[];
    expect(reqs.every((r) => r.title)).toBe(true);
    expect(reqs.filter((r) => r.designOverview).length).toBe(9);
    expect(reqs.filter((r) => r.useCaseIds.length > 0).length).toBe(3);
    const tests = (await api.get(`/projects/${result.projectId}/test-cases`).expect(200)).body as { status: string; spec: { steps: unknown[] } }[];
    expect(tests.every((t) => t.spec.steps.length === 3)).toBe(true);
    expect(tests.map((t) => t.status).sort()).toEqual(["BLOCKED", "FAIL", "NOT_STARTED", "NOT_STARTED", "PASS", "PASS", "PASS", "PASS", "PASS"]);
    expect((await api.get(`/projects/${result.projectId}/use-cases`).expect(200)).body).toHaveLength(2);
  });

  it("요구사항 공학: 체계 요구사항·검증 방법·검토회의 일정·SSR 기준선이 있어 준비도와 비교를 시연할 수 있다", async () => {
    const pid = result.projectId;
    const reqs = (await api.get(`/projects/${pid}/requirements`).expect(200)).body as { id: string; title: string; deviceId: string | null; verificationMethods: string[]; parentRequirementIds: string[]; allocatedUnitIds: string[] }[];
    const system = reqs.filter((r) => !r.deviceId);
    expect(system.map((r) => r.title).sort()).toEqual(["위협 대응 지원", "자료 보호", "체계 포장", "표적 탐지·추적"].sort());
    expect(system.every((r) => r.verificationMethods.length > 0)).toBe(true);
    const software = reqs.filter((r) => r.deviceId);
    expect(software.every((r) => r.parentRequirementIds.length === 1)).toBe(true);
    expect(software.filter((r) => r.allocatedUnitIds.length > 0)).toHaveLength(10); // 기타 요구사항만 할당 없음
    const ms = (await api.get(`/projects/${pid}/milestone-readiness`).expect(200)).body.milestones as { code: string; status: string; date: string | null }[];
    expect(Object.fromEntries(ms.map((m) => [m.code, m.date]))).toMatchObject({ SRR: "2026-03-27", SSR: "2026-04-28", PDR: "2026-05-29", CDR: "2026-06-25", TRR: "2026-09-25", SFR: null });
    expect(ms.find((m) => m.code === "SRR")!.status).toBe("ready");
    expect(ms.find((m) => m.code === "SFR")!.status).toBe("warnings"); // 체계 포장은 하드웨어에만 해당
    expect(ms.find((m) => m.code === "SSR")!.status).toBe("blocked"); // 기타 요구사항의 검증 방법을 일부러 비워 둠
    const baselines = (await api.get(`/projects/${pid}/requirement-baselines`).expect(200)).body as { id: string; milestone: string }[];
    expect(baselines.map((b) => b.milestone)).toEqual(["SSR"]);
    const diff = (await api.get(`/projects/${pid}/requirement-baselines/${baselines[0].id}/diff`).expect(200)).body as { summary: { changed: number; added: number } };
    expect(diff.summary.changed).toBeGreaterThan(0); // SSR 이후 설계 할당·시험 연결이 더해졌다
    // SSRS 4장(만족여부 판단 방법) 표가 채워진다
    const docs = (await api.get(`/projects/${pid}/documents`).expect(200)).body as { id: string; documentTypeCode: string }[];
    const ssrs = (await api.get(`/projects/${pid}/documents/${docs.find((d) => d.documentTypeCode === "SSRS")!.id}`).expect(200)).body as { sections: { chapterNo: string; blocks: { latestRevision: { payload: { rows?: string[][]; generator?: { kind: string } } } | null }[] }[] };
    const verify = ssrs.sections.find((s) => s.chapterNo === "4")!.blocks.find((b) => b.latestRevision?.payload.generator?.kind === "req-verify")!.latestRevision!.payload.rows!;
    expect(verify).toHaveLength(4);
    expect(verify.find((r) => r[1] === "표적 탐지·추적")![2]).toBe("데모, 시험");
  });

  it("식별자는 규칙대로 자동 부여되어 있다: CSCI 약어, CSC=백자리·CSU=일자리, 요구사항은 담당 CSC 구간", async () => {
    const check = (await api.get(`/projects/${result.projectId}/identifiers/check`).expect(200)).body as { total: number; violations: unknown[]; duplicateDeviceCodes: unknown[] };
    expect(check.violations).toEqual([]);
    expect(check.duplicateDeviceCodes).toEqual([]);
    expect(check.total).toBeGreaterThan(50);
    const designs = (await api.get(`/projects/${result.projectId}/design-items`).expect(200)).body as { id: string }[];
    for (const id of ["D-SRV-SFR-100", "D-SRV-SFR-101", "D-SRV-SFR-103", "D-SRV-SFR-200", "D-CON-SFR-100", "D-RLY-SFR-303"]) expect(designs.map((d) => d.id), id).toContain(id);
    const reqs = (await api.get(`/projects/${result.projectId}/requirements`).expect(200)).body as { id: string; softwareUnitId: string | null; deviceId: string | null }[];
    expect(reqs.find((r) => r.id === "R-SRV-SFR-101")).toBeTruthy(); // 표적 융합 CSC(백자리 1)의 첫 요구사항
    const summary = (await api.get(`/projects/${result.projectId}/traceability-summary`).expect(200)).body as { code: string; requirements: number; gaps: number }[];
    expect(summary.map((r) => r.code)).toEqual(["VCS", "SRV", "CON", "RLY"]);
    expect(summary.reduce((n, r) => n + r.requirements, 0)).toBe(15);
  });

  it("개념도·용어집이 공유 블록으로 SDP·다른 문서에 연결되고, 표지 정보가 채워진다", async () => {
    const docs = (await api.get(`/projects/${result.projectId}/documents`).expect(200)).body as { id: string; documentTypeCode: string }[];
    const sdp = docs.find((d) => d.documentTypeCode === "SDP")!;
    const detail = (await api.get(`/projects/${result.projectId}/documents/${sdp.id}`).expect(200)).body as { sections: { chapterNo: string; title: string; blocks: { blockType: string; scope: string }[] }[] };
    expect(detail.sections.find((s) => s.chapterNo === "1.2")!.blocks.some((b) => b.blockType === "IMAGE" && b.scope === "SHARED")).toBe(true);
    expect(detail.sections.find((s) => /용어\/약어/.test(s.title))!.blocks.some((b) => b.scope === "SHARED" && b.blockType === "TABLE")).toBe(true);
    const project = (await api.get(`/projects/${result.projectId}`).expect(200)).body;
    expect(project).toMatchObject({ name: DEMO_PROJECT_NAME, modelNo: "VCS-100" });
  });

  it("역할별 데모 사용자가 참여자로 등록되고, 해당 역할의 권한대로 동작한다", async () => {
    expect(result.members).toBe(DEMO_USERS.length + 1); // 데모 사용자 + 만든 관리자
    const members = (await api.get(`/projects/${result.projectId}/members`).expect(200)).body as { email: string; defaultRole: string; isOwner: boolean; affiliation: string | null }[];
    for (const u of DEMO_USERS) expect(members.find((m) => m.email === u.email), u.email).toMatchObject({ defaultRole: u.role, affiliation: u.affiliation, isOwner: false });
    const login = async (email: string) => (await request(testServer).post("/api/v1/auth/login").send({ email, password: DEMO_USER_PASSWORD }).expect(200)).body.accessToken as string;
    const get = (token: string, path: string) => request(testServer).get(`/api/v1${path}`).set("Authorization", `Bearer ${token}`);
    const requester = await login("demo.requester@example.com");
    await get(requester, `/projects/${result.projectId}/access`).expect(200).then((r) => expect(r.body.capabilities).toEqual(["READ", "CR_CREATE"]));
    const author = await login("demo.author@example.com");
    await get(author, `/projects/${result.projectId}/access`).expect(200).then((r) => expect(r.body.capabilities).toContain("EDIT"));
    // 같은 사용자는 다시 만들지 않고 재사용한다(다시 실행해도 409가 나지 않는다)
    expect((await get(author, "/auth/me").expect(200)).body).toMatchObject({ name: "김작성", jobTitle: "책임연구원" });
  });

  it("다시 실행하면 같은 이름의 프로젝트를 지우고 새로 만든다(중복 없음, 데모 사용자는 재사용)", async () => {
    const before = (await api.get("/projects").expect(200)).body as { name: string }[];
    expect(before.filter((p) => p.name === DEMO_PROJECT_NAME)).toHaveLength(1);
    const again = await createValidationProject(demoApi, { confirmVersions: false });
    expect(again.createdUsers).toBe(0); // 이미 있는 데모 사용자는 다시 만들지 않는다
    expect(again.projectId).not.toBe(result.projectId);
    const after = (await api.get("/projects").expect(200)).body as { name: string }[];
    expect(after.filter((p) => p.name === DEMO_PROJECT_NAME)).toHaveLength(1);
  });
});
