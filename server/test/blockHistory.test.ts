import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { pool } from "../src/db";
import { CHROME_PATH } from "../src/services/chrome";
import { Api, addTextBlock, createProjectWithDoc, getDocumentDetail, loginClient, uniq } from "./helpers";
import { testServer } from "./server";

// 블록 이전 내용 보기와 되돌리기(services/blockHistory.ts)

let api: Api;
let projectId: string;
let documentId: string;
let sectionId: string;
beforeAll(async () => {
  api = await loginClient();
  const { project, doc } = await createProjectWithDoc(api);
  projectId = project.id;
  documentId = doc.id;
  sectionId = (await getDocumentDetail(api, projectId, documentId)).sections.find((s) => s.chapterNo === "2.1")!.id;
}, 60_000);

type Entry = { id: string; revisionNo: number; authorName: string | null; auto: boolean; versions: string[] };
const history = async (blockId: string) => (await api.get(`/blocks/${blockId}/history`).expect(200)).body as Entry[];
const save = async (blockId: string, payload: Record<string, unknown>) => (await api.post(`/blocks/${blockId}/revisions`, { payload }).expect(201)).body as { id: string };
const newBlock = async (blockType: string) => (await api.post(`/sections/${sectionId}/blocks`, { blockType, scope: "LOCAL", orderIndex: 90 }).expect(201)).body.id as string;

describe("블록 이전 내용", () => {
  it("이력은 최신순이고 내용 없이 저장한 사람·때를 준다. 내용은 하나씩 읽는다", async () => {
    const block = await addTextBlock(api, sectionId, "첫 내용");
    await save(block.id, { markdown: "둘째 내용" });
    const h = await history(block.id);
    expect(h.map((x) => x.revisionNo)).toEqual([2, 1]);
    expect(h[0]).toMatchObject({ auto: false, versions: [] });
    expect(h[0].authorName).toBeTruthy();
    expect(h[0]).not.toHaveProperty("payload");
    expect((await api.get(`/blocks/${block.id}/revisions/${h[1].id}`).expect(200)).body).toMatchObject({ revisionNo: 1, payload: { markdown: "첫 내용" } });
  });

  it("되돌리면 그 내용이 새 리비전이 되고 이력은 모두 남는다", async () => {
    const block = await addTextBlock(api, sectionId, "원래 내용");
    const wrong = await save(block.id, { markdown: "잘못 저장" });
    const first = (await history(block.id))[1];
    const res = await api.post(`/blocks/${block.id}/revisions/${first.id}/restore`, { latestRevisionId: wrong.id }).expect(201);
    expect(res.body).toMatchObject({ revisionNo: 3, payload: { markdown: "원래 내용" } });
    expect((await history(block.id)).map((x) => x.revisionNo)).toEqual([3, 2, 1]);
  });

  it("그 사이 새로 저장됐으면 409, 지금 내용이면 422, 다른 블록의 리비전이나 틀린 id는 404", async () => {
    const block = await addTextBlock(api, sectionId, "가");
    const second = await save(block.id, { markdown: "나" });
    const first = (await history(block.id))[1];
    const third = await save(block.id, { markdown: "다른 사람이 저장" });
    const at = `/blocks/${block.id}/revisions`;
    expect((await api.post(`${at}/${first.id}/restore`, { latestRevisionId: second.id }).expect(409)).body.detail).toMatch(/새로 저장/);
    await api.post(`${at}/${third.id}/restore`, { latestRevisionId: third.id }).expect(422);
    await api.post(`${at}/${first.id}/restore`, {}).expect(422);
    const other = await addTextBlock(api, sectionId, "남의 블록");
    const foreign = (await history(other.id))[0];
    await api.get(`${at}/${foreign.id}`).expect(404);
    await api.post(`${at}/${foreign.id}/restore`, { latestRevisionId: third.id }).expect(404);
    await api.get(`${at}/not-a-uuid`).expect(404);
    expect(await history(block.id)).toHaveLength(3); // 거절된 요청은 아무것도 저장하지 않는다
  });

  it("자동 생성된 내용은 표시되고, 되돌리면 표시를 빼 자동 갱신이 덮지 않게 한다", async () => {
    const id = await newBlock("TABLE");
    const table = { columns: ["가"], rows: [["1"]] };
    await pool.query(`INSERT INTO content_block_revisions (block_id, revision_no, payload) VALUES ($1, 1, $2)`, [id, { ...table, generator: { kind: "x", signature: "s" } }]);
    const mine = await save(id, { columns: ["가"], rows: [["generator"]] }); // 칸의 글자가 generator여도 자동 생성이 아니다
    const h = await history(id);
    expect(h.map((x) => [x.auto, Boolean(x.authorName)])).toEqual([[false, true], [true, false]]);
    const res = await api.post(`/blocks/${id}/revisions/${h[1].id}/restore`, { latestRevisionId: mine.id }).expect(201);
    expect(res.body.payload).toEqual(table);
  });

  it.skipIf(!CHROME_PATH)("도식은 되돌릴 때 서버가 다시 그려 저장한다", async () => {
    const id = await newBlock("DIAGRAM");
    await save(id, { diagramType: "flowchart", mermaidSource: 'flowchart LR\n A["옛 그림"] --> B["끝"]', caption: "흐름" });
    const now = await save(id, { diagramType: "flowchart", mermaidSource: 'flowchart LR\n A["새 그림"] --> B["끝"]', caption: "흐름" });
    const res = await api.post(`/blocks/${id}/revisions/${(await history(id))[1].id}/restore`, { latestRevisionId: now.id }).expect(201);
    expect(res.body.payload.svg).toContain("옛 그림");
    expect(res.body.payload.caption).toBe("흐름");
  });

  it("보기 역할은 보기만, 참여하지 않은 사람은 볼 수 없다", async () => {
    const block = await addTextBlock(api, sectionId, "가");
    const last = await save(block.id, { markdown: "나" });
    const first = (await history(block.id))[1];
    const email = `${uniq("hist")}@example.com`;
    const user = (await api.post("/users", { name: "보기", email, role: "REVIEWER", password: "viewer-pass-1" }).expect(201)).body;
    const token = (await request(testServer).post("/api/v1/auth/login").send({ email, password: "viewer-pass-1" }).expect(200)).body.accessToken as string;
    const as = (method: "get" | "post", p: string, body?: object) => request(testServer)[method](`/api/v1${p}`).set("Authorization", `Bearer ${token}`).send(body);
    await as("get", `/blocks/${block.id}/history`).expect(404);
    await as("get", `/blocks/${block.id}/revisions/${first.id}`).expect(404);
    await api.post(`/projects/${projectId}/members`, { userId: user.id }).expect(201);
    await as("get", `/blocks/${block.id}/history`).expect(200);
    await as("get", `/blocks/${block.id}/revisions/${first.id}`).expect(200);
    await as("post", `/blocks/${block.id}/revisions/${first.id}/restore`, { latestRevisionId: last.id }).expect(403);
  });

  it("표준 문안(고정) 절은 409, 확정한 버전에 든 내용은 버전이 표시된다", async () => {
    const detail = (await api.get(`/projects/${projectId}/documents/${documentId}`).expect(200)).body as { sections: { contentLock: string; blocks: { id: string; latestRevision: { id: string } | null }[] }[] };
    const fixed = detail.sections.filter((s) => s.contentLock === "FIXED").flatMap((s) => s.blocks).find((b) => b.latestRevision)!;
    await api.post(`/blocks/${fixed.id}/revisions/${fixed.latestRevision!.id}/restore`, { latestRevisionId: fixed.latestRevision!.id }).expect(409);

    const block = await addTextBlock(api, sectionId, "확정할 내용");
    const v = (await api.post(`/documents/${documentId}/versions`, { changeSummary: "신규 제정" }).expect(201)).body as { versionNo: string };
    await save(block.id, { markdown: "확정 뒤 수정" });
    const h = await history(block.id);
    expect(h[0].versions).toEqual([]);
    expect(h[1].versions).toEqual([`SDD ${v.versionNo}`]);
  });
});
