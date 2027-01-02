// 2026-11-13 보안 점검에서 재현한 취약점의 회귀 시험(docs/status/history.md 4.1의 19~21번).
//  - 경로 대소문자로 접근 통제 규칙을 우회하지 못한다
//  - 다른 프로젝트의 장비에 쓰지 못한다(장비·산출 파일 엑셀 가져오기, 외부 라이브러리)
//  - 프로젝트 이전 파일의 payload.svg를 믿지 않는다
//  - 남의 이름으로 등록하지 못한다, 다른 프로젝트의 것을 참조로 걸지 못한다, 모양이 틀린 블록은 저장되지 않는다(22~24번)
//  - 추가 점검(27번): 경로를 바꾸는 식별자, 서명 후 서명자 수정, API 응답 캐시, 감사 기록 보강
//  - 낮음 항목(26번): 계정 존재 노출, 비밀번호 변경 시도 제한, 엑셀 양식·장비 중복의 500, 남의 이미지 이름 재사용, 본인 역할 변경
//  - 2027-01-02 점검: 이전 파일의 교차 프로젝트 참조·이미지 가로채기, 작은 파일로 서버 메모리 고갈, 동시 로그인으로 잠금 우회
import crypto from "crypto";
import fs from "fs";
import path from "path";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { pool } from "../src/db";
import { API_ROUTERS } from "../src/routes";
import { authRouter } from "../src/routes/auth";
import { CHROME_PATH } from "../src/services/chrome";
import { readAsset, UPLOAD_DIR } from "../src/services/uploads";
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
    const routers = [{ prefix: "/auth", router: authRouter }, ...API_ROUTERS];
    const loose = routers.filter(({ router }) => !(router as unknown as { caseSensitive?: boolean }).caseSensitive).map((r) => r.prefix);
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

    await attacker.call("post", `/projects/${mine.id}/external-libraries`, { deviceIds: [theirs], name: "lib", libraryType: "OTHER" }).expect(422);
    const lib = (await attacker.call("post", `/projects/${mine.id}/external-libraries`, { deviceIds: [own], name: "lib", libraryType: "OTHER" }).expect(201)).body as { id: string; code: string };
    expect(lib.code).toBe("lib-001");
    await attacker.call("patch", `/external-libraries/${lib.id}`, { deviceIds: [own, theirs] }).expect(422);
    expect((await admin.get(`/projects/${victim.project.id}/external-libraries`).expect(200)).body).toEqual([]);

    // 파일 목록은 디바이스·종류마다 통째로 바꾼다. 남의 장비에는 올릴 수 없다.
    const file = await xlsx([["순번", "파일명", "버전"], ["1", "evil.bin", "1"]]);
    await upload(`/projects/${mine.id}/artifact-files/import`, attacker.token, file).field("deviceId", theirs).field("kind", "EXECUTABLE").expect(422);
    const res = await request(testServer).post(`/api/v1/projects/${mine.id}/artifact-files/import`).set("Authorization", `Bearer ${attacker.token}`)
      .field("deviceId", own).field("kind", "EXECUTABLE").attach("file", file, "data.xlsx").expect(200);
    expect(res.body.importedCount).toBe(1);
    const files = (await attacker.call("get", `/projects/${mine.id}/artifact-files`).expect(200)).body as { id: string }[];
    await admin.post(`/projects/${victim.project.id}/devices`, { id: uniq("DEV2"), name: "x" }).expect(201);
    const victimOutsider = await person(admin, "AUTHOR");
    await victimOutsider.call("delete", `/artifact-files/${files[0].id}`).expect(404);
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
  it("다른 프로젝트의 절·요구사항·CSC를 참조로 걸 수 없다", async () => {
    const A = await createProjectWithDoc(admin, "SDD");
    const B = await createProjectWithDoc(admin, "SDD");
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
    await owner.call("patch", `/projects/${mine.id}/members/${owner.id}`, { role: "REVIEWER" }).expect(403);
    const other = await person(admin, "REVIEWER");
    await owner.call("post", `/projects/${mine.id}/members`, { userId: other.id }).expect(201);
    await owner.call("patch", `/projects/${mine.id}/members/${other.id}`, { role: "AUTHOR" }).expect(204);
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
    await admin.post(`${base}/documents/${A.doc.id}/sections`, { chapterNo: "부록D", title: "x" }).expect(201);
  });

  it("작성자·검토자·승인자 명단의 추가·수정·삭제는 감사 기록에 남고, 다른 프로젝트의 명단은 고칠 수 없다", async () => {
    const A = await createProjectWithDoc(admin, "SDD");
    const signer = (await admin.post(`/documents/${A.doc.id}/signers`, { role: "APPROVER", name: "홍길동" }).expect(201)).body as { id: string };
    await admin.patch(`/document-signers/${signer.id}`, { name: "홍길순" }).expect(200);
    await admin.patch(`/document-signers/${signer.id}`, { orderIndex: 3 }).expect(200);
    const outsider = await person(admin, "AUTHOR");
    await outsider.call("patch", `/document-signers/${signer.id}`, { name: "다른 사람" }).expect(404);
    // 감사 기록은 응답을 보낸 뒤에 쓰이므로(auditTrail의 finish) 잠깐 기다린다.
    await expect.poll(async () => (await pool.query(`SELECT action FROM audit_logs WHERE target_id = $1 AND action = 'SIGNER_UPDATED'`, [signer.id])).rows.length).toBe(2);
  });

  it("API 응답은 저장하지 않도록(no-store) 내려간다", async () => {
    const res = await admin.get("/projects").expect(200);
    expect(res.headers["cache-control"]).toBe("no-store");
  });
});

describe("조작한 이전 파일(2027-01-02)", () => {
  type Tables = Record<string, Record<string, unknown>[]>;
  const id = () => crypto.randomUUID();

  async function pack(data: Buffer, assets: Record<string, Buffer> = {}): Promise<Buffer> {
    const zip = new JSZip();
    const files: Record<string, { sha256: string; bytes: number }> = {};
    const all: Record<string, Buffer> = { "data.json": data, ...Object.fromEntries(Object.entries(assets).map(([n, b]) => [`assets/${n}`, b])) };
    for (const [name, bytes] of Object.entries(all)) {
      zip.file(name, bytes);
      files[name] = { sha256: crypto.createHash("sha256").update(bytes).digest("hex"), bytes: bytes.length };
    }
    zip.file("manifest.json", JSON.stringify({ format: "autodocsgen-project", formatVersion: 1, files }));
    return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  }
  const dataOf = (tables: Tables) => Buffer.from(JSON.stringify({ project: { id: id(), name: "x" }, users: [], organizations: [], tables }));
  const importAs = (token: string, pkg: Buffer) =>
    request(testServer).post("/api/v1/project-imports").set("Authorization", `Bearer ${token}`).attach("package", pkg, { filename: "p.zip", contentType: "application/zip" }).field("mode", "new").field("newName", uniq("IMP"));

  it("파일에 없는 요구사항·설계·시험을 가리키면 연결하지 않는다(다른 프로젝트의 내용을 읽거나 연결을 만들 수 없다)", async () => {
    const victim = await createProjectWithDoc(admin, "SDD");
    const [reqV, designV, mine] = [uniq("R-V"), uniq("D-V"), uniq("R-A")];
    await admin.post(`/projects/${victim.project.id}/requirements`, { id: reqV, category: "SFR" }).expect(201);
    await pool.query(`INSERT INTO design_items (id, project_id, type, description) VALUES ($1,$2,'STRUCTURE',$3)`, [designV, victim.project.id, "비밀 설계"]);
    const attacker = await person(admin, "AUTHOR");
    const res = await importAs(attacker.token, await pack(dataOf({
      requirement_items: [{ id: mine, category: "SFR", description: "내 것", parent_requirement_id: reqV }],
      requirement_parents: [{ id: id(), requirement_id: reqV, parent_requirement_id: mine }, { id: id(), requirement_id: mine, parent_requirement_id: reqV }],
      traceability_links: [{ id: id(), requirement_id: mine, design_id: designV }, { id: id(), requirement_id: reqV }],
    }))).expect(201);
    const matrix = (await attacker.call("get", `/projects/${res.body.report.project.id}/traceability-matrix`).expect(200)).body;
    expect(matrix).toHaveLength(1);
    expect(matrix[0].requirement.parentRequirementIds).toEqual([]);
    expect(matrix[0].requirement.parentRequirementId).toBeNull();
    expect(JSON.stringify(matrix)).not.toContain("비밀 설계");
    for (const sql of [`SELECT 1 FROM traceability_links WHERE requirement_id = $1`, `SELECT 1 FROM requirement_parents WHERE requirement_id = $1 OR parent_requirement_id = $1`]) expect((await pool.query(sql, [reqV])).rows).toEqual([]);

    // 이미 그런 연결이 있어도 추적표는 이 프로젝트의 것만 보인다
    await pool.query(`INSERT INTO traceability_links (requirement_id, design_id) VALUES ($1,$2)`, [mine, designV]);
    const again = (await attacker.call("get", `/projects/${res.body.report.project.id}/traceability-matrix`).expect(200)).body;
    expect(again[0].designs).toEqual([]);
  });

  it("내용을 JSON 글자로 감싸도 다른 프로젝트의 이미지 이름을 쓸 수 없다", async () => {
    const victim = await createProjectWithDoc(admin, "SDD");
    const secs = (await getDocumentDetail(admin, victim.project.id, victim.doc.id)).sections;
    const sec = secs.find((s) => !s.locked && s.blocks.length === 0) ?? secs[secs.length - 1];
    const blk = (await admin.post(`/sections/${sec.id}/blocks`, { blockType: "IMAGE", scope: "LOCAL", orderIndex: 60 }).expect(201)).body as { id: string };
    const assetUrl = (await request(testServer).post(`/api/v1/blocks/${blk.id}/revisions/image`).set("Authorization", `Bearer ${admin.token}`).attach("file", PNG_1X1, "a.png").expect(201)).body.payload.assetUrl as string;
    const attacker = await person(admin, "AUTHOR");
    const [doc, section, block] = [id(), id(), id()];
    await importAs(attacker.token, await pack(dataOf({
      project_documents: [{ id: doc, document_type_code: "SDD", status: "DRAFTING" }],
      document_sections: [{ id: section, project_document_id: doc, chapter_no: "1", title: "개요", order_index: 1 }],
      content_blocks: [{ id: block, scope: "LOCAL", block_type: "IMAGE", owner_section_id: section }],
      content_block_revisions: [{ id: id(), block_id: block, revision_no: 1, payload: JSON.stringify({ assetUrl }) }],
    }))).expect(422);
    await attacker.call("get", assetUrl).expect(404);
  });

  it("예전 이미지(업로드 폴더 바로 아래)와 같은 이름의 파일로 그 이미지를 가릴 수 없다", async () => {
    const name = crypto.randomBytes(16).toString("hex");
    fs.writeFileSync(path.join(UPLOAD_DIR, name), PNG_1X1);
    const attacker = await person(admin, "AUTHOR");
    await importAs(attacker.token, await pack(dataOf({}), { [name]: Buffer.concat([PNG_1X1, Buffer.from("바꿈")]) })).expect(201);
    expect(readAsset(name)!.data.equals(PNG_1X1)).toBe(true);
  });

  it("작은 객체를 수없이 넣은 파일은 서버를 멈추지 않고 422로 거절한다", async () => {
    const attacker = await person(admin, "AUTHOR");
    const data = Buffer.from(`{"project":{"id":"a","name":"x"},"tables":{"devices":[${"{},".repeat(40_000_000)}{}]}}`);
    await importAs(attacker.token, await pack(data)).expect(422);
    await admin.get("/projects").expect(200);
  });
});

describe("조작한 엑셀(2027-01-02)", () => {
  /** 행마다 한 칸만 채운 시트. ref는 행 번호 → 칸 주소 */
  async function sparse(rowNumbers: number[], column: string): Promise<Buffer> {
    const zip = await JSZip.loadAsync(await xlsx([["a"]]));
    const name = "xl/worksheets/sheet1.xml";
    const xml = await zip.file(name)!.async("string");
    const rows = rowNumbers.map((n) => `<row r="${n}"><c r="${column}${n}"><v>1</v></c></row>`).join("");
    zip.file(name, xml.replace(/<dimension[^>]*>/, "").replace(/<sheetData>[\s\S]*<\/sheetData>/, `<sheetData>${rows}</sheetData>`));
    return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  }

  it("끝 열·끝 행만 채운 파일은 서버 메모리를 쓰지 않고 422로 거절한다", async () => {
    const { project } = await createProjectWithDoc(admin, "SDD");
    const wide = await sparse(Array.from({ length: 40_000 }, (_, i) => i + 1), "XFD");
    expect(wide.length).toBeLessThan(1_000_000);
    const deep = await sparse([1, 1_048_576], "A");
    for (const [file, detail] of [[wide, /열이 너무 많|너무 크거나/], [deep, /행이 너무 많/]] as const)
      for (const url of [`/projects/${project.id}/devices/import`, `/projects/${project.id}/requirements-excel/import`]) {
        const res = await upload(url, admin.token, file).expect(422);
        expect(res.body.detail).toMatch(detail);
      }
  });

  it("사이의 빈 행은 그대로 세어 행 번호가 엑셀과 같다", async () => {
    const { project } = await createProjectWithDoc(admin, "SDD");
    const res = await upload(`/projects/${project.id}/devices/import`, admin.token, await xlsx([["식별자", "디바이스명"], [uniq("XL"), "장비"], [], ["이름없음"]])).expect(200);
    expect(res.body.importedCount).toBe(1);
    expect(res.body.skippedRows.map((r: { row: number }) => r.row)).toEqual([3, 4]);
  });
});

describe("동시 로그인(2027-01-02)", () => {
  it("한꺼번에 보내도 5번까지만 비밀번호를 비교하고 잠근다", async () => {
    const email = `${uniq("race")}@example.com`;
    await admin.post("/users", { name: "경합", email, role: "AUTHOR", password: PW }).expect(201);
    const results = await Promise.all(Array.from({ length: 20 }, () => request(testServer).post("/api/v1/auth/login").send({ email, password: "wrong-password" })));
    expect(results.filter((r) => r.status === 401)).toHaveLength(5);
    expect(results.filter((r) => r.status === 429)).toHaveLength(15);
  });
});
