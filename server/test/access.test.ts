import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { classify } from "../src/access";
import { pool } from "../src/db";
import { artifactsRouter } from "../src/routes/artifacts";
import { auditRouter } from "../src/routes/audit";
import { blocksRouter } from "../src/routes/blocks";
import { configManagementRouter } from "../src/routes/configManagement";
import { documentsRouter } from "../src/routes/documents";
import { documentTypesRouter } from "../src/routes/documentTypes";
import { exportRouter } from "../src/routes/exportRoutes";
import { membersRouter } from "../src/routes/members";
import { projectsRouter } from "../src/routes/projects";
import { reviewRouter } from "../src/routes/review";
import { traceabilityRouter } from "../src/routes/traceability";
import { usersRouter } from "../src/routes/users";
import { Api, createProjectWithDoc, getDocumentDetail, loginClient, uniq } from "./helpers";
import { testServer } from "./server";

const PW = "pw12345678";
const loginAs = (email: string, password = PW) => request(testServer).post("/api/v1/auth/login").send({ email, password });

/** 사용자를 만들고(선택적으로 프로젝트 참여자로 추가하고) 그 사용자로 호출하는 도우미 */
async function person(admin: Api, role: string, join?: { projectId: string; projectRole?: string | null; isOwner?: boolean }) {
  const email = `${uniq("p")}@example.com`;
  const user = (await admin.post("/users", { name: `${role} 시험자`, email, role, password: PW }).expect(201)).body as { id: string };
  if (join) await admin.post(`/projects/${join.projectId}/members`, { userId: user.id, role: join.projectRole ?? null, isOwner: join.isOwner ?? false }).expect(201);
  const token = (await loginAs(email).expect(200)).body.accessToken as string;
  const call = (method: "get" | "post" | "put" | "patch" | "delete", path: string, body?: object) => {
    const r = request(testServer)[method](`/api/v1${path}`).set("Authorization", `Bearer ${token}`);
    return body ? r.send(body) : r;
  };
  return { id: user.id, email, token, call };
}

describe("접근 통제 규칙 점검", () => {
  it("등록된 모든 API 라우트가 분류되어 있다(분류가 없으면 거절되므로 새 라우트는 access.ts RULES에 추가해야 한다)", () => {
    const mounts: [string, { stack: any[] }][] = [
      ["/document-types", documentTypesRouter], ["/projects", projectsRouter], ["/", documentsRouter], ["/", blocksRouter], ["/", reviewRouter],
      ["/", traceabilityRouter], ["/", configManagementRouter], ["/", artifactsRouter], ["/", exportRouter], ["/", membersRouter],
      ["/users", usersRouter], ["/audit-logs", auditRouter],
    ];
    const unclassified: string[] = [];
    let count = 0;
    for (const [prefix, router] of mounts) {
      for (const layer of router.stack) {
        if (!layer.route) continue;
        for (const method of Object.keys(layer.route.methods)) {
          const path = (prefix === "/" ? "" : prefix) + String(layer.route.path === "/" ? "" : layer.route.path) || "/";
          count += 1;
          if (!classify(method.toUpperCase(), path)) unclassified.push(`${method.toUpperCase()} ${path}`);
        }
      }
    }
    expect(count).toBeGreaterThan(80);
    expect(unclassified).toEqual([]);
  });
});

describe("로그인 보안", () => {
  let admin: Api;
  beforeAll(async () => {
    admin = await loginClient();
  });

  it("연속 5회 실패하면 잠기고(올바른 비밀번호도 429), 관리자가 풀 수 있으며, 성공하면 실패 횟수가 초기화된다", async () => {
    const p = await person(admin, "AUTHOR");
    for (let i = 0; i < 4; i++) await loginAs(p.email, "틀린비밀번호12").expect(401);
    await loginAs(p.email).expect(200); // 4번 틀린 뒤 성공 → 횟수 초기화
    for (let i = 0; i < 5; i++) await loginAs(p.email, "틀린비밀번호12").expect(401);
    const locked = await loginAs(p.email).expect(429);
    expect(locked.body.detail).toMatch(/잠겼습니다/);
    const listed = ((await admin.get("/users").expect(200)).body as { id: string; locked: boolean }[]).find((u) => u.id === p.id)!;
    expect(listed.locked).toBe(true);
    await admin.patch(`/users/${p.id}`, { unlock: true }).expect(200);
    await loginAs(p.email).expect(200);
  });

  it("비밀번호 초기화는 잠금을 풀고 기존 로그인을 모두 끊는다", async () => {
    const p = await person(admin, "AUTHOR");
    await p.call("get", "/projects").expect(200);
    for (let i = 0; i < 5; i++) await loginAs(p.email, "틀린비밀번호12").expect(401);
    await loginAs(p.email).expect(429);
    const { temporaryPassword } = (await admin.post(`/users/${p.id}/reset-password`, {}).expect(200)).body as { temporaryPassword: string };
    const res = await p.call("get", "/projects").expect(401); // 이전 토큰 무효
    expect(res.body.detail).toMatch(/다시 로그인/);
    await loginAs(p.email, temporaryPassword).expect(200);
  });
});

describe("역할별 권한 + 프로젝트 접근", () => {
  let admin: Api;
  let project: { id: string };
  let doc: { id: string };
  beforeAll(async () => {
    admin = await loginClient();
    ({ project, doc } = await createProjectWithDoc(admin, "SDD"));
  });
  const sectionOf = async (chapterNo: string) => (await getDocumentDetail(admin, project.id, doc.id)).sections.find((s) => s.chapterNo === chapterNo)!;

  it("참여자가 아니면 프로젝트와 그 하위 자원이 모두 404이고, 목록에도 나오지 않는다(전체 관리자는 모두 본다)", async () => {
    const outsider = await person(admin, "AUTHOR");
    const sec = await sectionOf("1.1");
    await outsider.call("get", `/projects/${project.id}`).expect(404);
    await outsider.call("get", `/projects/${project.id}/documents/${doc.id}`).expect(404);
    await outsider.call("get", `/projects/${project.id}/devices`).expect(404);
    await outsider.call("post", `/sections/${sec.id}/blocks`, { blockType: "TEXT", scope: "LOCAL", orderIndex: 0 }).expect(404);
    await outsider.call("get", `/document-versions/${"00000000-0000-0000-0000-000000000000"}/preview`).expect(404);
    const mine = (await outsider.call("get", "/projects").expect(200)).body as { id: string }[];
    expect(mine.map((p) => p.id)).not.toContain(project.id);
    const all = ((await admin.get("/projects").expect(200)).body as { id: string }[]).map((p) => p.id);
    expect(all).toContain(project.id);
  });

  it("검토자는 보고 서명할 수 있지만 편집·확정·승인은 403, 작성자는 편집·확정이 되지만 승인은 403", async () => {
    const reviewer = await person(admin, "REVIEWER", { projectId: project.id });
    const author = await person(admin, "AUTHOR", { projectId: project.id });
    const sec = await sectionOf("1.1");

    await reviewer.call("get", `/projects/${project.id}/documents/${doc.id}`).expect(200);
    const denied = await reviewer.call("post", `/sections/${sec.id}/blocks`, { blockType: "TEXT", scope: "LOCAL", orderIndex: 90 }).expect(403);
    expect(denied.body.detail).toMatch(/작성자.*관리자|관리자.*작성자/);
    expect(denied.body.detail).toMatch(/현재 역할: 검토자/);
    await reviewer.call("put", `/projects/${project.id}/documents`, [{ documentTypeCode: "SDD", status: "PLANNED" }]).expect(403);
    await reviewer.call("post", `/documents/${doc.id}/versions`, { changeSummary: "x" }).expect(403);

    const block = (await author.call("post", `/sections/${sec.id}/blocks`, { blockType: "TEXT", scope: "LOCAL", orderIndex: 91 }).expect(201)).body;
    await author.call("post", `/blocks/${block.id}/revisions`, { payload: { markdown: "작성자가 씀" } }).expect(201);
    await reviewer.call("post", `/blocks/${block.id}/revisions`, { payload: { markdown: "검토자가 씀" } }).expect(403);
    const version = (await author.call("post", `/documents/${doc.id}/versions`, { changeSummary: "작성자 확정" }).expect(201)).body;
    await author.call("post", `/document-versions/${version.id}/workflow`, { toState: "APPROVED" }).expect(403);
    await reviewer.call("get", `/document-versions/${version.id}/preview`).expect(200);

    const signer = (await author.call("post", `/document-versions/${version.id}/signers`, { role: "REVIEWER", name: "검토 서명자" }).expect(201)).body;
    await reviewer.call("post", `/document-versions/${version.id}/signers`, { role: "REVIEWER", name: "x" }).expect(403); // 명단 관리는 작성자
    await reviewer.call("post", `/signers/${signer.id}/sign`).expect(201);
  });

  it("승인자는 승인 단계까지 갈 수 있다(점검 오류 게이트는 별도: 409), 요청자·위원은 읽기만", async () => {
    const approver = await person(admin, "APPROVER", { projectId: project.id });
    const requester = await person(admin, "REQUESTER", { projectId: project.id });
    const member = await person(admin, "COMMITTEE_MEMBER", { projectId: project.id });
    const version = (await admin.post(`/documents/${doc.id}/versions`, { changeSummary: "관리자 확정" }).expect(201)).body;
    const res = await approver.call("post", `/document-versions/${version.id}/workflow`, { toState: "APPROVED" });
    expect([201, 409]).toContain(res.status); // 권한은 통과, 점검 오류가 있으면 409
    for (const p of [requester, member]) {
      await p.call("get", `/projects/${project.id}/documents/${doc.id}`).expect(200);
      await p.call("patch", `/projects/${project.id}`, { name: "바꾸기" }).expect(403);
    }
    await requester.call("post", `/projects/${project.id}/change-requests`, { crNo: uniq("CR"), controlClass: "CLASS_1", priority: "NORMAL", title: "요청" }).then((r) => expect(r.status).not.toBe(403));
    await member.call("post", `/projects/${project.id}/change-requests`, { crNo: uniq("CR"), controlClass: "CLASS_1", priority: "NORMAL", title: "x" }).expect(403);
  });

  it("프로젝트 안에서 따로 준 역할이 기본 역할보다 우선한다(기본 검토자가 이 프로젝트에서는 작성자)", async () => {
    const promoted = await person(admin, "REVIEWER", { projectId: project.id, projectRole: "AUTHOR" });
    const sec = await sectionOf("1.1");
    await promoted.call("post", `/sections/${sec.id}/blocks`, { blockType: "TEXT", scope: "LOCAL", orderIndex: 92 }).expect(201);
    const access = (await promoted.call("get", `/projects/${project.id}/access`).expect(200)).body as { role: string; capabilities: string[] };
    expect(access.role).toBe("AUTHOR");
    expect(access.capabilities).toContain("EDIT");
    // 다른 프로젝트에서는 참여자가 아니므로 접근할 수 없다.
    const other = await createProjectWithDoc(admin, "SDD");
    await promoted.call("get", `/projects/${other.project.id}`).expect(404);
  });

  it("프로젝트를 만든 사람이 소유자가 되고, 소유자만 참여자를 관리하며, 마지막 소유자는 빠질 수 없다", async () => {
    const creator = await person(admin, "AUTHOR");
    const created = (await creator.call("post", "/projects", { name: uniq("소유") }).expect(201)).body as { id: string };
    const list = (await creator.call("get", "/projects").expect(200)).body as { id: string }[];
    expect(list.map((p) => p.id)).toContain(created.id);
    const colleague = await person(admin, "AUTHOR");
    await creator.call("post", `/projects/${created.id}/members`, { userId: colleague.id }).expect(201);
    await colleague.call("get", `/projects/${created.id}`).expect(200);
    await colleague.call("post", `/projects/${created.id}/members`, { userId: creator.id }).expect(403); // 소유자가 아님
    await colleague.call("delete", `/projects/${created.id}`).expect(403);
    await creator.call("post", `/projects/${created.id}/members`, { userId: colleague.id }).expect(409); // 이미 참여자

    await creator.call("patch", `/projects/${created.id}/members/${creator.id}`, { isOwner: false }).expect(409);
    await creator.call("delete", `/projects/${created.id}/members/${creator.id}`).expect(409);
    await creator.call("patch", `/projects/${created.id}/members/${colleague.id}`, { isOwner: true, role: "REVIEWER" }).expect(204);
    await creator.call("delete", `/projects/${created.id}/members/${creator.id}`).expect(204); // 다른 소유자가 생겼으니 가능
    await creator.call("get", `/projects/${created.id}`).expect(404);
    await colleague.call("delete", `/projects/${created.id}`).expect(204);
  });

  it("역할이 REQUESTER인 사람은 프로젝트를 만들 수 없고, 비활성 사용자는 참여자로 추가할 수 없다", async () => {
    const requester = await person(admin, "REQUESTER");
    await requester.call("post", "/projects", { name: uniq("거절") }).expect(403);
    const retired = await person(admin, "AUTHOR");
    await admin.patch(`/users/${retired.id}`, { active: false }).expect(200);
    await admin.post(`/projects/${project.id}/members`, { userId: retired.id }).expect(422);
    await admin.post(`/projects/${project.id}/members`, { userId: (await person(admin, "AUTHOR")).id, role: "ADMIN" }).expect(422); // 프로젝트 역할로 관리자는 줄 수 없다
  });

  it("다른 프로젝트의 id를 끼워 넣을 수 없다: 경로의 문서 id, 연결할 기존 블록 id", async () => {
    const mine = await person(admin, "AUTHOR", { projectId: project.id });
    const foreign = await createProjectWithDoc(admin, "SDD");
    const foreignSec = (await getDocumentDetail(admin, foreign.project.id, foreign.doc.id)).sections.find((s) => s.chapterNo === "1.1")!;
    // 내 프로젝트 경로에 남의 문서 id
    await mine.call("get", `/projects/${project.id}/documents/${foreign.doc.id}`).expect(404);
    await mine.call("post", `/projects/${project.id}/documents/${foreign.doc.id}/sections/${foreignSec.id}/not-applicable`, { reason: "x" }).expect(404);
    // 남의 프로젝트의 공유 블록을 내 절에 연결
    const sharedForeign = (await admin.post(`/projects/${foreign.project.id}/blocks`, { blockType: "TABLE" }).expect(201)).body;
    const mySec = await sectionOf("1.2");
    await mine.call("post", `/sections/${mySec.id}/blocks`, { existingBlockId: sharedForeign.id, orderIndex: 0 }).expect(404);
    // 남의 프로젝트의 절·블록에 직접 접근
    await mine.call("post", `/sections/${foreignSec.id}/blocks`, { blockType: "TEXT", scope: "LOCAL", orderIndex: 0 }).expect(404);
  });
});

describe("감사 로그", () => {
  let admin: Api;
  beforeAll(async () => {
    admin = await loginClient();
  });
  const logs = async (query = "") => (await admin.get(`/audit-logs?limit=200${query}`).expect(200)).body as { action: string; actorName: string | null; actorId: string | null; projectId: string | null; targetId: string | null; detail: any }[];

  it("관리자만 조회하고, 일반 사용자는 403이다", async () => {
    const p = await person(admin, "AUTHOR");
    await p.call("get", "/audit-logs").expect(403);
    await request(testServer).get("/api/v1/audit-logs").expect(401);
  });

  it("로그인·실패·잠금, 프로젝트·참여자·사용자·문서 확정·승인·서명이 기록되고 비밀번호는 남지 않는다", async () => {
    const author = await person(admin, "AUTHOR");
    await loginAs(author.email, "틀린비밀번호12").expect(401);
    for (let i = 0; i < 4; i++) await loginAs(author.email, "틀린비밀번호12").expect(401);
    const created = (await author.call("post", "/projects", { name: uniq("감사") }).expect(201)).body as { id: string };
    await author.call("put", `/projects/${created.id}/documents`, [{ documentTypeCode: "SDD", status: "PLANNED" }]).expect(200);
    const doc = ((await author.call("get", `/projects/${created.id}/documents`).expect(200)).body as { id: string }[])[0];
    const version = (await author.call("post", `/documents/${doc.id}/versions`, { changeSummary: "감사 시험 확정" }).expect(201)).body;
    const signer = (await author.call("post", `/document-versions/${version.id}/signers`, { role: "AUTHOR", name: "홍길동" }).expect(201)).body;
    await author.call("post", `/signers/${signer.id}/sign`).expect(201);
    await admin.post(`/document-versions/${version.id}/workflow`, { toState: "APPROVED", overrideReason: "감사 시험" }).expect(201);
    await admin.patch(`/users/${author.id}`, { role: "REVIEWER" }).expect(200);

    const all = await logs();
    const forProject = await logs(`&projectId=${created.id}`);
    const actions = new Set(all.map((l) => l.action));
    for (const a of ["LOGIN", "LOGIN_FAILED", "LOGIN_LOCKED", "PROJECT_CREATED", "DOCUMENTS_SELECTED", "VERSION_CONFIRMED", "SIGNER_ADDED", "SIGNED", "VERSION_WORKFLOW", "USER_CREATED", "USER_UPDATED"]) expect(actions, a).toContain(a);
    expect(forProject.map((l) => l.action)).toEqual(expect.arrayContaining(["PROJECT_CREATED", "VERSION_CONFIRMED", "SIGNED", "VERSION_WORKFLOW"]));
    expect(forProject.every((l) => l.projectId === created.id)).toBe(true);
    const confirmed = forProject.find((l) => l.action === "VERSION_CONFIRMED")!;
    expect(confirmed.actorId).toBe(author.id);
    expect(confirmed.detail).toMatchObject({ changeSummary: "감사 시험 확정" });
    const roleChange = all.find((l) => l.action === "USER_UPDATED" && l.targetId === author.id)!;
    expect(roleChange.detail.changes.role).toEqual(["AUTHOR", "REVIEWER"]); // 이전 → 이후
    expect(JSON.stringify(all)).not.toMatch(/pw12345678|틀린비밀번호12|password_hash|\$2[aby]\$/);

    // 필터
    expect((await logs("&action=SIGNED")).every((l) => l.action === "SIGNED")).toBe(true);
    expect((await logs(`&actorId=${author.id}`)).every((l) => l.actorId === author.id)).toBe(true);
    const page = await admin.get("/audit-logs?limit=2&offset=0").expect(200);
    expect(page.body).toHaveLength(2);
    expect(Number(page.headers["x-total-count"])).toBeGreaterThan(2);
    expect((await admin.get("/audit-logs/actions").expect(200)).body).toContain("LOGIN");
  });

  it("실패한 요청(권한 없음 등)은 기록하지 않고, 기록은 수정·삭제 API가 없다", async () => {
    const reviewer = await person(admin, "REVIEWER");
    const before = (await logs("&action=DOCUMENTS_SELECTED")).length;
    await reviewer.call("put", `/projects/${"00000000-0000-0000-0000-000000000000"}/documents`, []).expect(404);
    expect((await logs("&action=DOCUMENTS_SELECTED")).length).toBe(before);
    await admin.delete("/audit-logs").then((r) => expect([403, 404]).toContain(r.status));
    expect((await pool.query(`SELECT COUNT(*) AS n FROM audit_logs`)).rows[0].n).toBeGreaterThan(0);
  });
});
