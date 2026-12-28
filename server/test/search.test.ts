import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { testServer } from "./server";
import { addTextBlock, Api, createProjectWithDoc, getDocumentDetail, loginClient, uniq } from "./helpers";
import { matchIn } from "../src/services/search";

// 프로젝트 찾기(services/search.ts, GET /projects/:id/search)
let api: Api;
beforeAll(async () => {
  api = await loginClient();
});

type Hit = { kind: string; documentId?: string; sectionId?: string; chapterNo?: string; field: string; snippet: string; count: number; id?: string; tab?: string };
const search = async (projectId: string, q: string, documentId?: string) =>
  (await api.get(`/projects/${projectId}/search?q=${encodeURIComponent(q)}${documentId ? `&documentId=${documentId}` : ""}`).expect(200)).body as { hits: Hit[]; truncated: boolean };

describe("찾기 규칙", () => {
  it("대소문자를 무시하고 일치 수와 앞뒤 글자를 돌려준다", () => {
    expect(matchIn("Alpha beta ALPHA", "alpha")).toEqual({ snippet: "Alpha beta ALPHA", count: 2 });
    expect(matchIn("없음", "alpha")).toBeNull();
    const long = `${"가".repeat(50)}목표${"나".repeat(50)}`;
    expect(matchIn(long, "목표")!.snippet).toMatch(/^…가+목표나+…$/);
  });
});

describe("프로젝트 찾기", () => {
  it("블록 본문·표·절 제목·요구사항에서 찾고, 문서로 좁히면 그 문서만, 다른 프로젝트 것은 나오지 않는다", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDD");
    const detail = await getDocumentDetail(api, project.id, doc.id);
    const s21 = detail.sections.find((s) => s.chapterNo === "2.1")!;
    await addTextBlock(api, s21.id, "레이더 추적 필터는 칼만필터를 쓴다. 칼만필터 주기는 1초.");
    await api.post(`/projects/${project.id}/requirements`, { id: undefined, category: "SFR", title: "칼만필터로 표적을 추적한다", deviceId: undefined }).expect(201);

    const all = await search(project.id, "칼만필터");
    const body = all.hits.find((h) => h.kind === "document" && h.sectionId === s21.id && h.field === "본문")!;
    expect(body).toMatchObject({ documentId: doc.id, chapterNo: "2.1", count: 2 });
    expect(body.snippet).toContain("칼만필터");
    expect(all.hits.some((h) => h.kind === "requirement" && h.tab === "system" && h.field === "제목")).toBe(true);

    // 절 제목도 찾는다(장절 번호 포함)
    expect((await search(project.id, s21.title)).hits.some((h) => h.field === "절 제목" && h.sectionId === s21.id)).toBe(true);

    // 문서로 좁히면 자료(요구사항)는 빠진다
    const inDoc = await search(project.id, "칼만필터", doc.id);
    expect(inDoc.hits.every((h) => h.kind === "document" && h.documentId === doc.id)).toBe(true);

    // LIKE 특수 문자는 글자 그대로 찾는다
    expect((await search(project.id, "%%")).hits).toEqual([]);

    // 다른 프로젝트: 그 내용은 나오지 않고, 그 문서로 좁히면 404
    const other = await createProjectWithDoc(api, "SDD", { name: "찾기다른체계" });
    expect((await search(other.project.id, "칼만필터")).hits).toEqual([]);
    await api.get(`/projects/${project.id}/search?q=${encodeURIComponent("칼만필터")}&documentId=${other.doc.id}`).expect(404);
  });

  it("표의 숫자 칸과 따옴표·표 칸 경계가 든 글자도 찾는다", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDD");
    const s21 = (await getDocumentDetail(api, project.id, doc.id)).sections.find((x) => x.chapterNo === "2.1")!;
    const table = (await api.post(`/sections/${s21.id}/blocks`, { blockType: "TABLE", scope: "LOCAL", orderIndex: 99 }).expect(201)).body as { id: string };
    await api.post(`/blocks/${table.id}/revisions`, { payload: { columns: ["항목", "크기"], rows: [["버퍼", 40961]] } }).expect(201);
    await addTextBlock(api, s21.id, '전원 상태는 "정상전원" 으로 표시한다.');
    expect((await search(project.id, "40961")).hits).toEqual([expect.objectContaining({ field: "표", blockId: table.id })]);
    expect((await search(project.id, "버퍼 | 40961")).hits.map((h) => h.field)).toEqual(["표"]);
    expect((await search(project.id, '"정상전원"')).hits.map((h) => h.field)).toEqual(["본문"]);
  });

  it("검색어는 두 글자 이상", async () => {
    const { project } = await createProjectWithDoc(api, "SDD");
    await api.get(`/projects/${project.id}/search?q=a`).expect(422);
  });

  it("이름을 바꾼 절은 바뀐 제목으로 찾고, 보기 역할 참여자는 찾을 수 있으며, 참여자가 아니면 404", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDD");
    // 표준 목차의 제목은 고정이라 직접 추가한 절의 이름을 바꾼다.
    const s21 = (await api.post(`/projects/${project.id}/documents/${doc.id}/sections`, { chapterNo: "2.11", title: "처음 제목" }).expect(201)).body as { id: string };
    await api.patch(`/projects/${project.id}/documents/${doc.id}/sections/${s21.id}`, { title: "바꾼제목설계정책" }).expect(200);
    expect((await search(project.id, "바꾼제목")).hits).toEqual([expect.objectContaining({ field: "절 제목", sectionId: s21.id, sectionTitle: "바꾼제목설계정책" })]);

    const email = `${uniq("viewer")}@example.com`;
    const user = (await api.post("/users", { name: "보기", email, role: "REVIEWER", password: "pw12345678" }).expect(201)).body as { id: string };
    const token = (await request(testServer).post("/api/v1/auth/login").send({ email, password: "pw12345678" }).expect(200)).body.accessToken as string;
    const asViewer = () => request(testServer).get(`/api/v1/projects/${project.id}/search?q=${encodeURIComponent("바꾼제목")}`).set("Authorization", `Bearer ${token}`);
    await asViewer().expect(404); // 참여자가 아니면 존재도 알리지 않는다
    await api.post(`/projects/${project.id}/members`, { userId: user.id }).expect(201);
    expect((await asViewer().expect(200)).body.hits.length).toBe(1);
  });
});
