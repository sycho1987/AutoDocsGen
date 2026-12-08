import { beforeAll, describe, expect, it } from "vitest";
import formatSections from "../src/seed-data/format-sections.json";
import formatSections2022 from "../src/seed-data/format-sections-2022.json";
import { pool } from "../src/db";
import { withTransaction } from "../src/http";
import { MANUAL_2022, MANUAL_2024 } from "../src/services/manualVersions";
import { titleMustMatch, upgradeChangedTemplates } from "../src/services/templateUpgrade";
import { Api, createProjectWithDoc, getDocumentDetail, loginClient, uniq } from "./helpers";

// 표준 목차를 고친 뒤(npm run seed) 이미 만든 문서의 처리(services/templateUpgrade.ts).
const chapters = (version: string, code: string) =>
  ((version === MANUAL_2022 ? formatSections2022 : formatSections) as { code: string; sections: { chapterNo: string }[] }[]).find((d) => d.code === code)!.sections.map((s) => s.chapterNo);
const run = () => withTransaction((c) => upgradeChangedTemplates(c, chapters));

/** 지금 목차로 만든 문서를 고치기 전 목차의 모양으로 되돌린다: 2.1의 제목이 다르고, 지금 서식에 없는 1.3 절 템플릿을 쓴다. */
async function makeOld(docId: string) {
  await pool.query(`UPDATE document_sections SET title = '정부 문서' WHERE project_document_id = $1 AND chapter_no = '2.1'`, [docId]);
  const find = async () => (await pool.query(`SELECT id FROM section_templates WHERE manual_version = $1 AND document_type_code = 'STrP' AND chapter_no = '1.3'`, [MANUAL_2024])).rows[0]?.id as string | undefined;
  if (!(await find())) {
    await pool.query(
      `INSERT INTO section_templates (manual_version, document_type_code, parent_section_id, chapter_no, title, order_index)
       VALUES ($1, 'STrP', (SELECT id FROM section_templates WHERE manual_version = $1 AND document_type_code = 'STrP' AND chapter_no = '1'), '1.3', '문서개요', 90)`,
      [MANUAL_2024]
    );
  }
  await pool.query(
    `INSERT INTO document_sections (project_document_id, template_section_id, parent_section_id, chapter_no, title, order_index)
     VALUES ($1, $2, (SELECT id FROM document_sections WHERE project_document_id = $1 AND chapter_no = '1'), '1.3', '문서개요', 90)`,
    [docId, await find()]
  );
}

describe("목차를 고친 문서의 기존 절 정리", () => {
  let api: Api;
  beforeAll(async () => {
    api = await loginClient();
  });

  it("손대지 않은 문서는 새 목차로 다시 만들고, 손댄 문서는 내용을 그대로 두고 맞지 않는 절만 직접 추가한 절로 바꾼다", async () => {
    const clean = await createProjectWithDoc(api, "STrP");
    const edited = await createProjectWithDoc(api, "STrP");
    const target = (await getDocumentDetail(api, edited.project.id, edited.doc.id)).sections.find((s) => s.chapterNo === "2.1")!;
    const block = (await api.post(`/sections/${target.id}/blocks`, { blockType: "TEXT", scope: "LOCAL", orderIndex: 0 }).expect(201)).body;
    await api.post(`/blocks/${block.id}/revisions`, { payload: { markdown: "사람이 쓴 내용" } }).expect(201);
    await makeOld(clean.doc.id);
    await makeOld(edited.doc.id);

    expect(await run()).toMatchObject({ rebuilt: 1, detachedDocs: 1 });

    const rebuilt = (await getDocumentDetail(api, clean.project.id, clean.doc.id)).sections;
    expect(rebuilt.map((s) => s.chapterNo)).toEqual(chapters(MANUAL_2024, "STrP"));
    expect(rebuilt.find((s) => s.chapterNo === "2.1")!.title).toBe("설비");

    const kept = (await pool.query(`SELECT id, chapter_no AS "chapterNo", title, template_section_id AS t FROM document_sections WHERE project_document_id = $1`, [edited.doc.id])).rows as { id: string; chapterNo: string; title: string; t: string | null }[];
    expect(kept.find((s) => s.chapterNo === "2.1")).toMatchObject({ id: target.id, title: "정부 문서", t: null });
    expect(kept.find((s) => s.chapterNo === "1.3")).toMatchObject({ title: "문서개요", t: null });
    expect(kept.find((s) => s.chapterNo === "2.2")!.t).not.toBeNull();
    const detail = (await getDocumentDetail(api, edited.project.id, edited.doc.id)).sections.find((s) => s.chapterNo === "2.1")!;
    expect(JSON.stringify(detail)).toContain("사람이 쓴 내용");

    // 지금 서식에 없는 템플릿은 사라져 새 문서에 들어오지 않고, 다시 불러도 바뀌는 것이 없다
    expect((await pool.query(`SELECT 1 AS x FROM section_templates WHERE manual_version = $1 AND document_type_code = 'STrP' AND chapter_no = '1.3'`, [MANUAL_2024])).rows).toEqual([]);
    expect(await run()).toEqual({ rebuilt: 0, detachedDocs: 0, addedSections: 0 });
  });

  it("2022 SDD에 더한 4.1.4 하드웨어 자원은 기존 문서에도 넣는다", async () => {
    const pid = (await api.post("/projects", { name: uniq("2022SDD"), manualVersion: MANUAL_2022 }).expect(201)).body.id as string;
    await api.put(`/projects/${pid}/documents`, [{ documentTypeCode: "SDD", status: "PLANNED" }]).expect(200);
    const docId = ((await api.get(`/projects/${pid}/documents`).expect(200)).body as { id: string }[])[0].id;
    await pool.query(`DELETE FROM document_sections WHERE project_document_id = $1 AND chapter_no = '4.1.4'`, [docId]);
    expect((await run()).addedSections).toBe(1);
    const added = (await getDocumentDetail(api, pid, docId)).sections.find((s) => s.chapterNo === "4.1.4")!;
    expect(added.title).toBe("하드웨어 자원");
    expect(JSON.stringify(added)).toContain("개발에 필요한 하드웨어 자원");
  });

  it("이전 파일의 절은 목차를 고친 문서만 제목까지 같을 때 표준 절로 잇는다", () => {
    expect(titleMustMatch(MANUAL_2024, "STrP")).toBe(true);
    expect(titleMustMatch(MANUAL_2022, "SCS")).toBe(true);
    expect(titleMustMatch(MANUAL_2024, "SCS")).toBe(false);
    expect(titleMustMatch(MANUAL_2024, "SRS")).toBe(false);
  });
});
