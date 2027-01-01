import crypto from "crypto";
import fs from "fs";
import JSZip from "jszip";
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { pool } from "../src/db";
import { assetPathOf } from "../src/services/uploads";
import { sameValue } from "../src/services/projectPackage/common";
import { Api, loginClient, uniq } from "./helpers";
import { PNG_1X1 } from "./fixtures";
import { testServer } from "./server";

// 프로젝트 이전(내보내기 → 가져오기 → 합치기). 같은 서버에서 시험하므로 사람이 정한 식별자(요구사항·CR 번호)가 없는 프로젝트는
// 여러 사본을 동시에 둘 수 있고, 식별자가 있는 프로젝트는 원본을 지운 뒤 가져온다(다른 서버로 옮기는 상황과 같다).

const PW = "pw12345678";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let api: Api;

beforeAll(async () => {
  api = await loginClient();
});

interface Detail {
  sections: { id: string; chapterNo: string; title: string; contentLock?: string; locked: boolean; blocks: { id: string; latestRevision: { payload: Record<string, unknown> } | null }[] }[];
}
const detailOf = async (projectId: string, docId: string) => (await api.get(`/projects/${projectId}/documents/${docId}`).expect(200)).body as Detail;
const docsOf = async (projectId: string) => (await api.get(`/projects/${projectId}/documents`).expect(200)).body as { id: string; documentTypeCode: string; deviceId: string | null }[];

/** 두 서버의 같은 프로젝트를 비교할 수 있게 id를 뺀 내용만 뽑는다. */
async function fingerprint(projectId: string) {
  const q = async (sql: string) => (await pool.query(sql, [projectId])).rows as Record<string, unknown>[];
  const docs = await q(`SELECT pd.document_type_code AS t, d.name AS device, pd.status AS s, pd.id AS id FROM project_documents pd LEFT JOIN devices d ON d.id = pd.device_id WHERE pd.project_id = $1 ORDER BY 1, 2`);
  const out: Record<string, unknown> = { documents: docs.map((d) => `${d.t}/${d.device ?? ""}/${d.s}`) };
  const secs: string[] = [];
  const blocks: string[] = [];
  for (const d of docs) {
    const rows = (await pool.query(`SELECT id, chapter_no, title, COALESCE(title_override,'') AS o FROM document_sections WHERE project_document_id = $1 ORDER BY chapter_no`, [d.id])).rows;
    for (const s of rows) {
      secs.push(`${d.t}/${d.device ?? ""} ${s.chapter_no} ${s.title}|${s.o}`);
      const bl = (
        await pool.query(
          `SELECT cb.block_type AS bt, sbb.order_index AS oi, (SELECT COUNT(*) FROM content_block_revisions r WHERE r.block_id = cb.id) AS n,
                  (SELECT payload FROM content_block_revisions r WHERE r.block_id = cb.id ORDER BY revision_no DESC LIMIT 1) AS payload
           FROM section_block_bindings sbb JOIN content_blocks cb ON cb.id = sbb.block_id WHERE sbb.section_id = $1 ORDER BY sbb.order_index, cb.created_at`,
          [s.id]
        )
      ).rows;
      for (const b of bl) blocks.push(`${d.t}/${d.device ?? ""} ${s.chapter_no} ${b.bt} #${b.oi} r${b.n} ${JSON.stringify(b.payload)}`);
    }
  }
  out.sections = secs;
  out.blocks = blocks;
  out.versions = (await q(`SELECT pd.document_type_code AS t, dv.version_no AS v, dv.change_summary AS c,
      (SELECT COUNT(*) FROM document_version_snapshots sn WHERE sn.document_version_id = dv.id) AS snap,
      (SELECT COUNT(*) FROM document_version_signers sg WHERE sg.document_version_id = dv.id) AS signers
      FROM document_versions dv JOIN project_documents pd ON pd.id = dv.project_document_id WHERE pd.project_id = $1 ORDER BY 1, 2`)).map((r) => JSON.stringify(r));
  out.schedule = (await q(`SELECT kind, name, start_date, end_date FROM project_schedule_items WHERE project_id = $1 ORDER BY name`)).map((r) => JSON.stringify(r));
  out.devices = (await q(`SELECT name FROM devices WHERE project_id = $1 ORDER BY name`)).map((r) => String(r.name));
  out.trace = (await q(`SELECT tl.requirement_id AS r, tl.design_id AS d, tl.test_id AS t FROM traceability_links tl JOIN requirement_items ri ON ri.id = tl.requirement_id WHERE ri.project_id = $1 ORDER BY 1`)).map((r) => JSON.stringify(r));
  out.requirements = (await q(`SELECT id, category, description, parent_requirement_id FROM requirement_items WHERE project_id = $1 ORDER BY id`)).map((r) => JSON.stringify(r));
  out.signers = (await q(`SELECT pd.document_type_code AS t, s.role, s.name FROM document_signers s JOIN project_documents pd ON pd.id = s.project_document_id WHERE pd.project_id = $1 ORDER BY 1, 2, 3`)).map((r) => JSON.stringify(r));
  return out;
}

interface Source {
  id: string;
  name: string;
  sddId: string;
  srsId: string;
  textBlockId: string;
  imageBlockId: string;
  textSectionNo: string;
}

/** 이전할 프로젝트: SDD·SRS, 텍스트(리비전 2개)·이미지 블록, 작성자 명단·확정 버전, 일정, 장비. withTrace면 요구사항·설계·시험·추적 연결도. */
async function buildSource(opts: { withTrace?: boolean } = {}): Promise<Source> {
  const name = uniq("이전원본");
  const project = (await api.post("/projects", { name, modelNo: "M-1", managingOrg: "방위사업청 OOO팀", deviceAbbr: "SS1", systemVersion: "1.00" }).expect(201)).body as { id: string };
  await api.put(`/projects/${project.id}/documents`, [{ documentTypeCode: "SDD", status: "PLANNED" }, { documentTypeCode: "SRS", status: "PLANNED" }]).expect(200);
  await api.post(`/projects/${project.id}/devices`, { id: uniq("CSCI-A"), name: "CSCI-A" }).expect(201);
  const docs = await docsOf(project.id);
  const sdd = docs.find((d) => d.documentTypeCode === "SDD" && !d.deviceId)!;
  const srs = docs.find((d) => d.documentTypeCode === "SRS" && !d.deviceId)!;
  const detail = await detailOf(project.id, sdd.id);
  const free = detail.sections.filter((s) => !s.locked && (s.contentLock ?? "NONE") === "NONE");
  const textSec = free[0];
  const imageSec = free[1];
  const textBlock = (await api.post(`/sections/${textSec.id}/blocks`, { blockType: "TEXT", scope: "LOCAL" }).expect(201)).body as { id: string };
  await api.post(`/blocks/${textBlock.id}/revisions`, { payload: { markdown: "첫째 내용" } }).expect(201);
  await api.post(`/blocks/${textBlock.id}/revisions`, { payload: { markdown: "둘째 내용" } }).expect(201);
  const imageBlock = (await api.post(`/sections/${imageSec.id}/blocks`, { blockType: "IMAGE", scope: "LOCAL" }).expect(201)).body as { id: string };
  await request(testServer).post(`/api/v1/blocks/${imageBlock.id}/revisions/image`).set("Authorization", `Bearer ${api.token}`).attach("file", PNG_1X1, { filename: "x.png", contentType: "image/png" }).expect(201);
  // 문서 명단을 넣고 확정하면 그 버전에도 고정된다(둘 다 옮겨져야 한다)
  await api.post(`/documents/${sdd.id}/signers`, { role: "AUTHOR", org: "OO연구소", name: "홍길동" }).expect(201);
  await api.post(`/documents/${sdd.id}/versions`, { changeSummary: "신규 제정" }).expect(201);
  await api.post(`/projects/${project.id}/schedule`, { kind: "TASK", groupName: "빌드1", name: "요구사항 분석", startDate: "2026-03-02", endDate: "2026-04-30" }).expect(201);
  await api.post(`/projects/${project.id}/schedule`, { kind: "MILESTONE", name: "설계검토회", startDate: "2026-04-15" }).expect(201);
  if (opts.withTrace) {
    const r1 = uniq("R-PKG-SFR"), r2 = uniq("R-PKG-SSR"), d1 = uniq("D-PKG"), t1 = uniq("T-PKG");
    await api.post(`/projects/${project.id}/requirements`, { id: r1, category: "SFR", description: "첫 요구사항" }).expect(201);
    await api.post(`/projects/${project.id}/requirements`, { id: r2, category: "SSR", parentRequirementId: r1 }).expect(201);
    await api.post(`/projects/${project.id}/design-items`, { id: d1, type: "STRUCTURE" }).expect(201);
    await api.post(`/projects/${project.id}/test-cases`, { id: t1, status: "PASS" }).expect(201);
    await api.post("/traceability-links", { requirementId: r1, designId: d1, testId: t1 }).expect(201);
  }
  return { id: project.id, name, sddId: sdd.id, srsId: srs.id, textBlockId: textBlock.id, imageBlockId: imageBlock.id, textSectionNo: textSec.chapterNo };
}

const exportPkg = (projectId: string, as: { token: string } = api) =>
  request(testServer).get(`/api/v1/projects/${projectId}/package`).set("Authorization", `Bearer ${as.token}`).buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on("data", (c: Buffer) => chunks.push(c));
    res.on("end", () => cb(null, Buffer.concat(chunks)));
  });

const importReq = (path: string, pkg: Buffer, fields: Record<string, string> = {}, as: { token: string } = api) => {
  const r = request(testServer).post(`/api/v1${path}`).set("Authorization", `Bearer ${as.token}`).attach("package", pkg, { filename: "pkg.zip", contentType: "application/zip" });
  for (const [k, v] of Object.entries(fields)) r.field(k, v);
  return r;
};

/** 파일 안의 data.json을 고쳐서(manifest의 SHA-256도 다시 계산) 새 zip을 만든다. */
async function rewrite(pkg: Buffer, fn: (data: any) => void): Promise<Buffer> {
  const zip = await JSZip.loadAsync(pkg);
  const data = JSON.parse(await zip.file("data.json")!.async("string"));
  fn(data);
  const buf = Buffer.from(JSON.stringify(data), "utf8");
  zip.file("data.json", buf);
  const manifest = JSON.parse(await zip.file("manifest.json")!.async("string"));
  manifest.files["data.json"] = { sha256: crypto.createHash("sha256").update(buf).digest("hex"), bytes: buf.length };
  zip.file("manifest.json", JSON.stringify(manifest));
  return zip.generateAsync({ type: "nodebuffer" });
}

async function latestText(blockId: string) {
  const row = (await pool.query(`SELECT payload FROM content_block_revisions WHERE block_id = $1 ORDER BY revision_no DESC LIMIT 1`, [blockId])).rows[0] as { payload: { markdown?: string } };
  return row.payload.markdown;
}
const revisionTexts = async (blockId: string) => ((await pool.query(`SELECT payload FROM content_block_revisions WHERE block_id = $1 ORDER BY revision_no`, [blockId])).rows as { payload: { markdown?: string } }[]).map((r) => r.payload.markdown);

/** 사본(새 프로젝트로 가져오기)에서 원본 블록에 해당하는 블록의 id */
async function copyOfBlock(copyId: string, src: Source) {
  const sdd = (await docsOf(copyId)).find((d) => d.documentTypeCode === "SDD" && !d.deviceId)!;
  const sec = (await detailOf(copyId, sdd.id)).sections.find((s) => s.chapterNo === src.textSectionNo)!;
  return { docId: sdd.id, sectionId: sec.id, blockId: sec.blocks.find((b) => b.latestRevision?.payload.markdown === "둘째 내용")!.id };
}

describe("내보내기", () => {
  it("zip에 manifest.json·data.json·이미지가 들어 있고 SHA-256이 맞는다", async () => {
    const src = await buildSource();
    const res = await exportPkg(src.id).expect(200);
    expect(res.headers["content-type"]).toMatch(/application\/zip/);
    expect(res.headers["content-disposition"]).toMatch(/attachment/);
    const zip = await JSZip.loadAsync(res.body as Buffer);
    const manifest = JSON.parse(await zip.file("manifest.json")!.async("string"));
    expect(manifest.format).toBe("autodocsgen-project");
    expect(manifest.project.name).toBe(src.name);
    expect(manifest.counts.project_documents).toBeGreaterThanOrEqual(2);
    const assets = Object.keys(manifest.files).filter((f) => f.startsWith("assets/"));
    expect(assets).toHaveLength(1);
    const data = JSON.parse(await zip.file("data.json")!.async("string"));
    expect(data.tables.content_blocks.length).toBeGreaterThan(0);
    // 파일에는 비밀번호·해시가 들어가지 않는다
    expect(data.users.length).toBeGreaterThan(0);
    for (const u of data.users) expect(Object.keys(u).sort()).toEqual(["email", "id", "name"]);
    expect(JSON.stringify(data)).not.toMatch(/"(password_hash|token_version|failed_logins|locked_until)"/);
  });

  it("프로젝트 소유자만 내보낼 수 있다(읽기 권한만 있는 참여자는 거절)", async () => {
    const src = await buildSource();
    const email = `${uniq("viewer")}@example.com`;
    const user = (await api.post("/users", { name: "검토자", email, role: "REVIEWER", password: PW }).expect(201)).body as { id: string };
    await api.post(`/projects/${src.id}/members`, { userId: user.id, isOwner: false }).expect(201);
    const token = (await request(testServer).post("/api/v1/auth/login").send({ email, password: PW }).expect(200)).body.accessToken as string;
    await exportPkg(src.id, { token }).expect(403);
    const outsider = `${uniq("out")}@example.com`;
    await api.post("/users", { name: "외부", email: outsider, role: "AUTHOR", password: PW }).expect(201);
    const t2 = (await request(testServer).post("/api/v1/auth/login").send({ email: outsider, password: PW }).expect(200)).body.accessToken as string;
    await exportPkg(src.id, { token: t2 }).expect(404);
  });
});

describe("새 프로젝트로 가져오기", () => {
  it("내보낸 프로젝트와 같은 내용의 새 프로젝트가 만들어지고 가져온 사람이 소유자다", async () => {
    const src = await buildSource();
    const pkg = (await exportPkg(src.id).expect(200)).body as Buffer;
    const before = await fingerprint(src.id);

    // 이미지 파일이 없는 서버(다른 설치)에 옮기는 상황: 파일을 지워 두면 가져오면서 되살아나야 한다.
    const imageName = (JSON.parse(await (await JSZip.loadAsync(pkg)).file("manifest.json")!.async("string")) as { files: Record<string, unknown> }).files;
    const assetFile = Object.keys(imageName).find((f) => f.startsWith("assets/"))!.slice("assets/".length);
    const filePath = assetPathOf(assetFile)!;
    fs.unlinkSync(filePath);

    const preview = await importReq("/project-imports/preview", pkg, { mode: "new", newName: uniq("이전사본") }).expect(200);
    expect(preview.body.report.dryRun).toBe(true);
    expect(preview.body.report.counts.project_documents.added).toBeGreaterThanOrEqual(2);
    expect(preview.body.related.map((p: { id: string }) => p.id)).toContain(src.id); // 같은 계보의 프로젝트(합칠 수 있는 것)
    // 미리보기는 아무것도 저장하지 않는다
    const names = (await api.get("/projects").expect(200)).body as { name: string }[];
    expect(names.some((p) => p.name === preview.body.report.project.name)).toBe(false);
    expect(fs.existsSync(filePath)).toBe(false);

    const res = await importReq("/project-imports", pkg, { mode: "new", newName: uniq("이전사본") }).expect(201);
    const copyId = res.body.report.project.id as string;
    expect(copyId).not.toBe(src.id);
    expect(await fingerprint(copyId)).toEqual(before);
    expect(fs.existsSync(filePath)).toBe(true); // 이미지 복원

    const members = (await pool.query(`SELECT is_owner FROM project_members WHERE project_id = $1`, [copyId])).rows;
    expect(members.some((m: { is_owner: unknown }) => m.is_owner === true || m.is_owner === 1)).toBe(true);
    // 이미지 블록의 payload는 같은 파일을 가리킨다
    const img = (await pool.query(`SELECT r.payload FROM content_block_revisions r JOIN content_blocks cb ON cb.id = r.block_id JOIN document_sections ds ON ds.id = cb.owner_section_id JOIN project_documents pd ON pd.id = ds.project_document_id WHERE pd.project_id = $1 AND cb.block_type = 'IMAGE'`, [copyId])).rows as { payload: { assetUrl?: string } }[];
    expect(img.some((r) => r.payload.assetUrl?.includes(assetFile))).toBe(true);
    // 감사 기록
    const audit = (await pool.query(`SELECT action FROM audit_logs WHERE project_id = $1 AND action = 'PROJECT_IMPORTED'`, [copyId])).rows;
    expect(audit).toHaveLength(1);
  });

  it("요구사항·설계·시험·추적 연결도 옮겨진다(원본이 없는 서버에 가져오기). 같은 서버에서는 겹치는 식별자에 -2를 붙여 가져온다", async () => {
    const src = await buildSource({ withTrace: true });
    // 사람이 쓴 글에도 식별자가 있다(더 긴 이름의 일부는 식별자가 아니다)
    const srcReqs = ((await api.get(`/projects/${src.id}/requirements`).expect(200)).body as { id: string }[]).map((r) => r.id);
    const prose = `${srcReqs[0]}과 ${srcReqs[1]}을 따른다. UC-${srcReqs[0]}, ${srcReqs[0]}-9`;
    await api.post(`/blocks/${src.textBlockId}/revisions`, { payload: { markdown: prose } }).expect(201);
    const pkg = (await exportPkg(src.id).expect(200)).body as Buffer;
    const before = await fingerprint(src.id);
    expect((before.requirements as string[]).length).toBe(2);
    expect((before.signers as string[]).length).toBe(1);
    // 같은 서버에 식별자가 이미 있으면(원본이 남아 있음) 다른 프로젝트의 식별자는 건드리지 않고 사본에는 -2를 붙여 가져온다(경고)
    const dup = (await importReq("/project-imports", pkg, { mode: "new", newName: uniq("겹침사본") }).expect(201)).body.report as { project: { id: string }; warnings: string[] };
    expect(dup.warnings.join("\n")).toMatch(/겹쳐 뒤에 -2/);
    const dupReqs = (await api.get(`/projects/${dup.project.id}/requirements`).expect(200)).body as { id: string; parentRequirementId: string | null }[];
    expect(dupReqs.map((r) => r.id).every((id) => id.endsWith("-2"))).toBe(true);
    expect(dupReqs.find((r) => r.parentRequirementId)?.parentRequirementId).toMatch(/-2$/); // 상위 참조도 새 식별자
    const dupLinks = (await api.get(`/projects/${dup.project.id}/traceability-links`).expect(200)).body as { requirementId: string; designId: string; testId: string }[];
    expect(dupLinks).toHaveLength(1);
    expect(dupLinks[0].requirementId).toMatch(/-2$/);
    expect((await api.get(`/projects/${src.id}/requirements`).expect(200)).body.length).toBe(2); // 원본은 그대로
    // 문서 본문·자동 생성 표·절 제목의 식별자도 함께 바뀐다(본문이 다른 프로젝트의 항목을 가리키지 않게)
    const dupPrint = await fingerprint(dup.project.id);
    const dupText = [...(dupPrint.blocks as string[]), ...(dupPrint.sections as string[])].filter((t) => !t.includes("id-rule-format")).join("\n");
    expect(dupText).toContain(`${srcReqs[0]}-2과 ${srcReqs[1]}-2을 따른다. UC-${srcReqs[0]}, ${srcReqs[0]}-9`);
    for (const id of srcReqs) expect(dupText.replace(prose.slice(prose.indexOf("UC-")), "")).not.toMatch(new RegExp(`${id}(?!-2)`));
    const keys = (await pool.query(`SELECT ds.generated_key AS k FROM document_sections ds JOIN project_documents pd ON pd.id = ds.project_document_id WHERE pd.project_id = $1 AND ds.generated_kind LIKE 'req-%'`, [dup.project.id])).rows as { k: string }[];
    expect(keys.every((r) => r.k.endsWith("-2"))).toBe(true);
    // 식별자를 바꿔 가져온 사본에도 원본의 파일을 합칠 수 있다(처음 만든 곳의 식별자를 기억해 같은 항목으로 알아본다)
    const back = (await importReq("/project-imports", pkg, { mode: "merge", targetProjectId: dup.project.id }).expect(200)).body.report as { counts: Record<string, { added: number }> };
    expect(back.counts.requirement_items.added).toBe(0);
    expect(back.counts.design_items.added).toBe(0);
    expect(back.counts.traceability_links.added).toBe(0);
    expect(((await api.get(`/projects/${dup.project.id}/requirements`).expect(200)).body as unknown[]).length).toBe(2);
    // 사본을 다시 내보내면 처음 만든 곳의 식별자로 나간다(식별자를 바꿔 가져온 것도 같은 항목으로 이어진다)
    const reExport = await JSZip.loadAsync(((await exportPkg(dup.project.id).expect(200)).body as Buffer));
    const reData = JSON.parse(await reExport.file("data.json")!.async("string"));
    expect(reData.tables.requirement_items.map((r: { id: string }) => r.id).every((id: string) => !id.endsWith("-2"))).toBe(true);
    const reText = reData.tables.content_block_revisions.map((r: { payload: unknown }) => JSON.stringify(r.payload)).join("\n") as string;
    expect(reText).toContain(prose); // 글 속의 식별자도 처음 것으로
    await api.delete(`/projects/${dup.project.id}`).expect(204);

    await api.delete(`/projects/${src.id}`).expect(204);
    const res = await importReq("/project-imports", pkg, { mode: "new" }).expect(201);
    expect(res.body.report.project.name).toBe(src.name);
    const after = await fingerprint(res.body.report.project.id);
    expect(after).toEqual(before);
    expect(after.trace).toHaveLength(1);
  });
});

describe("합치기", () => {
  /** 원본과 사본(둘 다 같은 서버)을 만든다 */
  async function pair() {
    const src = await buildSource();
    const pkg0 = (await exportPkg(src.id).expect(200)).body as Buffer;
    const copy = (await importReq("/project-imports", pkg0, { mode: "new" }).expect(201)).body.report.project.id as string;
    return { src, pkg0, copy };
  }

  it("외부 라이브러리 식별자는 설치마다 매기므로, 식별자만 같고 이름이 다르면 다른 라이브러리로 새 식별자를 받아 들어온다", async () => {
    const { src, copy } = await pair();
    await api.post(`/projects/${src.id}/external-libraries`, { name: "Qt", libraryType: "OPEN_SOURCE" }).expect(201);
    await api.post(`/projects/${copy}/external-libraries`, { name: "Boost", libraryType: "OPEN_SOURCE" }).expect(201);
    const pkg = (await exportPkg(src.id).expect(200)).body as Buffer;
    await importReq("/project-imports", pkg, { mode: "merge", targetProjectId: copy, policy: "incoming" }).expect(200);
    const libs = ((await api.get(`/projects/${copy}/external-libraries`).expect(200)).body as { code: string; name: string }[]).map((l) => [l.code, l.name]).sort();
    expect(libs).toEqual([["lib-001", "Boost"], ["lib-002", "Qt"]]);
  });

  it("바뀐 것이 없으면 아무것도 바뀌지 않는다", async () => {
    const { src, copy } = await pair();
    const pkg = (await exportPkg(src.id).expect(200)).body as Buffer;
    const before = await fingerprint(copy);
    const res = await importReq("/project-imports", pkg, { mode: "merge", targetProjectId: copy }).expect(200);
    const added = Object.entries(res.body.report.counts as Record<string, { added: number; updated: number }>).filter(([t, c]) => (c.added || c.updated) && t !== "audit_logs");
    expect(added).toEqual([]);
    expect(res.body.report.conflicts).toEqual([]);
    expect(await fingerprint(copy)).toEqual(before);
  });

  it("양쪽에서 다르게 고친 블록은 리비전 이력을 합치고 정책대로 현재 내용을 고른다(newer·local·incoming)", async () => {
    for (const policy of ["newer", "local", "incoming"] as const) {
      const { src, copy } = await pair();
      // 수정 시각(초 단위)은 newer만 비교하므로 그때만 기다린다.
      const tick = () => (policy === "newer" ? sleep(1100) : Promise.resolve());
      await tick();
      await api.post(`/blocks/${src.textBlockId}/revisions`, { payload: { markdown: "원본에서 고침" } }).expect(201);
      await tick();
      const c = await copyOfBlock(copy, src);
      await api.post(`/blocks/${c.blockId}/revisions`, { payload: { markdown: "사본에서 고침" } }).expect(201);
      // 원본에서만 새 블록, 사본에서만 일정 추가
      const added = (await api.post(`/sections/${(await detailOf(src.id, src.sddId)).sections.filter((s) => !s.locked && (s.contentLock ?? "NONE") === "NONE")[2].id}/blocks`, { blockType: "TEXT", scope: "LOCAL" }).expect(201)).body as { id: string };
      await api.post(`/blocks/${added.id}/revisions`, { payload: { markdown: "원본에만 있는 블록" } }).expect(201);
      await api.post(`/projects/${copy}/schedule`, { kind: "MILESTONE", name: "사본에만 있는 회의", startDate: "2026-06-01" }).expect(201);

      const pkg = (await exportPkg(src.id).expect(200)).body as Buffer;
      const preview = await importReq("/project-imports/preview", pkg, { mode: "merge", targetProjectId: copy, policy }).expect(200);
      expect(preview.body.report.conflicts.some((x: { table: string }) => x.table === "content_block_revisions")).toBe(true);
      expect(await latestText(c.blockId)).toBe("사본에서 고침"); // 미리보기는 저장하지 않는다

      const res = await importReq("/project-imports", pkg, { mode: "merge", targetProjectId: copy, policy }).expect(200);
      const expected = policy === "incoming" ? "원본에서 고침" : "사본에서 고침"; // newer: 사본이 나중에 고쳤다
      expect(await latestText(c.blockId)).toBe(expected);
      // 이력은 양쪽 리비전이 모두 남고 번호가 이어진다
      const texts = await revisionTexts(c.blockId);
      expect(texts).toHaveLength(4);
      expect(texts).toContain("원본에서 고침");
      expect(texts).toContain("사본에서 고침");
      const nos = (await pool.query(`SELECT revision_no FROM content_block_revisions WHERE block_id = $1 ORDER BY revision_no`, [c.blockId])).rows.map((r: { revision_no: number }) => Number(r.revision_no));
      expect(nos).toEqual([1, 2, 3, 4]);
      // 한쪽에만 있던 것은 모두 남는다
      const sched = (await pool.query(`SELECT name FROM project_schedule_items WHERE project_id = $1`, [copy])).rows.map((r: { name: string }) => r.name);
      expect(sched).toContain("사본에만 있는 회의");
      expect(sched).toContain("설계검토회");
      const fp = await fingerprint(copy);
      expect((fp.blocks as string[]).some((b) => b.includes("원본에만 있는 블록"))).toBe(true);
      // 같은 파일을 한 번 더 합쳐도 달라지지 않는다(멱등)
      const again = await importReq("/project-imports", pkg, { mode: "merge", targetProjectId: copy, policy }).expect(200);
      expect(await fingerprint(copy)).toEqual(fp);
      expect(res.body.report.conflicts.length).toBeGreaterThan(0);
      expect(again.body.report.counts.content_block_revisions.added).toBe(0);
    }
  }, 60_000);

  it("같은 프로젝트에서 나온 사본이 아니면 합칠 수 없다", async () => {
    const { src } = await pair();
    const other = await buildSource();
    const pkg = (await exportPkg(src.id).expect(200)).body as Buffer;
    const res = await importReq("/project-imports", pkg, { mode: "merge", targetProjectId: other.id }).expect(409);
    expect(res.body.detail).toMatch(/같은 프로젝트에서 나온 사본이 아니어서/);
  });

  it("합치기는 대상 프로젝트의 소유자만 할 수 있다", async () => {
    const { src, copy } = await pair();
    const pkg = (await exportPkg(src.id).expect(200)).body as Buffer;
    const email = `${uniq("author")}@example.com`;
    const user = (await api.post("/users", { name: "작성자", email, role: "AUTHOR", password: PW }).expect(201)).body as { id: string };
    await api.post(`/projects/${copy}/members`, { userId: user.id, isOwner: false }).expect(201);
    const token = (await request(testServer).post("/api/v1/auth/login").send({ email, password: PW }).expect(200)).body.accessToken as string;
    await importReq("/project-imports", pkg, { mode: "merge", targetProjectId: copy }, { token }).expect(403);
    // 참여자가 아닌 프로젝트는 존재를 알리지 않는다
    const other = await buildSource();
    await importReq("/project-imports", pkg, { mode: "merge", targetProjectId: other.id }, { token }).expect(404);
  });
});

describe("이전 파일 검증", () => {
  it("zip이 아니거나 손상·변조된 파일, 다른 형식은 422", async () => {
    const src = await buildSource();
    const pkg = (await exportPkg(src.id).expect(200)).body as Buffer;
    const garbage = await importReq("/project-imports/preview", Buffer.from("not a zip"), { mode: "new" }).expect(422);
    expect(garbage.body.detail).toMatch(/이전 파일을 읽을 수 없습니다/);

    // data.json을 manifest 갱신 없이 바꾸면 SHA-256 불일치
    const zip = await JSZip.loadAsync(pkg);
    zip.file("data.json", (await zip.file("data.json")!.async("string")).replace(src.name, "변조"));
    const tampered = await zip.generateAsync({ type: "nodebuffer" });
    const t = await importReq("/project-imports/preview", tampered, { mode: "new" }).expect(422);
    expect(t.body.detail).toMatch(/손상/);

    // 이미지 파일을 바꿔치기해도 같은 방식으로 잡힌다
    const zip2 = await JSZip.loadAsync(pkg);
    const assetName = Object.keys(zip2.files).find((f) => f.startsWith("assets/") && !zip2.files[f].dir)!;
    zip2.file(assetName, Buffer.from("<svg onload=alert(1)>"));
    await importReq("/project-imports/preview", await zip2.generateAsync({ type: "nodebuffer" }), { mode: "new" }).expect(422);

    // 다른 형식의 zip
    const other = new JSZip();
    other.file("manifest.json", JSON.stringify({ format: "other", formatVersion: 1, files: {} }));
    await importReq("/project-imports/preview", await other.generateAsync({ type: "nodebuffer" }), { mode: "new" }).expect(422);
    // 더 새로운 형식
    const newer = await JSZip.loadAsync(pkg);
    const m = JSON.parse(await newer.file("manifest.json")!.async("string"));
    m.formatVersion = 99;
    newer.file("manifest.json", JSON.stringify(m));
    const nv = await importReq("/project-imports/preview", await newer.generateAsync({ type: "nodebuffer" }), { mode: "new" }).expect(422);
    expect(nv.body.detail).toMatch(/새로운 형식/);
    // 파일 없이 요청
    await request(testServer).post("/api/v1/project-imports/preview").set("Authorization", `Bearer ${api.token}`).field("mode", "new").expect(422);
  });

  it("이 서버에 없는 문서 종류가 들어 있으면 거절하고, 계정이 없는 참여자·작성자는 경고만 한다", async () => {
    const src = await buildSource();
    const pkg = (await exportPkg(src.id).expect(200)).body as Buffer;
    const unknownType = await rewrite(pkg, (d) => {
      d.tables.project_documents[0].document_type_code = "NOPE";
    });
    const r = await importReq("/project-imports/preview", unknownType, { mode: "new" }).expect(422);
    expect(r.body.detail).toMatch(/서버에 없는 문서 종류/);

    // 프로젝트 글자 열은 화면과 같은 길이 한도·형식을 지켜야 한다(표지·머리말에 들어간다).
    const longName = await rewrite(pkg, (d) => {
      d.project.name = "가".repeat(201);
    });
    expect((await importReq("/project-imports/preview", longName, { mode: "new" }).expect(422)).body.detail).toMatch(/name/);
    const objAbbr = await rewrite(pkg, (d) => {
      d.project.device_abbr = { x: 1 };
    });
    expect((await importReq("/project-imports/preview", objAbbr, { mode: "new" }).expect(422)).body.detail).toMatch(/device_abbr/);

    const ghost = await rewrite(pkg, (d) => {
      d.users.push({ id: "ghost", email: "ghost@nowhere.example", name: "유령" });
      d.tables.project_members.push({ user_id: "ghost", role: "AUTHOR", is_owner: false, added_at: null });
      d.tables.content_block_revisions[d.tables.content_block_revisions.length - 1].author_id = "ghost";
    });
    const ok = await importReq("/project-imports/preview", ghost, { mode: "new" }).expect(200);
    expect(ok.body.report.users.unmatched).toContain("ghost@nowhere.example");
    expect(ok.body.report.warnings.join("\n")).toMatch(/ghost@nowhere\.example/);
    expect(ok.body.report.warnings.join("\n")).toMatch(/작성자 계정을 이 서버에서 찾을 수 없는 리비전/);
  });

  it("이전 파일의 값은 SQL이 아니라 값으로만 쓰인다(따옴표·SQL 조각이 든 이름)", async () => {
    const src = await buildSource();
    const pkg = (await exportPkg(src.id).expect(200)).body as Buffer;
    const evil = "'); DROP TABLE users; --";
    const bad = await rewrite(pkg, (d) => {
      d.project.name = evil;
      d.tables.devices[0].name = evil;
    });
    const res = await importReq("/project-imports", bad, { mode: "new" }).expect(201);
    expect(res.body.report.project.name).toBe(evil);
    expect((await pool.query(`SELECT COUNT(*) AS n FROM users`)).rows[0].n).toBeTruthy();
  });
});

describe("합치기의 값 비교", () => {
  it("JSON은 객체 키 순서와 무관하게 비교한다(PostgreSQL jsonb는 키 순서를 바꿔 저장한다)", () => {
    const written = { steps: [{ procedure: "실행", expected: "표시", result: "", note: "", branch: false }], criteria: ["기준"] };
    const fromJsonb = { criteria: ["기준"], steps: [{ note: "", branch: false, result: "", expected: "표시", procedure: "실행" }] };
    expect(sameValue(written, fromJsonb)).toBe(true);
    expect(sameValue(written, { ...fromJsonb, criteria: ["다른 기준"] })).toBe(false);
    expect(sameValue([1, 2], [2, 1])).toBe(false); // 배열 순서는 의미가 있다
  });
});

describe("사업 유형·수준의 이전", () => {
  it("새 프로젝트로 가져오면 유형·수준·열지 않는 회의가 따라오고, 합치기는 유형·수준을 바꾸지 않는다", async () => {
    const src = (await api.post("/projects", { name: uniq("유형이전"), programType: "CORE_TECH", controlLevel: "STRICT", controlLevelReason: "체계 탑재" }).expect(201)).body;
    const pkg = (await exportPkg(src.id).expect(200)).body as Buffer;
    const copyId = (await importReq("/project-imports", pkg, { mode: "new" }).expect(201)).body.report.project.id as string;
    expect((await api.get(`/projects/${copyId}`).expect(200)).body).toMatchObject({ programType: "CORE_TECH", controlLevel: "STRICT", controlLevelReason: "체계 탑재" });

    // 알 수 없는 값은 기본값(체계개발·엄격)으로 들어온다.
    const odd = await rewrite(pkg, (data) => {
      data.project.program_type = "WHATEVER";
      data.project.control_level = "LOOSE";
    });
    const oddId = (await importReq("/project-imports", odd, { mode: "new" }).expect(201)).body.report.project.id as string;
    expect((await api.get(`/projects/${oddId}`).expect(200)).body).toMatchObject({ programType: "SYSTEM_DEV", controlLevel: "STRICT", controlLevelReason: null });

    // 합치기: 원본 파일의 유형·수준이 달라도 대상 프로젝트의 값은 그대로다.
    const changed = await rewrite(pkg, (data) => {
      data.project.program_type = "SYSTEM_DEV";
      data.project.control_level = "FLEXIBLE";
    });
    await importReq("/project-imports", changed, { mode: "merge", targetProjectId: copyId, policy: "incoming" }).expect(200);
    expect((await api.get(`/projects/${copyId}`).expect(200)).body).toMatchObject({ programType: "CORE_TECH", controlLevel: "STRICT" });
  });
});
