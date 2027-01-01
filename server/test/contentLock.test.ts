import { pool } from "../src/db";
import { beforeAll, describe, expect, it } from "vitest";
import { Api, createProjectWithDoc, loginClient } from "./helpers";

// 절별 내용 제한(section_templates.content_lock): 구분용(NO_CONTENT)·표준 문안/고정 형식(FIXED)·첨삭만(EDIT_ONLY).
type Sec = { id: string; chapterNo: string; contentLock?: string; blocks: { id: string; latestRevision?: { payload: unknown } }[] };

describe("절별 내용 제한", () => {
  let api: Api;
  let projectId: string;
  let documentId: string;
  const sec = async (no: string) =>
    ((await api.get(`/projects/${projectId}/documents/${documentId}`).expect(200)).body.sections as Sec[]).find((s) => s.chapterNo === no)!;

  beforeAll(async () => {
    api = await loginClient();
    const { project, doc } = await createProjectWithDoc(api, "SDD");
    projectId = project.id;
    documentId = doc.id;
  });

  it("문서 상세가 절의 contentLock을 돌려준다", async () => {
    expect((await sec("1")).contentLock).toBe("NO_CONTENT");
    expect((await sec("1.2.1")).contentLock).toBe("FIXED");
    expect((await sec("1.2.3.1")).contentLock).toBe("EDIT_ONLY");
    expect((await sec("2.1")).contentLock).toBe("NONE");
  });

  it("구분용(NO_CONTENT) 절에는 블록을 추가할 수 없다", async () => {
    const s = await sec("1");
    await api.post(`/sections/${s.id}/blocks`, { blockType: "TEXT", scope: "LOCAL", orderIndex: 0 }).expect(409);
  });

  it("표준 문안(FIXED) 절은 내용 수정·블록 추가·삭제가 모두 막힌다", async () => {
    const s = await sec("1.2.1");
    expect(s.blocks.length).toBeGreaterThan(0);
    const blockId = s.blocks[0].id;
    await api.post(`/blocks/${blockId}/revisions`, { payload: { markdown: "임의 수정" } }).expect(409);
    await api.post(`/sections/${s.id}/blocks`, { blockType: "TEXT", scope: "LOCAL", orderIndex: 9 }).expect(409);
    await api.delete(`/sections/${s.id}/blocks/${blockId}`).expect(409);
  });

  it("표준 문안은 프로젝트 정보를 바꾸면 새 값이 되고, 어긋난 문안은 '예시 다시 가져오기'로 다시 채운다", async () => {
    await api.patch(`/projects/${projectId}`, { name: "변경된 프로젝트명" }).expect(200);
    const s = await sec("1.2.1");
    expect(JSON.stringify(s.blocks[0].latestRevision?.payload)).toContain("변경된 프로젝트명");
    // 서식과 어긋난 옛 문안(서식이 바뀌기 전에 만든 문서)
    await pool.query(`UPDATE content_block_revisions SET payload = $1 WHERE block_id = $2`, [{ markdown: "옛 문안" }, s.blocks[0].id]);
    await api.post(`/projects/${projectId}/documents/${documentId}/sections/${s.id}/restore-samples`).expect(200);
    const after = await sec("1.2.1");
    expect(JSON.stringify(after.blocks[0].latestRevision?.payload)).toContain("변경된 프로젝트명");
  });

  it("고정 형식 중 첨삭 허용(EDIT_ONLY) 절은 기존 블록 수정만 가능하다", async () => {
    const s = await sec("1.2.3.1");
    const block = s.blocks[0];
    expect(block).toBeTruthy();
    const latest = block.latestRevision!.payload as Record<string, unknown>;
    await api.post(`/blocks/${block.id}/revisions`, { payload: latest }).expect(201);
    await api.post(`/sections/${s.id}/blocks`, { blockType: "TEXT", scope: "LOCAL", orderIndex: 9 }).expect(409);
    await api.delete(`/sections/${s.id}/blocks/${block.id}`).expect(409);
  });

  it("제한이 없는 절은 지금처럼 자유롭게 추가한다", async () => {
    const s = await sec("2.1");
    await api.post(`/sections/${s.id}/blocks`, { blockType: "TEXT", scope: "LOCAL", orderIndex: 9 }).expect(201);
  });
});
