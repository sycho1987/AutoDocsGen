import { beforeAll, describe, expect, it } from "vitest";
import { pool } from "../src/db";
import { MANUAL_2022, MANUAL_2024 } from "../src/services/manualVersions";
import { APPENDIX_CHAPTER, autoParentChapters, parentChapterOf, restoreStandardSections } from "../src/services/sectionStructure";
import { Api, createProjectWithDoc, getDocumentDetail, loginClient } from "./helpers";

// 목차 구조: 표준 목차의 번호·제목은 고정, 있는 장 아래의 절과 새 부록만 추가, 자동 생성 자리 아래는 추가 불가(services/sectionStructure.ts).
let api: Api;
beforeAll(async () => {
  api = await loginClient();
});

describe("목차 구조 규칙 (순수 함수)", () => {
  it("상위 번호와 부록 번호", () => {
    expect(parentChapterOf("3.5.1")).toBe("3.5");
    expect(parentChapterOf("부록B.1")).toBe("부록B");
    expect(parentChapterOf("3")).toBeNull();
    expect(APPENDIX_CHAPTER.test("부록B")).toBe(true);
    expect(APPENDIX_CHAPTER.test("부록")).toBe(false);
    expect(APPENDIX_CHAPTER.test("9")).toBe(false);
  });

  it("자동 생성 자리는 규정마다 다르다(SDD CSC/CSU, SRS 요구사항, 시험 케이스)", () => {
    expect([...autoParentChapters(MANUAL_2024, "SDD")]).toEqual(expect.arrayContaining(["3.2", "3.2.2", "4.1"]));
    expect([...autoParentChapters(MANUAL_2022, "SDD")]).toEqual(expect.arrayContaining(["4.2", "4.2.2", "5"]));
    expect([...autoParentChapters(MANUAL_2024, "SRS")]).toEqual(["2.2"]);
    expect([...autoParentChapters(MANUAL_2022, "SRS")]).toEqual(["3.2"]);
    expect([...autoParentChapters(MANUAL_2024, "STD")]).toEqual(["7"]);
    expect([...autoParentChapters(MANUAL_2022, "STD")]).toEqual(["5"]);
    expect([...autoParentChapters(MANUAL_2022, "STR")]).toEqual(["6"]);
    expect([...autoParentChapters(MANUAL_2024, "SDP")]).toEqual([]);
  });
});

describe("절 추가", () => {
  it("있는 장 아래의 절(어느 깊이든)과 새 부록만 추가하고, 상위 절은 장절번호로 정한다", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDD");
    const base = `/projects/${project.id}/documents/${doc.id}/sections`;
    const detail = await getDocumentDetail(api, project.id, doc.id);
    const ch2 = detail.sections.find((s) => s.chapterNo === "2")!;

    const own = (await api.post(base, { chapterNo: "2.11", title: "추가 절" }).expect(201)).body;
    expect(own.parentSectionId).toBe(ch2.id);
    const deeper = (await api.post(base, { chapterNo: "2.11.1", title: "더 아래" }).expect(201)).body;
    expect(deeper.parentSectionId).toBe(own.id);
    const appendix = (await api.post(base, { chapterNo: "부록D", title: "추가 부록" }).expect(201)).body;
    expect(appendix.parentSectionId).toBeNull();
    await api.post(base, { chapterNo: "부록D.1", title: "부록 아래" }).expect(201);

    expect((await api.post(base, { chapterNo: "9", title: "새 장" }).expect(422)).body.detail).toMatch(/새 장은 만들 수 없습니다/);
    expect((await api.post(base, { chapterNo: "9.1", title: "없는 장 아래" }).expect(422)).body.detail).toMatch(/상위 절 9/);
    // 상위 절을 따로 넘기면 장절번호와 맞아야 한다
    await api.post(base, { chapterNo: "2.12", title: "x", parentSectionId: own.id }).expect(422);
    // 제목은 300자까지(목차·머리말에 들어간다)
    await api.post(base, { chapterNo: "2.13", title: "가".repeat(301) }).expect(422);
    await api.patch(`${base}/${own.id}`, { title: "가".repeat(301) }).expect(422);
  });

  it("직접 추가한 절의 번호를 바꿀 때도 같은 규칙을 지키고 상위 절이 함께 바뀐다", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDD");
    const base = `/projects/${project.id}/documents/${doc.id}/sections`;
    const ch3 = (await getDocumentDetail(api, project.id, doc.id)).sections.find((s) => s.chapterNo === "3")!;
    const own = (await api.post(base, { chapterNo: "2.11", title: "추가 절" }).expect(201)).body;
    for (const no of ["9", "9.1", "3.2.9", "4.1.9", "2.11.1"]) await api.patch(`${base}/${own.id}`, { chapterNo: no }).expect(422);
    expect((await api.patch(`${base}/${own.id}`, { chapterNo: "3.9" }).expect(200)).body).toMatchObject({ chapterNo: "3.9", parentSectionId: ch3.id });
    // 화면은 번호와 제목을 함께 보낸다: 번호가 그대로면 제목만 바뀐다
    await api.post(base, { chapterNo: "3.9.1", title: "하위" }).expect(201);
    expect((await api.patch(`${base}/${own.id}`, { chapterNo: "3.9", title: "새 제목" }).expect(200)).body.title).toBe("새 제목");
    await api.patch(`${base}/${own.id}`, { chapterNo: "3.10" }).expect(409); // 하위 절의 번호가 어긋난다
    // 다른 문서의 절은 404
    const other = await createProjectWithDoc(api, "SDD");
    await api.patch(`/projects/${other.project.id}/documents/${other.doc.id}/sections/${own.id}`, { title: "x" }).expect(404);
  });

  it("자료에서 만드는 절의 자리(SDD 3.2·4.1, SRS 2.2, STD 7) 아래에는 추가할 수 없다", async () => {
    const sdd = await createProjectWithDoc(api, "SDD");
    const sddBase = `/projects/${sdd.project.id}/documents/${sdd.doc.id}/sections`;
    for (const no of ["3.2.9", "4.1.9"]) {
      expect((await api.post(sddBase, { chapterNo: no, title: "x" }).expect(422)).body.detail).toMatch(/자동으로 만들어져/);
    }
    await api.post(sddBase, { chapterNo: "3.2.2.9", title: "x" }).expect(422); // 3.2.2는 CSC를 등록해야 생긴다
    await api.post(sddBase, { chapterNo: "3.9", title: "3장의 다른 절" }).expect(201);

    const srs = await createProjectWithDoc(api, "SRS");
    await api.post(`/projects/${srs.project.id}/documents/${srs.doc.id}/sections`, { chapterNo: "2.2.9", title: "x" }).expect(422);
    const std = await createProjectWithDoc(api, "STD");
    await api.post(`/projects/${std.project.id}/documents/${std.doc.id}/sections`, { chapterNo: "7.9", title: "x" }).expect(422);
  });
});

describe("서식의 제목이 자리표시자인 절", () => {
  it("SCOM 5.3.1(ooo 운용절차)은 제목만 고칠 수 있고, 되돌리기에서도 남는다", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SCOM");
    const base = `/projects/${project.id}/documents/${doc.id}/sections`;
    const find = async (no: string) => (await getDocumentDetail(api, project.id, doc.id)).sections.find((s) => s.chapterNo === no)! as unknown as { id: string; title: string; titleEditable: boolean };
    const s = await find("5.3.1");
    expect(s).toMatchObject({ title: "ooo 운용절차", titleEditable: true });
    expect((await find("5.3")).titleEditable).toBe(false);
    await api.patch(`${base}/${s.id}`, { chapterNo: "5.3.9", title: "x" }).expect(409); // 번호는 고정
    await api.patch(`${base}/${s.id}`, { chapterNo: "5.3.1", title: "백업 운용절차" }).expect(200);
    await restoreStandardSections(pool, project.id);
    expect((await find("5.3.1")).title).toBe("백업 운용절차");
  });
});

describe("표준 목차를 서식대로 되돌리기(npm run seed·가져오기)", () => {
  const rowOf = async (id: string) =>
    (await pool.query(`SELECT chapter_no AS "chapterNo", title_override AS "override" FROM document_sections WHERE id = $1`, [id])).rows[0] as { chapterNo: string; override: string | null };

  it("바꾼 번호·제목을 되돌리고(맞바꾼 번호 포함), 서식 번호를 다른 절이 쓰는 절은 둔다", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDD");
    const sections = (await getDocumentDetail(api, project.id, doc.id)).sections;
    const by = (no: string) => sections.find((s) => s.chapterNo === no)!;
    const [s21, s22, s23, s24] = ["2.1", "2.2", "2.3", "2.4"].map(by);

    // 규칙이 생기기 전에 사람이 바꿔 둔 상태를 DB로 만든다.
    await pool.query(`UPDATE document_sections SET title_override = $1 WHERE id = $2`, ["바꾼 제목", s21.id]);
    await pool.query(`UPDATE document_sections SET chapter_no = $1 WHERE id = $2`, ["~a", s22.id]);
    await pool.query(`UPDATE document_sections SET chapter_no = $1 WHERE id = $2`, ["2.2", s23.id]);
    await pool.query(`UPDATE document_sections SET chapter_no = $1 WHERE id = $2`, ["2.3", s22.id]); // 2.2 ↔ 2.3 맞바꿈
    await pool.query(`UPDATE document_sections SET chapter_no = $1 WHERE id = $2`, ["2.40", s24.id]);
    await api.post(`/projects/${project.id}/documents/${doc.id}/sections`, { chapterNo: "2.4", title: "그 번호를 쓰는 직접 추가한 절" }).expect(201);

    const result = await restoreStandardSections(pool, project.id);
    expect(await rowOf(s21.id)).toEqual({ chapterNo: "2.1", override: null });
    expect((await rowOf(s22.id)).chapterNo).toBe("2.2");
    expect((await rowOf(s23.id)).chapterNo).toBe("2.3");
    expect((await rowOf(s24.id)).chapterNo).toBe("2.40"); // 2.4를 직접 추가한 절이 쓰고 있다
    expect(result.restored).toBe(3);
    expect(result.skipped).toEqual([expect.objectContaining({ chapterNo: "2.40", reason: expect.stringMatching(/2\.4를 다른 절이/) })]);

    // 다시 돌려도 바뀌는 것이 없다
    expect((await restoreStandardSections(pool, project.id)).restored).toBe(0);
  });

  it("확정 버전에 든 절은 기록이라 되돌리지 않는다", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDD");
    const s21 = (await getDocumentDetail(api, project.id, doc.id)).sections.find((s) => s.chapterNo === "2.1")!;
    await pool.query(`UPDATE document_sections SET title_override = $1 WHERE id = $2`, ["확정본의 제목", s21.id]);
    await api.post(`/documents/${doc.id}/versions`, { changeSummary: "확정" }).expect(201);
    const result = await restoreStandardSections(pool, project.id);
    expect((await rowOf(s21.id)).override).toBe("확정본의 제목");
    expect(result.skipped).toEqual([expect.objectContaining({ chapterNo: "2.1", reason: "확정 버전에 포함" })]);
  });
});
