import fs from "fs";
import request from "supertest";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { pool } from "../src/db";
import { createLoginLimiter } from "../src/loginRateLimit";
import { CHROME_PATH } from "../src/services/chrome";
import { ASSET_DIR, assetNameOf, sniffImage } from "../src/services/uploads";
import { PNG_1X1 } from "./fixtures";
import { Api, createProjectWithDoc, getDocumentDetail, loginClient, uniq } from "./helpers";
import { testServer } from "./server";

const PW = "pw12345678";
const loginAs = (email: string) => request(testServer).post("/api/v1/auth/login").send({ email, password: PW });
async function person(admin: Api, projectId?: string) {
  const email = `${uniq("s")}@example.com`;
  const user = (await admin.post("/users", { name: "보안 시험", email, role: "AUTHOR", password: PW }).expect(201)).body as { id: string };
  if (projectId) await admin.post(`/projects/${projectId}/members`, { userId: user.id }).expect(201);
  const token = (await loginAs(email).expect(200)).body.accessToken as string;
  const call = (method: "get" | "post", path: string, body?: object) => {
    const r = request(testServer)[method](`/api/v1${path}`).set("Authorization", `Bearer ${token}`);
    return body ? r.send(body) : r;
  };
  return { token, call };
}

describe("업로드 검증", () => {
  it("파일 내용으로 이미지 종류를 판별하고, 스크립트가 들어갈 수 있는 형식은 받지 않는다", () => {
    expect(sniffImage(PNG_1X1)?.ext).toBe("png");
    expect(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]))?.ext).toBe("jpg");
    expect(sniffImage(Buffer.from("GIF89a....."))?.ext).toBe("gif");
    expect(sniffImage(Buffer.from("RIFF....WEBPVP8 "))?.ext).toBe("webp");
    expect(sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))).toBeNull();
    expect(sniffImage(Buffer.from("<html><script>x</script></html>"))).toBeNull();
  });

  it("assetUrl은 우리가 발급한 형식만 인정한다(경로 조작·외부 주소 거부)", () => {
    const uuid = "123e4567-e89b-12d3-a456-426614174000";
    expect(assetNameOf(`/assets/${uuid}.png`)).toBe(`${uuid}.png`);
    expect(assetNameOf(`/uploads/${"a".repeat(32)}`)).toBe("a".repeat(32));
    for (const bad of ["http://evil.example/x.png", "/assets/../../etc/passwd", `/assets/${uuid}.svg`, "/assets/x.png", "//evil/x", `/assets/${uuid}.png?x=1`, 5, null]) expect(assetNameOf(bad), String(bad)).toBeNull();
  });
});

describe("업로드·이미지 접근", () => {
  let admin: Api;
  let project: { id: string };
  beforeAll(async () => {
    admin = await loginClient();
    ({ project } = await createProjectWithDoc(admin, "SDD"));
  });
  const upload = (token: string, blockId: string, data: Buffer, filename: string) =>
    request(testServer).post(`/api/v1/blocks/${blockId}/revisions/image`).set("Authorization", `Bearer ${token}`).attach("file", data, filename);
  const newImageBlock = async () => (await admin.post(`/projects/${project.id}/blocks`, { blockType: "IMAGE" }).expect(201)).body as { id: string };

  it("이미지가 아닌 파일(SVG·HTML·텍스트)은 확장자가 .png여도 422이고, 저장되지 않는다", async () => {
    const block = await newImageBlock();
    const before = fs.readdirSync(ASSET_DIR).length;
    await upload(admin.token, block.id, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), "evil.png").expect(422);
    await upload(admin.token, block.id, Buffer.from("<html><body onload=alert(1)>"), "x.png").expect(422);
    await upload(admin.token, block.id, Buffer.from("그냥 텍스트"), "a.png").expect(422);
    expect(fs.readdirSync(ASSET_DIR).length).toBe(before);
  });

  it("저장한 이미지는 로그인한 프로젝트 참여자만 받을 수 있고, 안전한 헤더로 내려간다", async () => {
    const block = await newImageBlock();
    const res = await upload(admin.token, block.id, PNG_1X1, "../../evil name.png").expect(201); // 파일 이름은 쓰지 않는다
    const url = res.body.payload.assetUrl as string;
    expect(url).toMatch(/^\/assets\/[0-9a-f-]{36}\.png$/);

    const member = await person(admin, project.id);
    const outsider = await person(admin);
    const ok = await member.call("get", url).expect(200);
    expect(ok.headers["content-type"]).toBe("image/png");
    expect(ok.headers["x-content-type-options"]).toBe("nosniff");
    expect(ok.headers["content-security-policy"]).toContain("default-src 'none'");
    await outsider.call("get", url).expect(404); // 참여자가 아니면 존재를 알리지 않는다
    await request(testServer).get(`/api/v1${url}`).expect(401);
    await admin.get(url).expect(200); // 전체 관리자
    await member.call("get", "/assets/not-a-valid-name").expect(404);
  });

  it("공개 /uploads 경로는 없다(예전에는 로그인 없이 받을 수 있었다)", async () => {
    const block = await newImageBlock();
    const res = await upload(admin.token, block.id, PNG_1X1, "p.png").expect(201);
    const name = String(res.body.payload.assetUrl).split("/").pop()!;
    for (const p of [`/uploads/${name}`, `/uploads/assets/${name}`]) expect((await request(testServer).get(p)).status, p).toBe(404);
  });

  it("revision에 임의의 assetUrl을 넣을 수 없다", async () => {
    const block = await newImageBlock();
    for (const assetUrl of ["http://169.254.169.254/latest/meta-data", "file:///etc/passwd", '/assets/x" onerror="alert(1)', "/uploads/../.env"]) {
      await admin.post(`/blocks/${block.id}/revisions`, { payload: { assetUrl } }).expect(422);
    }
  });

  it("엑셀 업로드는 zip(.xlsx)만 받는다", async () => {
    const sec = (await getDocumentDetail(admin, project.id, (await admin.get(`/projects/${project.id}/documents`).expect(200)).body[0].id)).sections.find((s) => s.chapterNo === "2.1")!;
    const block = (await admin.post(`/sections/${sec.id}/blocks`, { blockType: "TABLE", scope: "LOCAL", orderIndex: 80 }).expect(201)).body;
    await request(testServer).post(`/api/v1/blocks/${block.id}/revisions/table-import`).set("Authorization", `Bearer ${admin.token}`).attach("file", Buffer.from("a,b\n1,2"), "x.xlsx").expect(422);
  });
});

describe.skipIf(!CHROME_PATH)("내보내기 파일 접근", () => {
  it("내보내기 결과는 요청한 본인(또는 관리자)만 받을 수 있다", async () => {
    const admin = await loginClient();
    const { project, doc } = await createProjectWithDoc(admin, "SDD");
    const version = (await admin.post(`/documents/${doc.id}/versions`, { changeSummary: "x" }).expect(201)).body;
    const owner = await person(admin, project.id);
    const other = await person(admin, project.id);
    const job = (await owner.call("post", `/document-versions/${version.id}/exports`, {}).expect(202)).body as { id: string };
    let status = "";
    for (let i = 0; i < 60 && status !== "DONE"; i++) {
      status = (await owner.call("get", `/exports/${job.id}`).expect(200)).body.status;
      if (status === "FAILED") throw new Error("PDF 생성 실패");
      if (status !== "DONE") await new Promise((r) => setTimeout(r, 1000));
    }
    expect(status).toBe("DONE");
    const file = await owner.call("get", `/exports/${job.id}/file`).expect(200);
    expect(file.headers["content-type"]).toBe("application/pdf");
    await other.call("get", `/exports/${job.id}`).expect(404);
    await other.call("get", `/exports/${job.id}/file`).expect(404);
    await request(testServer).get(`/api/v1/exports/${job.id}/file`).expect(401);
    await admin.get(`/exports/${job.id}/file`).expect(200);
    expect((await request(testServer).get(`/uploads/export-${job.id}.pdf`)).status).toBe(404);
  }, 120_000);
});

describe("문서 HTML(미리보기·PDF)", () => {
  it("본문이 외부 주소의 이미지를 가리켜도 불러오지 못하도록 CSP가 붙어 있다(PDF 서버의 내부망 요청 방지)", async () => {
    const admin = await loginClient();
    const { project, doc } = await createProjectWithDoc(admin, "SDD");
    const sec = (await getDocumentDetail(admin, project.id, doc.id)).sections.find((s) => s.chapterNo === "2.1")!;
    const block = (await admin.post(`/sections/${sec.id}/blocks`, { blockType: "TEXT", scope: "LOCAL", orderIndex: 70 }).expect(201)).body;
    await admin.post(`/blocks/${block.id}/revisions`, { payload: { markdown: "![x](http://169.254.169.254/latest/meta-data) <script>alert(1)</script>" } }).expect(201);
    const version = (await admin.post(`/documents/${doc.id}/versions`, { changeSummary: "x" }).expect(201)).body;
    const html = (await admin.get(`/document-versions/${version.id}/preview`).expect(200)).text;
    expect(html).toMatch(/<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:/);
    expect(html).not.toContain("<script>alert(1)</script>"); // 마크다운 안의 HTML은 이스케이프된다
  });
});

describe("응답 헤더·오류·접근 제한", () => {
  it("보안 헤더가 붙고 서버 종류(X-Powered-By)는 알리지 않는다", async () => {
    const res = await request(testServer).get("/health").expect(200);
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-frame-options"]).toBe("DENY");
    expect(res.headers["referrer-policy"]).toBe("no-referrer");
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["content-security-policy"]).toContain("script-src 'self'");
    const api = await request(testServer).get("/api/v1/projects");
    expect(api.headers["content-security-policy"]).toBeUndefined(); // CSP는 화면(HTML)에만
  });

  it("/health는 DB에 닿지 못하면 503과 원문 없는 상태만 돌려준다", async () => {
    expect((await request(testServer).get("/health").expect(200)).body).toEqual({ status: "ok" });
    const spy = vi.spyOn(pool, "query").mockRejectedValueOnce(new Error("connect ECONNREFUSED 10.0.0.9:5432"));
    const quiet = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      const res = await request(testServer).get("/health").expect(503);
      expect(res.body).toEqual({ status: "unavailable" });
      expect(res.text).not.toContain("ECONNREFUSED");
    } finally {
      spy.mockRestore();
      quiet.mockRestore();
    }
    await request(testServer).get("/health").expect(200);
  });

  it("IP별 로그인 시도 제한이 있다(초과하면 429와 Retry-After)", async () => {
    const limiter = createLoginLimiter({ max: 3, windowMs: 60_000 });
    const calls: number[] = [];
    const run = () =>
      new Promise<void>((resolve) => {
        const res = { setHeader: () => {}, status(code: number) { calls.push(code); return { json: () => resolve() }; } };
        limiter({ ip: "10.0.0.1" } as never, res as never, () => { calls.push(200); resolve(); });
      });
    for (let i = 0; i < 5; i++) await run();
    expect(calls).toEqual([200, 200, 200, 429, 429]);
    limiter.reset();
    calls.length = 0;
    await run();
    expect(calls).toEqual([200]);
  });

  it("다른 프로젝트의 설계·시험·장비를 추적 연결에 끼워 넣을 수 없다", async () => {
    const admin = await loginClient();
    const a = (await admin.post("/projects", { name: uniq("A") }).expect(201)).body as { id: string };
    const b = (await admin.post("/projects", { name: uniq("B") }).expect(201)).body as { id: string };
    const req = uniq("R-A");
    await admin.post(`/projects/${a.id}/requirements`, { id: req, category: "SFR" }).expect(201);
    const foreignDesign = uniq("D-B");
    const foreignTest = uniq("T-B");
    await admin.post(`/projects/${b.id}/design-items`, { id: foreignDesign, type: "STRUCTURE" }).expect(201);
    await admin.post(`/projects/${b.id}/test-cases`, { id: foreignTest }).expect(201);
    await admin.post("/traceability-links", { requirementId: req, designId: foreignDesign }).expect(422);
    await admin.post("/traceability-links", { requirementId: req, testId: foreignTest }).expect(422);
    const ownDesign = uniq("D-A");
    await admin.post(`/projects/${a.id}/design-items`, { id: ownDesign, type: "STRUCTURE" }).expect(201);
    await admin.post("/traceability-links", { requirementId: req, designId: ownDesign }).expect(201);
  });

  it("서버 내부 오류의 원문은 사용자에게 보내지 않는다", async () => {
    const { pool } = await import("../src/db");
    const admin = await loginClient();
    const project = (await admin.post("/projects", { name: uniq("ERR") }).expect(201)).body as { id: string };
    await pool.query(`ALTER TABLE test_cases RENAME TO test_cases_tmp`); // 일부러 DB를 망가뜨려 500을 만든다
    try {
      const res = await admin.get(`/projects/${project.id}/test-cases`);
      expect(res.status).toBe(500);
      expect(JSON.stringify(res.body)).not.toMatch(/test_cases|SQL|no such table|select/i);
      expect(res.body.detail).toMatch(/서버에서 오류/);
    } finally {
      await pool.query(`ALTER TABLE test_cases_tmp RENAME TO test_cases`);
    }
  });
});
