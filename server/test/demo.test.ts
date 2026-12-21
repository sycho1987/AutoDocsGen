import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { testServer } from "./server";
import { pool } from "../src/db";
import { CHROME_PATH } from "../src/services/chrome";
import { createDemoProject, demoCscis, demoProjectName, DEMO_USER_PASSWORD, DEMO_USERS, DEMO_VERSIONS, DemoApi, fillPlaceholders, fillTableCell } from "../src/demo/demoProject";
import { MANUAL_2022 } from "../src/services/manualVersions";
import { loginClient } from "./helpers";

describe("양식 예시 채우기 (순수 함수)", () => {
  it("자리표시자를 맥락 값으로 바꾸고, 숫자 대괄호·마크다운 링크는 그대로 둔다", () => {
    expect(fillPlaceholders("버전 [Ver x.y], 일자 [YYYY.MM.DD], 제조사 [제조사]")).toBe("버전 Ver 1.0, 일자 2026.03.02, 제조사 (주)가상시스템");
    expect(fillPlaceholders("참고문헌 [1] 과 [링크](http://x)")).toBe("참고문헌 [1] 과 [링크](http://x)");
    expect(fillPlaceholders("처음 보는 [알수없는항목]")).toBe("처음 보는 알수없는항목"); // 모르면 대괄호만 벗긴다
    expect(fillPlaceholders("[CSC-01 명칭]")).toBe("표적 처리 CSC");
  });

  it("표 칸의 양식 예시: 숫자 대괄호는 숫자로, 식별자 예시의 기능구분(XXX)은 SFR로, CSU명은 첫 CSU로", () => {
    expect(fillTableCell("[3]")).toBe("3");
    expect(fillTableCell("[1] 참고")).toBe("[1] 참고"); // 칸 전체가 숫자 대괄호일 때만
    expect(fillTableCell("D-CSS-XXX-001")).toBe("D-CSS-SFR-001");
    expect(fillTableCell("T–CSS–XXX-00x")).toBe("T–CSS–SFR-00x");
    expect(fillTableCell("방위사업청 훈령 [xxx호]")).toBe("방위사업청 훈령 제0000호");
    expect(fillTableCell("[CSU명]")).toBe("센서 자료 수신 CSU");
  });
});

type Doc = { id: string; documentTypeCode: string; deviceId: string | null; status: string; mergedIntoDocumentId: string | null };

// 적용 규정(매뉴얼 판)마다 하나씩: 같은 사업 흐름, 서식과 시험 문서만 판을 따른다(2022는 STP·STD·STR).
describe.skipIf(!CHROME_PATH).each(DEMO_VERSIONS)("시연용 샘플 프로젝트(검토회의 흐름) — 적용 규정 %s", (version) => {
  const v2022 = version === MANUAL_2022;
  const cscis = demoCscis(version);
  let result: Awaited<ReturnType<typeof createDemoProject>>;
  let api: Awaited<ReturnType<typeof loginClient>>;
  let demoApi: DemoApi;
  let docs: Doc[];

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
      patch: (p, b) => wrap(api.patch(p, b)),
      delete: (p) => wrap(api.delete(p)),
      upload: (p, filename, data, mime) => wrap(request(testServer).post(`/api/v1${p}`).set("Authorization", `Bearer ${api.token}`).attach("file", data, { filename, contentType: mime })),
    };
    result = await createDemoProject(demoApi, { manualVersion: version });
    docs = (await api.get(`/projects/${result.projectId}/documents`).expect(200)).body as Doc[];
  }, 600_000);

  it("구성: CSCI 2(장비 계층) · CSC 5 · CSU 12", async () => {
    const devices = (await api.get(`/projects/${result.projectId}/devices`).expect(200)).body as { id: string; parentDeviceId: string | null }[];
    expect(devices.map((d) => d.id).sort()).toEqual(cscis.map((c) => c.id).sort());
    expect(devices.find((d) => d.id === cscis[1].id)!.parentDeviceId).toBe(cscis[0].id);
    expect((await api.get(`/projects/${result.projectId}`).expect(200)).body.manualVersion).toBe(version);
    const counts = (await pool.query(`SELECT level, COUNT(*) AS n FROM software_units su JOIN devices d ON d.id = su.device_id WHERE d.project_id = $1 GROUP BY level`, [result.projectId])).rows;
    expect(Object.fromEntries(counts.map((r: { level: string; n: string }) => [r.level, Number(r.n)]))).toEqual({ CSC: 5, CSU: 12 });
  });

  it("산출물은 테일러링한 범위다: 회의에서 확정한 문서와 SDD·시험 문서·SCS는 작성 중, SPS·SIP·SIG(2022는 STR도)는 계획, DBDD는 SDD에 포함", async () => {
    const status = Object.fromEntries(docs.map((d) => [d.documentTypeCode, d.status]));
    expect(status).toEqual({
      SSRS: "DRAFTING", SDP: "DRAFTING", SSDD: "DRAFTING", SRS: "DRAFTING", IDD: "DRAFTING",
      SDD: "DRAFTING", STD: "DRAFTING", SCS: "DRAFTING", SPS: "PLANNED", SIP: "PLANNED", SIG: "PLANNED",
      DBDD: "TAILORED_OUT", SVD: "TAILORED_OUT",
      ...(v2022 ? { STP: "DRAFTING", STR: "PLANNED" } : {}),
    });
    // 2022는 SVD가 필수 규격화 대상이라 SPS에 포함한다
    if (v2022) expect(docs.find((d) => d.documentTypeCode === "SVD")!.mergedIntoDocumentId).toBe(docs.find((d) => d.documentTypeCode === "SPS")!.id);
    expect(docs.find((d) => d.documentTypeCode === "DBDD")!.mergedIntoDocumentId).toBe(docs.find((d) => d.documentTypeCode === "SDD")!.id);
    for (const code of ["SDP", "SSRS", "SSDD", "SRS", "SDD", "IDD"]) {
      const versions = (await api.get(`/documents/${docs.find((d) => d.documentTypeCode === code)!.id}/versions`).expect(200)).body as { id: string; versionNo: string }[];
      expect(versions.map((v) => v.versionNo), code).toEqual(["Ver 1.0"]);
      // 확정할 때 문서 명단이 고정된다. 체계 문서와 SW 문서는 검토자가 다르다(문서마다 명단).
      const signers = (await api.get(`/document-versions/${versions[0].id}/signers`).expect(200)).body as { name: string; org: string; role: string }[];
      const reviewers = signers.filter((s) => s.role === "REVIEWER").map((s) => s.name).sort();
      expect(reviewers, code).toEqual(code === "SDP" ? ["서검토", "오검토"] : code === "SSRS" || code === "SSDD" ? ["오검토"] : ["서검토"]);
      expect(signers.find((s) => s.role === "APPROVER")).toMatchObject({ name: "강승인", org: "방위사업청" });
      expect(signers.find((s) => s.role === "AUTHOR")).toMatchObject({ name: "윤작성" });
    }
    const std = docs.find((d) => d.documentTypeCode === "STD")!;
    expect((await api.get(`/documents/${std.id}/versions`).expect(200)).body).toEqual([]);
    expect(((await api.get(`/documents/${std.id}/signers`).expect(200)).body as unknown[]).length).toBe(3); // 확정 전에도 명단은 있다
  });

  it("검토회의 준비도가 회의마다 다르다: SRR·PDR 준비됨, SFR·SSR·CDR 경고, TRR 미비", async () => {
    const ms = (await api.get(`/projects/${result.projectId}/milestone-readiness`).expect(200)).body.milestones as { code: string; status: string; date: string | null; findings: { code: string; count: number }[] }[];
    const by = Object.fromEntries(ms.map((m) => [m.code, m]));
    expect(Object.fromEntries(ms.map((m) => [m.code, m.status]))).toEqual({ SRR: "ready", SFR: "warnings", SSR: "warnings", PDR: "ready", CDR: "warnings", TRR: "blocked" });
    expect(by.CDR.date).toBe("2026-12-10");
    expect(by.CDR.findings.map((f) => [f.code, f.count])).toEqual([["CSU_ALLOCATION_MISSING", 2]]);
    expect(by.TRR.findings.filter((f) => f.code === "TEST_MISSING")[0].count).toBe(2);
    expect(by.TRR.findings.some((f) => f.code === "TEST_PROCEDURE_MISSING")).toBe(true);
  });

  it("요구사항 기준선 SRR·SSR·PDR이 있고, PDR 이후의 변경(수정 1·추가 1·CSU 할당)이 비교에 보인다", async () => {
    const baselines = (await api.get(`/projects/${result.projectId}/requirement-baselines`).expect(200)).body as { id: string; milestone: string; requirements: number }[];
    expect(baselines.map((b) => b.milestone).sort()).toEqual(["PDR", "SRR", "SSR"]);
    expect(baselines.find((b) => b.milestone === "SRR")!.requirements).toBe(5);
    const pdr = baselines.find((b) => b.milestone === "PDR")!;
    expect(pdr.requirements).toBe(16);
    const diff = (await api.get(`/projects/${result.projectId}/requirement-baselines/${pdr.id}/diff`).expect(200)).body as { summary: { added: number; changed: number; removed: number } };
    expect(diff.summary.added).toBe(10); // PDR 뒤에 더한 요구사항 1 + 시험 9
    expect(diff.summary.removed).toBe(0);
    expect(diff.summary.changed).toBeGreaterThan(1);
  });

  it("식별자는 규칙대로 자동 부여되고, 요구사항은 상위 체계 요구사항·검증 방법·설계 결정사항을 갖춘다", async () => {
    const check = (await api.get(`/projects/${result.projectId}/identifiers/check`).expect(200)).body as { violations: unknown[]; duplicateDeviceCodes: unknown[] };
    expect(check.violations).toEqual([]);
    expect(check.duplicateDeviceCodes).toEqual([]);
    const reqs = (await api.get(`/projects/${result.projectId}/requirements`).expect(200)).body as { id: string; deviceId: string | null; parentRequirementIds: string[]; verificationMethods: string[]; allocatedUnitIds: string[]; useCaseIds: string[] }[];
    expect(reqs).toHaveLength(17);
    expect(reqs.map((r) => r.id)).toContain(`R-${cscis[0].code}-IEIR-101`); // 표적 처리 CSC(백자리 1)의 첫 요구사항
    const software = reqs.filter((r) => r.deviceId);
    expect(software).toHaveLength(12);
    expect(software.every((r) => r.parentRequirementIds.length > 0 && r.verificationMethods.length > 0 && r.allocatedUnitIds.length > 0)).toBe(true);
    expect(reqs.filter((r) => r.useCaseIds.length > 0)).toHaveLength(4);
    const tests = (await api.get(`/projects/${result.projectId}/test-cases`).expect(200)).body as { status: string }[];
    expect(tests).toHaveLength(9);
    expect(tests.every((t) => t.status === "NOT_STARTED")).toBe(true);
  });

  it("작성한 문서에는 [자리표시자]가 남지 않고, 자동 생성 표·도식과 공유 블록(용어집·개념도)이 들어 있다", async () => {
    const leftovers: string[] = [];
    let generated = 0;
    for (const d of docs.filter((x) => !["PLANNED", "TAILORED_OUT"].includes(x.status))) {
      const detail = (await api.get(`/projects/${result.projectId}/documents/${d.id}`).expect(200)).body as { sections: { chapterNo: string; title: string; blocks: { blockType: string; scope: string; latestRevision: { payload: Record<string, any> } | null }[] }[] };
      expect(detail.sections.find((s) => /용어\/약어/.test(s.title))?.blocks.some((b) => b.scope === "SHARED"), d.documentTypeCode).toBe(true);
      for (const s of detail.sections) for (const b of s.blocks) {
        const p = b.latestRevision?.payload;
        if (!p) continue;
        if (p.generator) generated += 1;
        // 요구사항 자료에서 만든 표의 [제목]·[요구사항 : …]·[설계결정사항]은 양식의 표기이지 자리표시자가 아니다.
        if (p.generator && /^(req-|test-|usecase-)/.test(String(p.generator.kind))) continue;
        const text = typeof p.markdown === "string" ? p.markdown : Array.isArray(p.rows) ? JSON.stringify([p.columns, p.rows]) : "";
        const bad = text.match(/\[[^\]\d"][^\]]*\]/g)?.filter((m) => !m.includes('","'));
        if (bad?.length) leftovers.push(`${d.documentTypeCode} ${s.chapterNo}: ${bad[0]}`);
      }
    }
    expect(leftovers.slice(0, 5)).toEqual([]);
    expect(generated).toBeGreaterThan(10);
    const sdp = (await api.get(`/projects/${result.projectId}/documents/${docs.find((d) => d.documentTypeCode === "SDP")!.id}`).expect(200)).body as { sections: { chapterNo: string; blocks: { blockType: string; scope: string }[] }[] };
    expect(sdp.sections.find((s) => s.chapterNo === "1.2")!.blocks.some((b) => b.blockType === "IMAGE" && b.scope === "SHARED")).toBe(true);
    if (v2022) {
      // 2022 서식: SRS 3장 요구사항, STD(절차서) 5.n 시험별 절차, 모든 문서의 1.2 체계개요에 개념도
      const detail = async (code: string) => (await api.get(`/projects/${result.projectId}/documents/${docs.find((d) => d.documentTypeCode === code)!.id}`).expect(200)).body as { sections: { chapterNo: string; title: string; blocks: { blockType: string; scope: string }[] }[] };
      const srs = await detail("SRS");
      expect(srs.sections.find((s) => s.chapterNo === "3")!.title).toBe("요구사항");
      expect(srs.sections.find((s) => s.chapterNo === "1.2")!.blocks.some((b) => b.blockType === "IMAGE" && b.scope === "SHARED")).toBe(true);
      const std = await detail("STD");
      expect(std.sections.filter((s) => /^5\.\d+$/.test(s.chapterNo)).length).toBeGreaterThan(5);
    }
    const html = (await api.get(`/documents/${docs.find((d) => d.documentTypeCode === "STD")!.id}/preview`).expect(200)).text;
    expect(html).toContain("작성 중(미확정)");
  });

  it("데모 사용자가 참여자로 등록되고, 작성·보기 역할의 권한대로 동작한다", async () => {
    expect(result.members).toBe(DEMO_USERS.length + 1); // 데모 사용자 + 실행한 관리자
    const members = (await api.get(`/projects/${result.projectId}/members`).expect(200)).body as { email: string; defaultRole: string; isOwner: boolean; affiliation: string | null }[];
    for (const u of DEMO_USERS) expect(members.find((m) => m.email === u.email), u.email).toMatchObject({ defaultRole: u.role, affiliation: u.affiliation, isOwner: false });
    const login = async (email: string) => (await request(testServer).post("/api/v1/auth/login").send({ email, password: DEMO_USER_PASSWORD }).expect(200)).body.accessToken as string;
    const get = (token: string, path: string) => request(testServer).get(`/api/v1${path}`).set("Authorization", `Bearer ${token}`);
    const viewer = await login("css.approver@example.com"); // 문서 명단의 승인자여도 계정 역할은 보기
    await get(viewer, `/projects/${result.projectId}/access`).expect(200).then((r) => expect(r.body.capabilities).toEqual(["READ"]));
    const author = await login("css.author@example.com");
    await get(author, `/projects/${result.projectId}/access`).expect(200).then((r) => expect(r.body.capabilities).toContain("EDIT"));
  });

  // 지우고 다시 만드는 길은 판과 무관해 한 판(판을 나누기 전 이름도 지우는 2024)에서만 확인한다(데모 하나를 더 만드는 데 시간이 든다).
  it.skipIf(v2022)("다시 실행하면 같은 이름의 프로젝트를 지우고 새로 만든다(중복 없음, 데모 사용자는 재사용)", async () => {
    const again = await createDemoProject(demoApi, { manualVersion: version });
    expect(again.createdUsers).toBe(0);
    expect(again.projectId).not.toBe(result.projectId);
    const after = (await api.get("/projects").expect(200)).body as { name: string }[];
    expect(after.filter((p) => p.name === demoProjectName(version))).toHaveLength(1);
  }, 600_000);
});
