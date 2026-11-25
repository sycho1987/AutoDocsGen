// 2026-11-13 보안 점검에서 재현한 취약점의 회귀 시험(docs/status/history.md 4.1의 19~21번).
//  - 경로 대소문자로 접근 통제 규칙을 우회하지 못한다
//  - 다른 프로젝트의 장비에 쓰지 못한다(장비·산출 파일 엑셀 가져오기, 외부 라이브러리)
//  - 프로젝트 이전 파일의 payload.svg를 믿지 않는다
//  - 남의 이름으로 등록하지 못한다, 다른 프로젝트의 것을 참조로 걸지 못한다, 모양이 틀린 블록은 저장되지 않는다(22~24번)
//  - 추가 점검(27번): 경로를 바꾸는 식별자, 서명 후 서명자 수정, API 응답 캐시, 감사 기록 보강
//  - 낮음 항목(26번): 계정 존재 노출, 비밀번호 변경 시도 제한, 엑셀 양식·장비 중복의 500, 남의 이미지 이름 재사용, 본인 역할 변경
import crypto from "crypto";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { pool } from "../src/db";
import { API_ROUTERS } from "../src/routes";
import { authRouter } from "../src/routes/auth";
import { CHROME_PATH } from "../src/services/chrome";
import { PNG_1X1 } from "./fixtures";
import { Api, createProjectWithDoc, getDocumentDetail, loginClient, uniq } from "./helpers";
import { testServer } from "./server";

const PW = "pw12345678";

async function person(admin: Api, role: string, join?: { projectId: string }) {
  const email = `${uniq("reg")}@example.com`;
  const user = (await admin.post("/users", { name: `${role} 회귀 시험`, email, role, password: PW }).expect(201)).body as { id: string };
  if (join) await admin.post(`/projects/${join.projectId}/members`, { userId: user.id }).expect(201);
  const token = (await request(testServer).post("/api/v1/auth/login").send({ email, password: PW }).expect(200)).body.accessToken as string;
  const call = (method: "get" | "post" | "patch" | "delete", path: string, body?: object) => {
    const r = request(testServer)[method](`/api/v1${path}`).set("Authorization", `Bearer ${token}`);
    return body ? r.send(body) : r;
  };
  return { id: user.id, token, call };
}

const binary = (r: request.Test) =>
  r.buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on("data", (c: Buffer) => chunks.push(c));
    res.on("end", () => cb(null, Buffer.concat(chunks)));
  });

async function xlsx(rows: string[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("S");
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const upload = (path: string, token: string, file: Buffer) =>
  request(testServer).post(`/api/v1${path}`).set("Authorization", `Bearer ${token}`).attach("file", file, "data.xlsx");

let admin: Api;
beforeAll(async () => {
  admin = await loginClient();
});

describe("경로 대소문자", () => {
  it("모든 라우터가 대소문자를 구분한다(새 라우터는 Router({ caseSensitive: true })로 만든다)", () => {
    const loose: string[] = [];
    for (const router of [authRouter, ...API_ROUTERS.map((r) => r.router)]) {
      for (const layer of (router as unknown as { stack: { route?: { path: string }; regexp: RegExp }[] }).stack) {
        if (layer.route && layer.regexp.flags.includes("i")) loose.push(String(layer.route.path));
      }
    }
    expect(loose).toEqual([]);
  });

  it("대문자를 섞은 경로로 소유자 전용 규칙·하위 id 확인을 지나칠 수 없다", async () => {
    const A = await createProjectWithDoc(admin, "SDD");
    const B = await createProjectWithDoc(admin, "SDD");
    const reviewer = await person(admin, "REVIEWER", { projectId: A.project.id });
    const author = await person(admin, "AUTHOR", { projectId: A.project.id });

    // 소유자 전용: 이전 파일, 참여자 변경, 참여 후보
    await reviewer.call("get", `/projects/${A.project.id}/package`).expect(403);
    await reviewer.call("get", `/projects/${A.project.id}/Package`).expect(404);
    await reviewer.call("get", `/projects/${A.project.id}/Member-candidates`).expect(404);
    await author.call("patch", `/projects/${A.project.id}/Members/${author.id}`, { isOwner: true }).expect(404);
    expect((await author.call("get", `/projects/${A.project.id}/access`).expect(200)).body.isOwner).toBe(false);
    await request(testServer).get("/API/V1/projects").set("Authorization", `Bearer ${author.token}`).expect(404);

    // 다른 프로젝트의 문서 id를 끼워 넣기
    await author.call("get", `/projects/${A.project.id}/Documents/${B.doc.id}/checks`).expect(404);
    await author.call("post", `/projects/${A.project.id}/Documents/${B.doc.id}/sections`, { chapterNo: "99", title: "침입" }).expect(404);
    expect((await getDocumentDetail(admin, B.project.id, B.doc.id)).sections.some((s) => s.chapterNo === "99")).toBe(false);
  });
});

describe("다른 프로젝트의 장비에 쓰기", () => {
  it("장비 엑셀 가져오기는 다른 프로젝트가 쓰는 식별자를 덮어쓰지 않고, 자기 프로젝트의 장비는 갱신한다", async () => {
    const victim = await createProjectWithDoc(admin, "SDD");
    const attacker = await person(admin, "AUTHOR");
    const mine = (await attacker.call("post", "/projects", { name: uniq("ATT") }).expect(201)).body as { id: string };
    const theirs = uniq("DEV");
    const own = uniq("OWN");
    await admin.post(`/projects/${victim.project.id}/devices`, { id: theirs, name: "원래 이름" }).expect(201);
    await attacker.call("post", `/projects/${mine.id}/devices`, { id: own, name: "처음 이름" }).expect(201);

    const res = await upload(`/projects/${mine.id}/devices/import`, attacker.token, await xlsx([["식별자", "이름", "용도", "도면", "부품"], [theirs, "바꾼 이름", "", "", ""], [own, "고친 이름", "", "D-1", ""], [uniq("NEW"), "새 장비", "", "", ""]])).expect(200);
    expect(res.body.importedCount).toBe(2);
    expect(res.body.skippedRows).toHaveLength(1);
    const row = (await pool.query(`SELECT project_id AS p, name FROM devices WHERE id = $1`, [theirs])).rows[0];
    expect(row).toMatchObject({ p: victim.project.id, name: "원래 이름" });
    expect((await pool.query(`SELECT name, drawing_no AS d FROM devices WHERE id = $1`, [own])).rows[0]).toMatchObject({ name: "고친 이름", d: "D-1" });
  });

  it("외부 라이브러리·산출 파일은 자기 프로젝트의 장비에만 붙일 수 있다", async () => {
    const victim = await createProjectWithDoc(admin, "SDD");
    const attacker = await person(admin, "AUTHOR");
    const mine = (await attacker.call("post", "/projects", { name: uniq("ATT") }).expect(201)).body as { id: string };
    const theirs = uniq("DEV");
    const own = uniq("OWN");
    await admin.post(`/projects/${victim.project.id}/devices`, { id: theirs, name: "남의 장비" }).expect(201);
    await attacker.call("post", `/projects/${mine.id}/devices`, { id: own, name: "내 장비" }).expect(201);

    await attacker.call("post", `/projects/${mine.id}/external-libraries`, { deviceId: theirs, name: "lib", libraryType: "OTHER" }).expect(422);
    await attacker.call("post", `/projects/${mine.id}/external-libraries`, { deviceId: own, name: "lib", libraryType: "OTHER" }).expect(201);
    expect((await admin.get(`/projects/${victim.project.id}/external-libraries`).expect(200)).body).toEqual([]);

    const res = await upload(`/projects/${mine.id}/artifact-files/import`, attacker.token, await xlsx([["device", "file", "ver", "sum", "loc"], [theirs, "evil.bin", "1", "", "1"], [own, "ok.bin", "1", "", "1"]])).expect(200);
    expect(res.body.importedCount).toBe(1);
    expect(res.body.skippedRows).toHaveLength(1);
    expect((await admin.get(`/projects/${victim.project.id}/artifact-files`).expect(200)).body).toEqual([]);
  });
});

describe("프로젝트 이전 파일의 payload", () => {
  const EVIL = `<img src=x onerror="alert(1)"><script>alert(1)</script>`;

  async function tamperedPackage(change: (payload: Record<string, unknown>) => void): Promise<Buffer> {
    const src = await createProjectWithDoc(admin, "SDD");
    const detail = await getDocumentDetail(admin, src.project.id, src.doc.id);
    const sec = detail.sections.find((s) => !s.locked && s.blocks.length === 0) ?? detail.sections[detail.sections.length - 1];
    const blk = (await admin.post(`/sections/${sec.id}/blocks`, { blockType: "DIAGRAM", scope: "LOCAL", orderIndex: 0 }).expect(201)).body as { id: string };
    // Chrome이 없으면 도식 저장(서버 렌더링)이 안 되므로 리비전을 직접 넣는다.
    await pool.query(`INSERT INTO content_block_revisions (block_id, revision_no, payload) VALUES ($1, 1, $2)`, [blk.id, { mermaidSource: "flowchart TD\n A-->B", caption: "회귀 도식" }]);
    const pkg = (await binary(admin.get(`/projects/${src.project.id}/package`) as unknown as request.Test).expect(200)).body as Buffer;
    const zip = await JSZip.loadAsync(pkg);
    const data = JSON.parse(await zip.file("data.json")!.async("string"));
    let touched = 0;
    for (const r of data.tables.content_block_revisions as { payload: unknown }[]) {
      const text = typeof r.payload === "string";
      const p = (text ? JSON.parse(r.payload as string) : r.payload) as Record<string, unknown>;
      if (p && p.caption === "회귀 도식") {
        change(p);
        r.payload = text ? JSON.stringify(p) : p;
        touched++;
      }
    }
    expect(touched).toBe(1);
    const buf = Buffer.from(JSON.stringify(data), "utf8");
    zip.file("data.json", buf);
    const manifest = JSON.parse(await zip.file("manifest.json")!.async("string"));
    manifest.files["data.json"] = { sha256: crypto.createHash("sha256").update(buf).digest("hex"), bytes: buf.length };
    zip.file("manifest.json", JSON.stringify(manifest));
    return zip.generateAsync({ type: "nodebuffer" });
  }

  const importNew = (pkg: Buffer) =>
    request(testServer).post("/api/v1/project-imports").set("Authorization", `Bearer ${admin.token}`).attach("package", pkg, { filename: "p.zip", contentType: "application/zip" }).field("mode", "new").field("newName", uniq("IMP"));

  it("파일에 든 svg는 버리고 서버가 다시 그린 것만 저장한다(화면·미리보기에 주입되지 않는다)", async () => {
    const pkg = await tamperedPackage((p) => {
      p.svg = EVIL;
      p.renderer = "evil";
    });
    const res = await importNew(pkg).expect(201);
    const projectId = res.body.report.project.id as string;
    const rows = (await pool.query(
      `SELECT r.payload FROM content_block_revisions r JOIN content_blocks cb ON cb.id = r.block_id
       JOIN document_sections ds ON ds.id = cb.owner_section_id JOIN project_documents pd ON pd.id = ds.project_document_id WHERE pd.project_id = $1`,
      [projectId]
    )).rows as { payload: unknown }[];
    const payloads = rows.map((r) => (typeof r.payload === "string" ? JSON.parse(r.payload) : r.payload) as Record<string, unknown>);
    const diagram = payloads.find((p) => p.caption === "회귀 도식")!;
    expect(diagram).toBeTruthy();
    expect(JSON.stringify(payloads)).not.toContain("onerror");
    expect(diagram.renderer).not.toBe("evil");
    if (CHROME_PATH) expect(String(diagram.svg)).toMatch(/^<svg/);
    else expect(diagram.svg).toBeUndefined();

    const docs = (await admin.get(`/projects/${projectId}/documents`).expect(200)).body as { id: string }[];
    for (const d of docs) expect((await admin.get(`/documents/${d.id}/preview`).expect(200)).text).not.toContain("onerror");
  });

  it("발급하지 않은 형식의 assetUrl과 모양이 틀린 표는 고쳐서 가져오고 경고한다(옛 자료 하나가 이전 전체를 막지 않는다)", async () => {
    const pkg = await tamperedPackage((p) => {
      p.assetUrl = "http://evil.example/x.png";
      p.rows = [1, ["남는 행", { a: 1 }]];
      p.columns = "x";
    });
    const res = await importNew(pkg).expect(201);
    expect(JSON.stringify(res.body.report.warnings)).toContain("고쳐서 가져왔습니다");
    const rows = (await pool.query(
      `SELECT r.payload FROM content_block_revisions r JOIN content_blocks cb ON cb.id = r.block_id
       JOIN document_sections ds ON ds.id = cb.owner_section_id JOIN project_documents pd ON pd.id = ds.project_document_id WHERE pd.project_id = $1`,
      [res.body.report.project.id]
    )).rows as { payload: unknown }[];
    const diagram = rows.map((r) => (typeof r.payload === "string" ? JSON.parse(r.payload) : r.payload) as Record<string, unknown>).find((p) => p.caption === "회귀 도식")!;
    expect(diagram.assetUrl).toBeUndefined();
    expect(diagram.rows).toEqual([["남는 행", '{"a":1}']]);
    expect(diagram.columns).toEqual([]);
  });

  it("이 서버의 다른 프로젝트 이미지 이름만 적은 파일은 거절한다(이름만으로 그 이미지를 쓰는 프로젝트가 될 수 없다)", async () => {
    const victim = await createProjectWithDoc(admin, "SDD");
    const vSecs = (await getDocumentDetail(admin, victim.project.id, victim.doc.id)).sections;
    const vSec = vSecs.find((s) => !s.locked && s.blocks.length === 0) ?? vSecs[vSecs.length - 1];
    const vBlk = (await admin.post(`/sections/${vSec.id}/blocks`, { blockType: "IMAGE", scope: "LOCAL", orderIndex: 60 }).expect(201)).body as { id: string };
    const up = await request(testServer).post(`/api/v1/blocks/${vBlk.id}/revisions/image`).set("Authorization", `Bearer ${admin.token}`).attach("file", PNG_1X1, "a.png").expect(201);
    const assetUrl = up.body.payload.assetUrl as string;
    const pkg = await tamperedPackage((p) => {
      p.assetUrl = assetUrl;
    });
    const attacker = await person(admin, "AUTHOR");
    await request(testServer).post("/api/v1/project-imports").set("Authorization", `Bearer ${attacker.token}`).attach("package", pkg, { filename: "p.zip", contentType: "application/zip" }).field("mode", "new").field("newName", uniq("IMP")).expect(422);
    await attacker.call("get", assetUrl).expect(404);
  });
});

describe("명의 · 교차 프로젝트 참조 · payload 모양", () => {
  it("위원 의견·변경요청·영향 분석은 로그인한 사용자로 기록되고, 남의 이름은 관리자만 지정할 수 있다", async () => {
    const A = await createProjectWithDoc(admin, "SDD");
    const other = await person(admin, "REVIEWER", { projectId: A.project.id });
    const member = await person(admin, "COMMITTEE_MEMBER", { projectId: A.project.id });
    const requester = await person(admin, "REQUESTER", { projectId: A.project.id });
    const author = await person(admin, "AUTHOR", { projectId: A.project.id });
    const crBody = { title: "변경", controlClass: "CLASS2_TECHNICAL", priority: "NORMAL" };

    await requester.call("post", `/projects/${A.project.id}/change-requests`, { ...crBody, requesterId: other.id }).expect(403);
    const cr = (await requester.call("post", `/projects/${A.project.id}/change-requests`, crBody).expect(201)).body as { crNo: string; requesterId: string };
    expect(cr.requesterId).toBe(requester.id);

    await author.call("put" as "post", `/change-requests/${cr.crNo}/impact-analysis`, { analystId: other.id, conclusion: "x" }).expect(403);
    const analysis = (await request(testServer).put(`/api/v1/change-requests/${cr.crNo}/impact-analysis`).set("Authorization", `Bearer ${author.token}`).send({ conclusion: "x" }).expect(200)).body;
    expect(analysis.analystId).toBe(author.id);

    // 변경 내역의 대상 문서는 같은 프로젝트의 문서만(결정 전에만 고칠 수 있다)
    const B = await createProjectWithDoc(admin, "SDD");
    await author.call("post", `/change-requests/${cr.crNo}/detail-items`, { targetDocumentId: B.doc.id }).expect(422);
    await author.call("post", `/change-requests/${cr.crNo}/detail-items`, { targetDocumentId: A.doc.id }).expect(201);

    await admin.post(`/change-requests/${cr.crNo}/transitions`, { toStatus: "UNDER_REVIEW" }).expect(201);
    const dec = (await admin.post(`/change-requests/${cr.crNo}/decisions`, { decision: "APPROVED" }).expect(201)).body as { id: string };
    await member.call("post", `/decisions/${dec.id}/opinions`, { memberId: other.id, opinion: "찬성", signed: true }).expect(403);
    expect((await member.call("post", `/decisions/${dec.id}/opinions`, { opinion: "찬성", signed: true }).expect(201)).body.memberId).toBe(member.id);
    expect((await admin.post(`/decisions/${dec.id}/opinions`, { memberId: other.id, opinion: "대리 등록" }).expect(201)).body.memberId).toBe(other.id);
    await admin.post(`/decisions/${dec.id}/opinions`, { memberId: crypto.randomUUID(), opinion: "없는 사람" }).expect(422);
    // 결정된 뒤에는 내역을 고칠 수 없다
    await author.call("post", `/change-requests/${cr.crNo}/detail-items`, { targetDocumentId: A.doc.id }).expect(409);
  });

  it("다른 프로젝트의 버전·절·요구사항·CSC를 참조로 걸 수 없다", async () => {
    const A = await createProjectWithDoc(admin, "SDD");
    const B = await createProjectWithDoc(admin, "SDD");
    const vB = (await admin.post(`/documents/${B.doc.id}/versions`, { changeSummary: "v" }).expect(201)).body as { id: string };
    await admin.post(`/document-versions/${vB.id}/workflow`, { toState: "APPROVED", overrideReason: "회귀 시험" }).expect(201);
    const vA = (await admin.post(`/documents/${A.doc.id}/versions`, { changeSummary: "v" }).expect(201)).body as { id: string };
    await admin.post(`/document-versions/${vA.id}/workflow`, { toState: "APPROVED", overrideReason: "회귀 시험" }).expect(201);
    // 기준선은 버전을 받지 않고 그 프로젝트의 문서에서 고르므로 다른 프로젝트의 버전이 들어갈 수 없다.
    const bl = (await admin.post(`/projects/${A.project.id}/baselines`, { baselineType: "DEVELOPMENT", documentVersionIds: [vB.id] }).expect(201)).body as { documents: { versionId: string }[] };
    expect(bl.documents.map((d) => d.versionId)).toEqual([vA.id]);

    const secB = (await getDocumentDetail(admin, B.project.id, B.doc.id)).sections[0];
    await admin.post(`/projects/${A.project.id}/documents/${A.doc.id}/sections`, { chapterNo: "98", title: "x", parentSectionId: secB.id }).expect(422);

    const reqB = uniq("R-B");
    await admin.post(`/projects/${B.project.id}/requirements`, { id: reqB, category: "SFR" }).expect(201);
    await admin.post(`/projects/${A.project.id}/requirements`, { id: uniq("R-A"), category: "SFR", parentRequirementId: reqB }).expect(422);

    const devA = uniq("DA");
    const devB = uniq("DB");
    await admin.post(`/projects/${A.project.id}/devices`, { id: devA, name: "A" }).expect(201);
    await admin.post(`/projects/${B.project.id}/devices`, { id: devB, name: "B" }).expect(201);
    const cscB = (await admin.post(`/projects/${B.project.id}/devices/${devB}/units`, { level: "CSC", name: "남의 CSC" }).expect(201)).body as { id: string };
    await admin.post(`/projects/${A.project.id}/devices/${devA}/units`, { level: "CSU", name: "x", parentUnitId: cscB.id }).expect(422);
    const cscA = (await admin.post(`/projects/${A.project.id}/devices/${devA}/units`, { level: "CSC", name: "내 CSC" }).expect(201)).body as { id: string };
    await admin.post(`/projects/${A.project.id}/devices/${devA}/units`, { level: "CSU", name: "x", parentUnitId: cscA.id }).expect(201);
  });

  it("모양이 틀린 표·글은 저장되지 않아 문서 출력을 막지 못한다", async () => {
    const A = await createProjectWithDoc(admin, "SDD");
    const detail = await getDocumentDetail(admin, A.project.id, A.doc.id);
    const sec = detail.sections.find((s) => !s.locked && s.blocks.length === 0) ?? detail.sections[detail.sections.length - 1];
    const blk = (await admin.post(`/sections/${sec.id}/blocks`, { blockType: "TABLE", scope: "LOCAL", orderIndex: 0 }).expect(201)).body as { id: string };
    for (const payload of [{ rows: [1, 2], columns: "x" }, { rows: [["a"]], columns: "x" }, { rows: [[{ a: 1 }]] }, { markdown: 5 }, { rows: [["a"]], caption: ["x"] }]) {
      await admin.post(`/blocks/${blk.id}/revisions`, { payload }).expect(422);
    }
    await admin.post(`/blocks/${blk.id}/revisions`, { payload: { columns: ["가", "나"], rows: [["1", 2], [null, true]], caption: "정상 표" } }).expect(201);
    // 예전에 저장된 깨진 표가 있어도 미리보기는 나온다
    await pool.query(`INSERT INTO content_block_revisions (block_id, revision_no, payload) VALUES ($1, 99, $2)`, [blk.id, { rows: [1, ["남는 행"]], columns: "x" }]);
    const html = (await admin.get(`/documents/${A.doc.id}/preview`).expect(200)).text;
    expect(html).toContain("남는 행");
  });
});

describe("낮음 항목", () => {
  it("없는 이메일도 있는 계정처럼 5회 실패 뒤 잠금 응답(429)을 받는다(잠금 여부로 계정 존재를 알 수 없다)", async () => {
    const email = `${uniq("nobody")}@example.com`;
    const login = () => request(testServer).post("/api/v1/auth/login").send({ email, password: "틀린비밀번호12" });
    for (let i = 0; i < 5; i++) await login().expect(401);
    const locked = await login().expect(429);
    expect(locked.body.detail).toContain("계정이 잠겼습니다");
  });

  it("비밀번호 변경은 사용자별 시도 횟수를 제한한다", async () => {
    const p = await person(admin, "AUTHOR");
    const attempt = () => p.call("post", "/auth/change-password", { currentPassword: "틀린현재비밀번호", newPassword: "new-pass-12345" });
    for (let i = 0; i < 10; i++) await attempt().expect(422);
    await attempt().expect(429);
  });

  it("엑셀 양식의 잘못된 columns, 이미 쓰는 장비 식별자는 서버 오류(500)가 아니라 요청 오류다", async () => {
    await admin.get("/excel-template?columns=%7B").expect(422);
    await admin.get(`/excel-template?columns=${encodeURIComponent(JSON.stringify({ a: 1 }))}`).expect(422);
    await admin.get(`/excel-template?columns=${encodeURIComponent(JSON.stringify(["가", "나"]))}`).expect(200);
    const A = await createProjectWithDoc(admin, "SDD");
    const B = await createProjectWithDoc(admin, "SDD");
    const id = uniq("DUP");
    await admin.post(`/projects/${A.project.id}/devices`, { id, name: "a" }).expect(201);
    await admin.post(`/projects/${B.project.id}/devices`, { id, name: "b" }).expect(409);
  });

  it("다른 프로젝트에서만 쓰는 이미지 이름을 자기 블록에 적어 넣어 받을 수 없다", async () => {
    const victim = await createProjectWithDoc(admin, "SDD");
    const vSecs = (await getDocumentDetail(admin, victim.project.id, victim.doc.id)).sections;
    const vSec = vSecs.find((s) => !s.locked && s.blocks.length === 0) ?? vSecs[vSecs.length - 1];
    const vBlk = (await admin.post(`/sections/${vSec.id}/blocks`, { blockType: "IMAGE", scope: "LOCAL", orderIndex: 50 }).expect(201)).body as { id: string };
    const up = await request(testServer).post(`/api/v1/blocks/${vBlk.id}/revisions/image`).set("Authorization", `Bearer ${admin.token}`).attach("file", PNG_1X1, "a.png").expect(201);
    const assetUrl = up.body.payload.assetUrl as string;

    const attacker = await person(admin, "AUTHOR");
    const mine = (await attacker.call("post", "/projects", { name: uniq("ATT") }).expect(201)).body as { id: string };
    const shared = (await attacker.call("post", `/projects/${mine.id}/blocks`, { blockType: "IMAGE" }).expect(201)).body as { id: string };
    await attacker.call("get", assetUrl).expect(404);
    await attacker.call("post", `/blocks/${shared.id}/revisions`, { payload: { assetUrl, caption: "x" } }).expect(422);
    await attacker.call("get", assetUrl).expect(404);
    // 본문 글이나 다른 칸에 이름을 적는 것으로는 "쓰는 프로젝트"가 되지 않는다
    const text = (await attacker.call("post", `/projects/${mine.id}/blocks`, { blockType: "TEXT" }).expect(201)).body as { id: string };
    await attacker.call("post", `/blocks/${text.id}/revisions`, { payload: { markdown: `note ${assetUrl}`, meta: { assetUrl } } }).expect(201);
    await attacker.call("get", assetUrl).expect(404);
    await attacker.call("post", `/blocks/${shared.id}/revisions`, { payload: { assetUrl, caption: "x" } }).expect(422);
    // 같은 프로젝트 안에서는 이미 올린 이미지를 다른 블록에 다시 쓸 수 있다
    const vBlk2 = (await admin.post(`/sections/${vSec.id}/blocks`, { blockType: "IMAGE", scope: "LOCAL", orderIndex: 51 }).expect(201)).body as { id: string };
    await admin.post(`/blocks/${vBlk2.id}/revisions`, { payload: { assetUrl, caption: "재사용" } }).expect(201);
  });

  it("소유자는 자기 자신의 프로젝트 역할을 직접 바꿀 수 없다(다른 참여자의 역할은 바꿀 수 있다)", async () => {
    const owner = await person(admin, "AUTHOR");
    const mine = (await owner.call("post", "/projects", { name: uniq("OWN") }).expect(201)).body as { id: string };
    await owner.call("patch", `/projects/${mine.id}/members/${owner.id}`, { role: "APPROVER" }).expect(403);
    const other = await person(admin, "REVIEWER");
    await owner.call("post", `/projects/${mine.id}/members`, { userId: other.id }).expect(201);
    await owner.call("patch", `/projects/${mine.id}/members/${other.id}`, { role: "APPROVER" }).expect(204);
  });
});

describe("추가 점검(2026-11-15)", () => {
  it("장비·요구사항·설계·시험 식별자와 장절번호에 경로를 바꾸는 글자를 쓸 수 없다", async () => {
    const A = await createProjectWithDoc(admin, "SDD");
    const base = `/projects/${A.project.id}`;
    for (const id of ["../members/x", "a/b", "a?b", "a#b", "a%2Fb", "..", "a\\b"]) {
      await admin.post(`${base}/devices`, { id, name: "x" }).expect(422);
      await admin.post(`${base}/requirements`, { id, category: "SFR" }).expect(422);
      await admin.post(`${base}/design-items`, { id, type: "STRUCTURE" }).expect(422);
      await admin.post(`${base}/test-cases`, { id }).expect(422);
    }
    const ok = uniq("장비 A-1.2");
    await admin.post(`${base}/devices`, { id: ok, name: "x" }).expect(201);
    await admin.patch(`${base}/devices/${encodeURIComponent(ok)}`, { id: "../x" }).expect(422);
    await admin.post(`${base}/documents/${A.doc.id}/sections`, { chapterNo: "%", title: "x" }).expect(422);
    await admin.post(`${base}/documents/${A.doc.id}/sections`, { chapterNo: "97.1", title: "x" }).expect(201);
  });

  it("서명한 서명자의 이름·소속은 바꿀 수 없고, 서명자 수정은 감사 기록에 남는다", async () => {
    const A = await createProjectWithDoc(admin, "SDD");
    const v = (await admin.post(`/documents/${A.doc.id}/versions`, { changeSummary: "v" }).expect(201)).body as { id: string };
    const signer = (await admin.post(`/document-versions/${v.id}/signers`, { role: "APPROVER", name: "홍길동" }).expect(201)).body as { id: string };
    await admin.patch(`/signers/${signer.id}`, { name: "홍길순" }).expect(200);
    await admin.post(`/signers/${signer.id}/sign`).expect(201);
    await admin.patch(`/signers/${signer.id}`, { name: "다른 사람" }).expect(409);
    await admin.patch(`/signers/${signer.id}`, { orderIndex: 3 }).expect(200);
    // 감사 기록은 응답을 보낸 뒤에 쓰이므로(auditTrail의 finish) 잠깐 기다린다.
    await expect.poll(async () => (await pool.query(`SELECT action FROM audit_logs WHERE target_id = $1 AND action = 'SIGNER_UPDATED'`, [signer.id])).rows.length).toBe(2);
  });

  it("API 응답은 저장하지 않도록(no-store) 내려간다", async () => {
    const res = await admin.get("/projects").expect(200);
    expect(res.headers["cache-control"]).toBe("no-store");
  });
});
