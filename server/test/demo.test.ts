import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { testServer } from "./server";
import { pool } from "../src/db";
import { CHROME_PATH } from "../src/services/chrome";
import { createValidationProject, DEMO_PROJECT_NAME, DEMO_USER_PASSWORD, DEMO_USERS, DemoApi, fillPlaceholders } from "../src/demo/validationProject";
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

  it("모든 산출물 11종 + CSCI별 SDD·SRS가 작성 대상이고 버전이 확정·서명되어 있다", async () => {
    const docs = (await api.get(`/projects/${result.projectId}/documents`).expect(200)).body as { id: string; documentTypeCode: string; deviceId: string | null; status: string }[];
    expect(new Set(docs.map((d) => d.documentTypeCode))).toEqual(new Set(["SDP", "SRS", "SDD", "IDD", "DBDD", "STD", "SIP", "SIG", "SVD", "SPS", "SCS"]));
    expect(docs.filter((d) => d.deviceId)).toHaveLength(6);
    expect(docs.every((d) => d.status !== "TAILORED_OUT")).toBe(true);
    for (const d of docs) {
      const versions = (await api.get(`/documents/${d.id}/versions`).expect(200)).body as { id: string }[];
      expect(versions.length, d.documentTypeCode).toBeGreaterThan(0);
      const signers = (await api.get(`/document-versions/${versions[0].id}/signers`).expect(200)).body as { signedDate: string | null; name: string; org: string; dept: string; title: string; role: string }[];
      expect(signers.length).toBe(4);
      expect(signers.every((s) => s.signedDate)).toBe(true);
      // 서명자는 데모 사용자의 프로필(소속·부서·직책/직급)이다
      const approver = signers.find((s) => s.role === "APPROVER")!;
      expect(approver).toMatchObject({ name: "박승인", org: "방위사업청", dept: "사업관리팀", title: "팀장" });
    }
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
    expect(matrix).toHaveLength(11);
    expect(matrix.filter((r) => r.hasCoverageGap).map((r) => r.requirement.id)).toEqual(["R-VCS-ETR-001"]);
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
