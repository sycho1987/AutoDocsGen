import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { pool } from "../src/db";
import { testServer } from "./server";
import { Api, createProjectWithDoc, loginClient, uniq } from "./helpers";

const PW = "pw12345678";
const login = (email: string, password = PW) => request(testServer).post("/api/v1/auth/login").send({ email, password });
/** 일반 사용자를 만들고 그 토큰으로 호출하는 도우미를 돌려준다. */
async function userClient(admin: Api, role = "AUTHOR") {
  const email = `${uniq("u")}@example.com`;
  const user = (await admin.post("/users", { name: "시험자", email, role, password: PW }).expect(201)).body;
  const token = (await login(email).expect(200)).body.accessToken as string;
  const call = (method: "get" | "post" | "patch", path: string, body?: object) => {
    const r = request(testServer)[method](`/api/v1${path}`).set("Authorization", `Bearer ${token}`);
    return body ? r.send(body) : r;
  };
  return { user, email, token, call };
}

describe("사용자 관리 (관리자 전용)", () => {
  let admin: Api;
  beforeAll(async () => {
    admin = await loginClient();
  });

  it("일반 사용자는 목록·생성·수정·비밀번호 초기화를 할 수 없다(403) — 스스로 관리자가 될 수 없다", async () => {
    const { user, call } = await userClient(admin);
    await call("get", "/users").expect(403);
    await call("post", "/users", { name: "x", email: `${uniq("e")}@example.com`, role: "ADMIN", password: PW }).expect(403);
    await call("patch", `/users/${user.id}`, { role: "ADMIN" }).expect(403);
    await call("post", `/users/${user.id}/reset-password`, {}).expect(403);
    expect(((await pool.query(`SELECT role FROM users WHERE id = $1`, [user.id])).rows[0] as { role: string }).role).toBe("AUTHOR");
    await request(testServer).get("/api/v1/users").expect(401);
  });

  it("목록에는 상태가 있고 비밀번호 해시는 노출되지 않는다", async () => {
    const list = (await admin.get("/users").expect(200)).body as Record<string, unknown>[];
    expect(list.length).toBeGreaterThan(0);
    expect(list[0]).toMatchObject({ active: expect.any(Boolean) });
    expect(JSON.stringify(list)).not.toMatch(/passwordHash|password_hash|\$2[aby]\$/i);
  });

  it("생성: 비밀번호 8자 미만은 422, 중복 이메일은 409, 관리자가 만든 계정은 비밀번호 변경이 필요하다고 표시된다", async () => {
    const email = `${uniq("c")}@example.com`;
    await admin.post("/users", { name: "짧은", email, role: "AUTHOR", password: "short" }).expect(422);
    const created = (await admin.post("/users", { name: "새 사용자", email, role: "REVIEWER", password: PW }).expect(201)).body;
    expect(created).toMatchObject({ role: "REVIEWER", active: true, mustChangePassword: true });
    await admin.post("/users", { name: "중복", email, role: "AUTHOR", password: PW }).expect(409);
  });

  it("수정: 이름·역할이 바뀌고, 역할 변경은 이미 발급된 토큰에도 바로 적용된다", async () => {
    const { user, call } = await userClient(admin);
    const updated = (await admin.patch(`/users/${user.id}`, { name: "이름 변경", role: "REVIEWER" }).expect(200)).body;
    expect(updated).toMatchObject({ name: "이름 변경", role: "REVIEWER" });
    expect(((await call("get", "/auth/me").expect(200)).body as { role: string }).role).toBe("REVIEWER");
    await admin.patch(`/users/${user.id}`, {}).expect(422);
    await admin.patch(`/users/00000000-0000-0000-0000-000000000000`, { name: "없음" }).expect(404);
    const other = (await userClient(admin)).email;
    await admin.patch(`/users/${user.id}`, { email: other }).expect(409);
  });

  it("비활성화: 로그인이 막히고 이미 발급된 토큰도 즉시 무효가 되며, 다시 활성화하면 돌아온다", async () => {
    const { user, email, call } = await userClient(admin);
    await call("get", "/auth/me").expect(200);
    await admin.patch(`/users/${user.id}`, { active: false }).expect(200);
    await call("get", "/auth/me").expect(401);
    const res = await login(email).expect(403);
    expect(res.body.detail).toMatch(/비활성화/);
    await login(email, "틀린비밀번호1").expect(401); // 비밀번호가 틀리면 계정 상태를 알려 주지 않는다
    await admin.patch(`/users/${user.id}`, { active: true }).expect(200);
    await login(email).expect(200);
  });

  it("마지막 활성 관리자는 강등·비활성화할 수 없고, 다른 관리자가 있으면 가능하다", async () => {
    // 다른 테스트가 만든 관리자를 포함해 이 시점의 활성 관리자들을 일시적으로 하나로 줄여서 확인한다.
    const adminRows = (await pool.query(`SELECT id FROM users WHERE role = 'ADMIN' AND active = $1`, [true])).rows as { id: string }[];
    const me = (await admin.get("/auth/me").expect(200)).body as { id: string };
    const others = adminRows.map((r) => r.id).filter((id) => id !== me.id);
    for (const id of others) await pool.query(`UPDATE users SET active = $2 WHERE id = $1`, [id, false]);
    try {
      expect((await admin.patch(`/users/${me.id}`, { role: "AUTHOR" }).expect(409)).body.detail).toMatch(/마지막 활성 관리자/);
      await admin.patch(`/users/${me.id}`, { active: false }).expect(409);
      const second = (await userClient(admin, "ADMIN")).user;
      await admin.patch(`/users/${second.id}`, { active: false }).expect(200); // 나(활성 관리자)가 남아 있으니 가능
      await admin.patch(`/users/${second.id}`, { active: true }).expect(200);
      await admin.patch(`/users/${me.id}`, { role: "AUTHOR" }).expect(200); // 이제 다른 활성 관리자가 있다
      await pool.query(`UPDATE users SET role = 'ADMIN' WHERE id = $1`, [me.id]);
    } finally {
      for (const id of others) await pool.query(`UPDATE users SET active = $2 WHERE id = $1`, [id, true]);
      await pool.query(`UPDATE users SET role = 'ADMIN', active = $2 WHERE id = $1`, [me.id, true]);
    }
  });

  it("비밀번호 초기화: 임시 비밀번호로 로그인되고 변경 필요 표시가 붙으며, 이전 비밀번호는 쓸 수 없다", async () => {
    const { user, email } = await userClient(admin);
    const { temporaryPassword } = (await admin.post(`/users/${user.id}/reset-password`, {}).expect(200)).body as { temporaryPassword: string };
    expect(temporaryPassword.length).toBeGreaterThanOrEqual(8);
    await login(email).expect(401);
    const res = await login(email, temporaryPassword).expect(200);
    expect(res.body.user.mustChangePassword).toBe(true);
    // 직접 정해서 초기화할 수도 있지만 8자 미만은 거절한다.
    await admin.post(`/users/${user.id}/reset-password`, { password: "abc" }).expect(422);
    await admin.post(`/users/${user.id}/reset-password`, { password: "내가정한비밀번호1" }).expect(200);
    await admin.post(`/users/00000000-0000-0000-0000-000000000000/reset-password`, {}).expect(404);
  });

  it("자기 비밀번호는 초기화하지 않는다(로그인이 끊겨 임시 비밀번호를 잃는다): 409, 비밀번호·로그인은 그대로", async () => {
    const me = (await admin.get("/auth/me").expect(200)).body as { id: string };
    await admin.post(`/users/${me.id}/reset-password`, {}).expect(409);
    await admin.get("/auth/me").expect(200);
  });
});

describe("로그아웃", () => {
  let admin: Api;
  beforeAll(async () => {
    admin = await loginClient();
  });

  it("로그아웃하면 그 사용자의 토큰이 서버에서 무효가 되어(다른 기기의 토큰도) 다시 쓸 수 없고, 감사 로그에 남는다", async () => {
    const u = await userClient(admin);
    const other = (await login(u.email).expect(200)).body.accessToken as string; // 다른 기기의 로그인
    await u.call("get", "/auth/me").expect(200);
    await u.call("post", "/auth/logout").expect(204);
    await u.call("get", "/auth/me").expect(401);
    await request(testServer).get("/api/v1/auth/me").set("Authorization", `Bearer ${other}`).expect(401);
    await login(u.email).expect(200); // 다시 로그인하면 된다
    await expect.poll(async () => Number((await pool.query(`SELECT count(*) AS n FROM audit_logs WHERE action = 'LOGOUT' AND target_id = $1`, [u.user.id])).rows[0].n)).toBe(1);
  });
});

describe("내 비밀번호 변경", () => {
  let admin: Api;
  beforeAll(async () => {
    admin = await loginClient();
  });

  it("현재 비밀번호를 확인하고 새 비밀번호로 바꾸면 변경 필요 표시가 사라진다", async () => {
    const { email, call } = await userClient(admin);
    expect(((await call("get", "/auth/me").expect(200)).body as { mustChangePassword: boolean }).mustChangePassword).toBe(true);
    await call("post", "/auth/change-password", { currentPassword: "틀림틀림틀림1", newPassword: "새비밀번호12345" }).expect(422);
    await call("post", "/auth/change-password", { currentPassword: PW, newPassword: "short" }).expect(422);
    await call("post", "/auth/change-password", { currentPassword: PW, newPassword: PW }).expect(422);
    const changed = await call("post", "/auth/change-password", { currentPassword: PW, newPassword: "새비밀번호12345" }).expect(200);
    // 이전에 발급된 토큰은 무효가 되고, 응답의 새 토큰으로 계속 쓸 수 있다.
    await call("get", "/auth/me").expect(401);
    const me = await request(testServer).get("/api/v1/auth/me").set("Authorization", `Bearer ${changed.body.accessToken}`).expect(200);
    expect(me.body.mustChangePassword).toBe(false);
    await login(email).expect(401);
    await login(email, "새비밀번호12345").expect(200);
    await request(testServer).post("/api/v1/auth/change-password").send({ currentPassword: PW, newPassword: "아무거나12345" }).expect(401);
  });

  it("개발용 기본 비밀번호(dev1234)를 쓰는 계정에는 변경 안내가 붙는다", async () => {
    const me = (await admin.get("/auth/me").expect(200)).body as { mustChangePassword: boolean };
    expect(me.mustChangePassword).toBe(true);
  });

});

describe("사용자 프로필(소속·부서·직책/직급)", () => {
  let admin: Api;
  beforeAll(async () => {
    admin = await loginClient();
  });

  it("추가할 때 입력하고, 목록·수정·내 정보에 반영되며, 빈 값은 지워지고, 변경은 감사 로그에 남는다", async () => {
    const email = `${uniq("prof")}@example.com`;
    const created = (await admin.post("/users", { name: "프로필", email, role: "AUTHOR", password: PW, affiliation: " (주)가상전자 ", department: "체계개발팀", jobTitle: "책임연구원" }).expect(201)).body;
    expect(created).toMatchObject({ affiliation: "(주)가상전자", department: "체계개발팀", jobTitle: "책임연구원" }); // 앞뒤 공백 제거
    const listed = ((await admin.get("/users").expect(200)).body as { id: string; jobTitle: string | null }[]).find((u) => u.id === created.id)!;
    expect(listed.jobTitle).toBe("책임연구원");

    const updated = (await admin.patch(`/users/${created.id}`, { department: "품질보증팀", jobTitle: "" }).expect(200)).body;
    expect(updated).toMatchObject({ affiliation: "(주)가상전자", department: "품질보증팀", jobTitle: null }); // 빈 문자열은 지움, 안 보낸 항목은 그대로
    await admin.patch(`/users/${created.id}`, { affiliation: "x".repeat(101) }).expect(422);

    // 본인이 직접 고친다(이름·소속·부서·직책). 이메일·역할은 못 바꾼다.
    const token = (await login(email).expect(200)).body.accessToken as string;
    const me = await request(testServer).patch("/api/v1/auth/me").set("Authorization", `Bearer ${token}`).send({ name: "본인수정", jobTitle: "수석연구원", role: "ADMIN", email: "x@example.com" }).expect(200);
    expect(me.body).toMatchObject({ name: "본인수정", jobTitle: "수석연구원", role: "AUTHOR", email });
    const info = await request(testServer).get("/api/v1/auth/me").set("Authorization", `Bearer ${token}`).expect(200);
    expect(info.body).toMatchObject({ affiliation: "(주)가상전자", department: "품질보증팀", jobTitle: "수석연구원" });
    await request(testServer).patch("/api/v1/auth/me").set("Authorization", `Bearer ${token}`).send({}).expect(422);

    const logs = ((await admin.get(`/audit-logs?limit=200&q=${encodeURIComponent(created.id)}`).expect(200)).body as { action: string; detail: { changes?: Record<string, unknown> } | null }[]);
    expect(logs.some((l) => l.action === "USER_UPDATED" && l.detail?.changes?.department)).toBe(true);
    expect(logs.some((l) => l.action === "PROFILE_UPDATED")).toBe(true);
  });

  it("프로젝트 참여자 목록에도 소속·부서·직책이 나온다(서명자 입력에 쓴다)", async () => {
    const { project } = await createProjectWithDoc(admin, "SDD");
    const email = `${uniq("mem")}@example.com`;
    const u = (await admin.post("/users", { name: "참여자", email, role: "REVIEWER", password: PW, affiliation: "방위사업청", department: "사업관리팀", jobTitle: "사무관" }).expect(201)).body;
    await admin.post(`/projects/${project.id}/members`, { userId: u.id }).expect(201);
    const members = (await admin.get(`/projects/${project.id}/members`).expect(200)).body as { userId: string; affiliation: string; department: string; jobTitle: string }[];
    expect(members.find((m) => m.userId === u.id)).toMatchObject({ affiliation: "방위사업청", department: "사업관리팀", jobTitle: "사무관" });
  });
});
