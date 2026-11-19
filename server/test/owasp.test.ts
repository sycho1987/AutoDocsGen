import fs from "node:fs";
import path from "node:path";
import jwt from "jsonwebtoken";
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { Api, PNG_1X1, createProjectWithDoc, getDocumentDetail, loginClient, uniq } from "./helpers";
import { API_ROUTERS } from "../src/routes";
import { testServer } from "./server";

// OWASP Top 10:2025 · OWASP API Security Top 10(2023) 관점의 침투성 시험(공격자 입장에서 요청을 만들어 실제로 막히는지 확인한다).
// 점검표와 결과는 docs/security/owasp-review.md.

const PW = "pw12345678";
const SECRET = process.env.JWT_SECRET ?? "dev-only-secret-change-me";
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const ZERO = "00000000-0000-4000-8000-000000000000";

type Person = { id: string; email: string; token: string; call: (m: "get" | "post" | "put" | "patch" | "delete", p: string, b?: object) => request.Test };

async function person(admin: Api, role: string, join?: { projectId: string }): Promise<Person> {
  const email = `${uniq("o")}@example.com`;
  const user = (await admin.post("/users", { name: `${role} 공격자`, email, role, password: PW }).expect(201)).body as { id: string };
  if (join) await admin.post(`/projects/${join.projectId}/members`, { userId: user.id }).expect(201);
  const token = (await request(testServer).post("/api/v1/auth/login").send({ email, password: PW }).expect(200)).body.accessToken as string;
  const call = (method: "get" | "post" | "put" | "patch" | "delete", path: string, body?: object) => {
    const r = request(testServer)[method](`/api/v1${path}`).set("Authorization", `Bearer ${token}`);
    return body ? r.send(body) : r;
  };
  return { id: user.id, email, token, call };
}

describe("A07 인증 실패 · API2 취약한 인증: 토큰 위조", () => {
  let admin: Api;
  let author: Person;
  beforeAll(async () => {
    admin = await loginClient();
    author = await person(admin, "AUTHOR");
  });
  const withToken = (t: string) => request(testServer).get("/api/v1/users").set("Authorization", `Bearer ${t}`);

  it("서명 없는 토큰(alg=none), 다른 비밀키로 서명한 토큰, 만료된 토큰, 변조한 토큰은 모두 401이다", async () => {
    await withToken(`${b64({ alg: "none", typ: "JWT" })}.${b64({ id: author.id, role: "ADMIN" })}.`).expect(401);
    await withToken(jwt.sign({ id: author.id, role: "ADMIN" }, "wrong-secret")).expect(401);
    await withToken(jwt.sign({ id: author.id, role: "ADMIN", tv: 0 }, SECRET, { expiresIn: -10 })).expect(401);
    const good = author.token.split(".");
    await withToken(`${good[0]}.${b64({ id: author.id, role: "ADMIN" })}.${good[2]}`).expect(401);
  });

  it("올바른 비밀키로 서명해도 토큰 안의 역할(role) 주장은 믿지 않는다: 역할은 DB의 현재 값", async () => {
    const forged = jwt.sign({ id: author.id, role: "ADMIN", tv: 0 }, SECRET, { expiresIn: "1h" });
    await withToken(forged).expect(403); // 인증은 되지만 관리자 API는 거절
    await request(testServer).get("/api/v1/audit-logs").set("Authorization", `Bearer ${forged}`).expect(403);
  });

  it("존재하지 않는 사용자 id의 토큰은 401이고, HS256이 아닌 알고리즘으로 서명한 토큰은 거절한다", async () => {
    await withToken(jwt.sign({ id: ZERO, role: "ADMIN", tv: 0 }, SECRET)).expect(401);
    await withToken(jwt.sign({ id: author.id, role: "AUTHOR", tv: 0 }, SECRET, { algorithm: "HS512" })).expect(401);
  });

  it("로그인 실패 응답은 이메일이 없을 때와 비밀번호가 틀렸을 때 같다(계정 존재 여부를 알 수 없다)", async () => {
    const unknown = await request(testServer).post("/api/v1/auth/login").send({ email: `nobody-${Date.now()}@example.com`, password: "x".repeat(10) });
    const wrongPw = await request(testServer).post("/api/v1/auth/login").send({ email: author.email, password: "틀린비밀번호1" });
    expect(unknown.status).toBe(wrongPw.status);
    expect(unknown.body).toEqual(wrongPw.body);
  });
});

describe("A01 접근 통제 실패 · API1 객체 수준 권한: 다른 프로젝트의 자원", () => {
  let admin: Api;
  let outsider: Person;
  let project: { id: string };
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    admin = await loginClient();
    const { project: p, doc } = await createProjectWithDoc(admin, "SDD");
    project = p;
    ids.doc = doc.id;
    const sec = (await getDocumentDetail(admin, p.id, doc.id)).sections.find((s) => s.chapterNo === "2.1")!;
    ids.section = sec.id;
    const block = (await admin.post(`/sections/${sec.id}/blocks`, { blockType: "TEXT", scope: "LOCAL", orderIndex: 90 }).expect(201)).body;
    await admin.post(`/blocks/${block.id}/revisions`, { payload: { markdown: "비공개 내용" } }).expect(201);
    ids.block = block.id;
    const version = (await admin.post(`/documents/${doc.id}/versions`, { changeSummary: "시험" }).expect(201)).body;
    ids.version = version.id;
    ids.signer = (await admin.post(`/document-versions/${version.id}/signers`, { role: "AUTHOR", name: "서명자" }).expect(201)).body.id;
    await admin.post(`/projects/${p.id}/devices`, { id: uniq("HDEV"), name: "장비" }).expect(201);
    const devices = (await admin.get(`/projects/${p.id}/devices`).expect(200)).body as { id: string }[];
    ids.device = devices[0].id;
    ids.unit = (await admin.post(`/projects/${p.id}/devices/${ids.device}/units`, { level: "CSC", name: "CSC" }).expect(201)).body.id;
    const reqId = uniq("REQ");
    await admin.post(`/projects/${p.id}/requirements`, { id: reqId, category: "SFR" }).expect(201);
    ids.req = reqId;
    ids.link = (await admin.post("/traceability-links", { requirementId: reqId }).expect(201)).body.id;
    ids.schedule = (await admin.post(`/projects/${p.id}/schedule`, { kind: "MILESTONE", name: "회의", startDate: "2026-05-01" }).expect(201)).body.id;
    outsider = await person(admin, "AUTHOR"); // 이 프로젝트의 참여자가 아님
  });

  it("참여자가 아닌 사용자는 프로젝트 경로의 모든 조회·변경이 404이다", async () => {
    const P = `/projects/${project.id}`;
    for (const path of ["", "/documents", `/documents/${ids.doc}`, `/documents/${ids.doc}/progress`, "/schedule", "/progress", "/members", "/access", "/devices", "/blocks", "/traceability-matrix"]) {
      await outsider.call("get", `${P}${path}`).expect(404);
    }
    await outsider.call("post", `${P}/schedule`, { kind: "MILESTONE", name: "x", startDate: "2026-05-01" }).expect(404);
    await outsider.call("patch", `${P}/schedule/${ids.schedule}`, { name: "바꿈" }).expect(404);
    await outsider.call("delete", `${P}/schedule/${ids.schedule}`).expect(404);
    await outsider.call("delete", P).expect(404);
  });

  it("경로에 프로젝트가 없는 자원(블록·절·버전·서명자·장비·구성·추적 연결)도 id만 알아서는 접근할 수 없다", async () => {
    const denied = async (method: "get" | "post" | "put" | "patch" | "delete", path: string, body?: object) => {
      const res = await outsider.call(method, path, body);
      expect([403, 404], `${method.toUpperCase()} ${path} → ${res.status}`).toContain(res.status);
    };
    await denied("get", `/blocks/${ids.block}/revisions`);
    await denied("post", `/blocks/${ids.block}/revisions`, { payload: { markdown: "덮어쓰기" } });
    await denied("delete", `/blocks/${ids.block}`);
    await denied("post", `/sections/${ids.section}/blocks`, { blockType: "TEXT", scope: "LOCAL", orderIndex: 1 });
    await denied("get", `/document-versions/${ids.version}/preview`);
    await denied("get", `/document-versions/${ids.version}/checks`);
    await denied("get", `/document-versions/${ids.version}/signers`);
    await denied("post", `/document-versions/${ids.version}/signers`, { role: "AUTHOR", name: "x" });
    await denied("post", `/document-versions/${ids.version}/workflow`, { toState: "APPROVED" });
    await denied("post", `/documents/${ids.doc}/versions`, { changeSummary: "x" });
    await denied("post", `/signers/${ids.signer}/sign`);
    await denied("patch", `/signers/${ids.signer}`, { name: "바꿈" });
    await denied("delete", `/signers/${ids.signer}`);
    await denied("patch", `/units/${ids.unit}`, { name: "바꿈" });
    await denied("delete", `/units/${ids.unit}`);
    await denied("put", `/devices/${ids.device}/classification`, {});
    await denied("patch", `/traceability-links/${ids.link}`, { designId: null });
    await denied("delete", `/traceability-links/${ids.link}`);
    await denied("post", "/traceability-links", { requirementId: ids.req });
  });

  it("다른 프로젝트 경로에 이 프로젝트의 자원 id를 끼워 넣어도 거절된다(관리자도 마찬가지로 404)", async () => {
    const other = (await admin.post("/projects", { name: uniq("OTHER"), modelNo: "M-2" }).expect(201)).body as { id: string };
    await admin.patch(`/projects/${other.id}/schedule/${ids.schedule}`, { name: "침범" }).expect(404);
    await admin.delete(`/projects/${other.id}/schedule/${ids.schedule}`).expect(404);
    await admin.get(`/projects/${other.id}/documents/${ids.doc}`).expect(404);
    const items = (await admin.get(`/projects/${project.id}/schedule`).expect(200)).body.items as { name: string }[];
    expect(items.map((i) => i.name)).toContain("회의"); // 변조되지 않았다
  });

  it("추측할 수 없는 id가 아니어도(존재하지 않는 id) 정보가 새지 않고 일관되게 404이다", async () => {
    await outsider.call("get", `/blocks/${ZERO}/revisions`).expect(404);
    await outsider.call("get", `/document-versions/${ZERO}/preview`).expect(404);
  });
});

describe("API5 기능 수준 권한 · API3 객체 속성 수준 권한(과다 데이터 지정)", () => {
  let admin: Api;
  let author: Person;
  beforeAll(async () => {
    admin = await loginClient();
    author = await person(admin, "AUTHOR");
  });

  it("일반 사용자는 관리 기능(사용자·감사 로그)을 호출할 수 없다", async () => {
    for (const [m, p] of [["get", "/users"], ["post", "/users"], ["get", "/audit-logs"], ["get", "/audit-logs/actions"]] as const) {
      await author.call(m, p, m === "post" ? { name: "x", email: "x@example.com", role: "ADMIN", password: PW } : undefined).expect(403);
    }
  });

  it("내 정보 수정에 role·email·active 같은 필드를 끼워 넣어도 반영되지 않는다(권한 상승 불가)", async () => {
    await author.call("patch", "/auth/me", { name: "새 이름", role: "ADMIN", email: "hack@example.com", active: false, mustChangePassword: false }).expect(200);
    const me = (await author.call("get", "/auth/me").expect(200)).body;
    expect(me.name).toBe("새 이름");
    expect(me.role).toBe("AUTHOR");
    expect(me.email).toBe(author.email);
    await author.call("get", "/users").expect(403);
  });

  it("프로젝트 수정에 id·소유자 같은 필드를 끼워 넣어도 바뀌지 않는다", async () => {
    const mine = (await author.call("post", "/projects", { name: uniq("MINE"), modelNo: "M-9" }).expect(201)).body as { id: string };
    await author.call("patch", `/projects/${mine.id}`, { name: "수정", id: ZERO, isOwner: false, ownerId: ZERO, createdBy: ZERO }).expect(200);
    const after = (await author.call("get", `/projects/${mine.id}`).expect(200)).body;
    expect(after.id).toBe(mine.id);
    expect(after.name).toBe("수정");
    const members = (await author.call("get", `/projects/${mine.id}/members`).expect(200)).body as { userId: string; isOwner: boolean }[];
    expect(members.find((m) => m.userId === author.id)?.isOwner).toBe(true);
  });
});

describe("A05 인젝션 · A10 예외 상황 처리", () => {
  let admin: Api;
  beforeAll(async () => {
    admin = await loginClient();
  });

  it("SQL 메타문자가 든 검색·필터·값은 오류 없이 처리되고 데이터가 손상되지 않는다", async () => {
    const evil = "'; DROP TABLE users; --";
    await admin.get(`/audit-logs?q=${encodeURIComponent(evil)}&action=${encodeURIComponent(evil)}&targetType=${encodeURIComponent("' OR '1'='1")}`).expect(200);
    const project = (await admin.post("/projects", { name: evil, modelNo: "'--" }).expect(201)).body as { id: string; name: string };
    expect((await admin.get(`/projects/${project.id}`).expect(200)).body.name).toBe(evil);
    expect(((await admin.get("/users").expect(200)).body as unknown[]).length).toBeGreaterThan(0); // users 테이블이 살아 있다
  });

  it("잘못된 페이지 값·날짜·id 형식은 500이 아니라 4xx이거나 안전한 값으로 처리된다", async () => {
    for (const qs of ["limit=-5", "limit=abc", "offset=-1", "offset=1e9", "limit=99999999"]) {
      const res = await admin.get(`/audit-logs?${qs}`);
      expect(res.status, qs).toBeLessThan(500);
    }
    for (const qs of ["from=not-a-date", "to=zzz", "from=2026-13-45"]) {
      const res = await admin.get(`/audit-logs?${qs}`);
      expect(res.status, qs).toBeLessThan(500);
    }
    for (const path of ["/projects/not-a-uuid", `/projects/${"x".repeat(5000)}`, "/blocks/%00/revisions", "/document-versions/../../etc/passwd/preview"]) {
      const res = await admin.get(path);
      expect(res.status, path).toBeLessThan(500);
    }
  });

  it("JSON이 아닌 본문·깨진 JSON·배열 본문도 500이 아니다", async () => {
    const raw = (body: string, type: string) => request(testServer).post("/api/v1/projects").set("Authorization", `Bearer ${admin.token}`).set("Content-Type", type).send(body);
    expect((await raw("{깨진", "application/json")).status).toBeLessThan(500);
    expect((await raw("name=x", "application/x-www-form-urlencoded")).status).toBeLessThan(500);
    expect((await raw("[1,2,3]", "application/json")).status).toBeLessThan(500);
    expect((await raw("null", "application/json")).status).toBeLessThan(500);
  });

  it("이름에 HTML·스크립트가 있어도 문서 미리보기에서는 글자로 이스케이프된다(저장형 XSS 방지)", async () => {
    const xss = `<script>alert('x')</script><img src=x onerror=alert(1)>`;
    const { project, doc } = await createProjectWithDoc(admin, "SDD", { name: xss });
    const sec = (await getDocumentDetail(admin, project.id, doc.id)).sections.find((s) => s.chapterNo === "2.1")!;
    const block = (await admin.post(`/sections/${sec.id}/blocks`, { blockType: "TEXT", scope: "LOCAL", orderIndex: 90 }).expect(201)).body;
    await admin.post(`/blocks/${block.id}/revisions`, { payload: { markdown: `${xss}\n\n[링크](javascript:alert(1))` } }).expect(201);
    const version = (await admin.post(`/documents/${doc.id}/versions`, { changeSummary: xss }).expect(201)).body;
    const html = (await admin.get(`/document-versions/${version.id}/preview`).expect(200)).text;
    expect(html).not.toContain("<script>alert('x')</script>");
    expect(html).not.toMatch(/<img[^>]+onerror/i);
    expect(html).not.toMatch(/href="javascript:/i);
    expect(html).toContain("Content-Security-Policy");
  });

  it("일정 이름에 줄바꿈·간트 문법 문자를 넣어도 도식 코드에 새 줄(주입)이 생기지 않는다", async () => {
    const { project, doc } = await createProjectWithDoc(admin, "SDP");
    await admin.post(`/projects/${project.id}/schedule`, { kind: "TASK", groupName: "빌드\nsection 침투", name: "작업\n  x :t9, 2026-01-01, 1d", startDate: "2026-03-01", endDate: "2026-03-31" }).expect(201);
    const detail = (await admin.get(`/projects/${project.id}/documents/${doc.id}`).expect(200)).body as { sections: { chapterNo: string; blocks: { latestRevision: { payload: { mermaidSource?: string } } | null }[] }[] };
    const src = detail.sections.find((s) => s.chapterNo === "6")!.blocks.map((b) => b.latestRevision?.payload?.mermaidSource).find(Boolean)!;
    const lines = src.split("\n");
    expect(lines.filter((l) => /^\s*section /.test(l)).length).toBe(1); // 침투한 section 줄이 없다
    expect(lines.some((l) => /^\s*x :t9/.test(l))).toBe(false);
  });
});

describe("API4 자원 소비 제한 · API7 SSRF · A02 보안 설정 오류", () => {
  let admin: Api;
  beforeAll(async () => {
    admin = await loginClient();
  });

  it("본문 크기 제한(기본 100KB)을 넘는 요청은 거절된다", async () => {
    const big = { payload: { markdown: "A".repeat(300_000) } };
    const { doc } = await createProjectWithDoc(admin, "SDD");
    const res = await admin.post(`/documents/${doc.id}/versions`, { changeSummary: big.payload.markdown });
    expect(res.status).toBe(413);
  });

  it("업로드 파일 크기 제한을 넘는 이미지는 거절된다(메모리 소진 방지)", async () => {
    const { project, doc } = await createProjectWithDoc(admin, "SDD");
    const sec = (await getDocumentDetail(admin, project.id, doc.id)).sections.find((s) => s.chapterNo === "2.1")!;
    const block = (await admin.post(`/sections/${sec.id}/blocks`, { blockType: "IMAGE", scope: "LOCAL", orderIndex: 90 }).expect(201)).body;
    const huge = Buffer.concat([PNG_1X1, Buffer.alloc(30 * 1024 * 1024)]);
    const res = await admin.post(`/blocks/${block.id}/revisions/image`).attach("file", huge, { filename: "x.png", contentType: "image/png" });
    expect([413, 422]).toContain(res.status);
  });

  it("경로 조작으로 서버의 다른 파일을 읽을 수 없다(/assets, /exports)", async () => {
    for (const name of ["..%2f..%2fpackage.json", "%2e%2e%2f%2e%2e%2fetc%2fpasswd", "....//....//etc/passwd", "x.png%00.html"]) {
      const res = await admin.get(`/assets/${name}`);
      expect([400, 403, 404, 422], name).toContain(res.status);
      expect(res.text ?? "").not.toMatch(/root:|"name"\s*:\s*"autodocsgen/);
    }
    const res = await admin.get("/exports/..%2f..%2fetc%2fpasswd/file");
    expect([400, 403, 404, 422]).toContain(res.status);
  });

  it("허용하지 않은 출처(Origin)에는 CORS 허용 헤더를 주지 않는다", async () => {
    const res = await request(testServer).options("/api/v1/projects").set("Origin", "https://evil.example").set("Access-Control-Request-Method", "GET");
    expect(res.headers["access-control-allow-origin"]).not.toBe("https://evil.example");
    expect(res.headers["access-control-allow-origin"]).not.toBe("*");
  });

  it("도식 AI 초안은 외부 주소의 LLM을 허용 설정 없이 쓸 수 없다(문서 내용 외부 전송 방지)", async () => {
    const { llmConfig } = await import("../src/services/diagramLlm");
    expect(() => llmConfig({ OLLAMA_URL: "http://evil.example:11434" } as NodeJS.ProcessEnv)).toThrow(/127\.0\.0\.1|OLLAMA_ALLOW_REMOTE/);
    expect(() => llmConfig({ OLLAMA_URL: "http://127.0.0.1:11434" } as NodeJS.ProcessEnv)).not.toThrow();
    expect(() => llmConfig({ OLLAMA_URL: "http://127.0.0.1.evil.example:11434" } as NodeJS.ProcessEnv)).toThrow();
  });

  it("오류 응답에는 스택·경로·SQL이 없고, 분류되지 않은 경로는 거절된다", async () => {
    const res = await request(testServer).get("/api/v1/does-not-exist").set("Authorization", `Bearer ${admin.token}`);
    expect([403, 404]).toContain(res.status); // 분류되지 않은 경로는 접근 통제가 먼저 거절한다(403)
    expect(JSON.stringify(res.body)).not.toMatch(/node_modules|\/Users\/|SELECT |at \w+\.<anonymous>/);
  });
});

describe("API6 민감한 업무 흐름: 승인·서명 우회", () => {
  let admin: Api;
  beforeAll(async () => {
    admin = await loginClient();
  });

  it("작성자는 승인 단계로 건너뛸 수 없고, 서명은 한 번만 되며, 이미 확정된 버전의 상태를 임의로 되돌릴 수 없다", async () => {
    const { project, doc } = await createProjectWithDoc(admin, "SDD");
    const author = await person(admin, "AUTHOR", { projectId: project.id });
    const version = (await author.call("post", `/documents/${doc.id}/versions`, { changeSummary: "확정" }).expect(201)).body;
    await author.call("post", `/document-versions/${version.id}/workflow`, { toState: "APPROVED" }).expect(403);
    const signer = (await author.call("post", `/document-versions/${version.id}/signers`, { role: "AUTHOR", name: "작성자" }).expect(201)).body;
    await author.call("post", `/signers/${signer.id}/sign`).expect(201);
    const again = await author.call("post", `/signers/${signer.id}/sign`);
    expect([409, 422]).toContain(again.status);
    const skip = await admin.post(`/document-versions/${version.id}/workflow`, { toState: "BASELINED" });
    expect(skip.status).toBeGreaterThanOrEqual(400); // 단계를 건너뛰는 전이는 거절
  });
});

describe("조치한 통제의 확인", () => {
  it("잘못된 날짜 필터는 422이고, 올바른 날짜는 통과한다", async () => {
    const admin = await loginClient();
    for (const qs of ["from=not-a-date", "to=zzz", "from=2026-13-45"]) expect((await admin.get(`/audit-logs?${qs}`)).status, qs).toBe(422);
    await admin.get("/audit-logs?from=2026-01-01&to=2026-12-31").expect(200);
  });

  it("업로드 크기 초과는 413이다", async () => {
    const admin = await loginClient();
    const { project, doc } = await createProjectWithDoc(admin, "SDD");
    const sec = (await getDocumentDetail(admin, project.id, doc.id)).sections.find((s) => s.chapterNo === "2.1")!;
    const block = (await admin.post(`/sections/${sec.id}/blocks`, { blockType: "IMAGE", scope: "LOCAL", orderIndex: 90 }).expect(201)).body;
    const huge = Buffer.concat([PNG_1X1, Buffer.alloc(30 * 1024 * 1024)]);
    await admin.post(`/blocks/${block.id}/revisions/image`).attach("file", huge, { filename: "x.png", contentType: "image/png" }).expect(413);
  });

  it("비용이 큰 작업의 사용자별 요청 한도: 한도를 넘으면 429와 Retry-After, 다른 사용자는 영향이 없다", async () => {
    const { createHeavyLimiter } = await import("../src/loginRateLimit");
    const limiter = createHeavyLimiter({ max: 2, windowMs: 60_000 });
    const run = (userId: string) => {
      const res: { code?: number; headers: Record<string, string> } = { headers: {} };
      let passed = false;
      const response = {
        setHeader: (k: string, v: string) => void (res.headers[k] = v),
        status: (c: number) => ({ json: () => void (res.code = c) }),
      };
      limiter({ user: { id: userId }, ip: "1.1.1.1" } as never, response as never, () => void (passed = true));
      return { passed, ...res };
    };
    expect(run("u1").passed).toBe(true);
    expect(run("u1").passed).toBe(true);
    const blocked = run("u1");
    expect(blocked.passed).toBe(false);
    expect(blocked.code).toBe(429);
    expect(blocked.headers["Retry-After"]).toBeTruthy();
    expect(run("u2").passed).toBe(true); // 사용자별 제한이다
  });

  it("운영에서는 JWT 비밀키를 반드시 지정해야 하고 32자 이상이어야 한다", async () => {
    const { resolveJwtSecret } = await import("../src/auth");
    expect(() => resolveJwtSecret({ NODE_ENV: "production" })).toThrow(/필요/);
    expect(() => resolveJwtSecret({ NODE_ENV: "production", JWT_SECRET: "short" })).toThrow(/짧/);
    expect(resolveJwtSecret({ NODE_ENV: "production", JWT_SECRET: "x".repeat(32) })).toHaveLength(32);
    expect(resolveJwtSecret({ NODE_ENV: "development", JWT_SECRET: "short" })).toBe("short"); // 개발은 제한하지 않는다
  });

  it("HTTPS 요청에만 HSTS가 붙고, HTTP(개발)에는 붙지 않는다", async () => {
    const { securityHeaders } = await import("../src/securityHeaders");
    const headers = (secure: boolean) => {
      const h: Record<string, string> = {};
      securityHeaders({ path: "/api/x", secure } as never, { setHeader: (k: string, v: string) => void (h[k] = v) } as never, () => undefined);
      return h;
    };
    expect(headers(true)["Strict-Transport-Security"]).toMatch(/max-age=\d+/);
    expect(headers(false)["Strict-Transport-Security"]).toBeUndefined();
  });
});

describe("API9 부적절한 인벤토리 관리: API 명세와 실제 라우트", () => {
  const norm = (p: string) => p.replace(/\{[^}]+\}/g, "{}").replace(/:[A-Za-z]+/g, "{}");
  const specPaths = () => {
    const yaml = fs.readFileSync(path.resolve(__dirname, "../../api/openapi.yaml"), "utf8");
    return new Set([...yaml.matchAll(/^ {2}(\/[^\s:]+):/gm)].map((m) => norm(m[1])));
  };
  const routePaths = () => {
    const out = new Set<string>();
    for (const { prefix, router } of API_ROUTERS) {
      for (const layer of (router as unknown as { stack: { route?: { path: string } }[] }).stack) {
        if (layer.route) out.add(norm(prefix + (layer.route.path === "/" ? "" : layer.route.path)));
      }
    }
    return out;
  };

  it("실제로 있는 모든 경로가 api/openapi.yaml에 문서화되어 있다(새 라우트를 만들면 명세도 함께 고친다)", () => {
    const spec = specPaths();
    const missing = [...routePaths()].filter((p) => !spec.has(p)).sort();
    expect(missing).toEqual([]);
  });

  it("명세에만 있고 실제로는 없는 경로(지워진 라우트)도 없다", () => {
    const routes = routePaths();
    const stale = [...specPaths()].filter((p) => !routes.has(p) && !p.startsWith("/auth")).sort();
    expect(stale).toEqual([]);
  });
});
