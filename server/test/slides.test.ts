import JSZip from "jszip";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testServer } from "./server";
import { VersionData } from "../src/render/data";
import { CHROME_PATH } from "../src/services/chrome";
import { closeDiagramRenderer } from "../src/services/diagramRender";
import { markdownToBullets, MAX_BULLET_CHARS, MAX_BULLETS_PER_SLIDE, MAX_TABLE_ROWS_PER_SLIDE, planSlides } from "../src/services/slides";
import { addTextBlock, Api, createProjectWithDoc, getDocumentDetail, loginClient } from "./helpers";

afterAll(async () => {
  await closeDiagramRenderer();
});

describe("요점 추출 (순수 함수)", () => {
  it("목록 기호·굵게·링크·제목 표시를 벗기고 표·코드·예시([…])는 제외한다", () => {
    const md = ["# 제목줄", "○ 첫째 **중요**", "- 둘째 [링크](http://x)", "1. 셋째", "| a | b |", "```", "코드", "```", "[내용을 입력]", "CSC는 [CSC-01 명칭]으로 식별한다.", "참고문헌 [1] 참조.", "", "일반 문장."].join("\n");
    expect(markdownToBullets(md)).toEqual(["제목줄", "첫째 중요", "둘째 링크", "셋째", "참고문헌 [1] 참조.", "일반 문장."]);
  });

  it("긴 줄은 문장 단위로 나누고 한 요점이 길이 제한을 넘지 않는다", () => {
    const long = "첫 문장은 이렇게 끝난다. " + "가".repeat(200) + ". 마지막 문장이다.";
    const b = markdownToBullets(long);
    expect(b.length).toBe(3);
    expect(b.every((x) => x.length <= MAX_BULLET_CHARS)).toBe(true);
  });
});

const data = (snapshot: VersionData["snapshot"], extra: Partial<VersionData> = {}): VersionData => ({
  version: { id: "v", projectDocumentId: "d", versionNo: "1.0", changeSummary: null, revisionDate: "2026-03-05", relatedBasis: null, projectId: "p", documentTypeCode: "SDD", nameKr: "소프트웨어설계기술서", nameEn: "SDD", projectName: "샘플체계", modelNo: null, managingOrg: "기관", deviceName: null },
  history: [{ id: "h", versionNo: "1.0", revisionDate: "2026-03-05", changeSummary: "신규 제정", relatedBasis: null }],
  signers: [], conceptImageUrl: undefined, snapshot,
  sections: [{ chapterNo: "1", title: "개요" }, { chapterNo: "2", title: "설계" }],
  ...extra,
});
const row = (chapterNo: string, payload: Record<string, unknown>) => ({ chapterNo, sectionTitle: `절${chapterNo}`, payload });

describe("슬라이드 계획 (순수 함수)", () => {
  it("표지 → 개정이력 → 목차 → (장 구분 → 내용) → 끝 순서로 계획한다", () => {
    const kinds = planSlides(data([row("1.1", { markdown: "가\n나" }), row("2.1", { markdown: "다" })])).map((p) => p.kind);
    expect(kinds).toEqual(["title", "history", "agenda", "divider", "bullets", "divider", "bullets", "end"]);
  });

  it("요점이 많으면 슬라이드를 나누고 '계속' 표시를 한다", () => {
    const md = Array.from({ length: MAX_BULLETS_PER_SLIDE + 2 }, (_, i) => `- 항목${i}`).join("\n");
    const s = planSlides(data([row("1.1", { markdown: md })])).filter((p) => p.kind === "bullets");
    expect(s).toHaveLength(2);
    expect(s.map((p) => p.kind === "bullets" && p.cont)).toEqual([false, true]);
  });

  it("표: 빈 행·예시 행을 빼고 행 수 기준으로 나누며 머리글은 매 슬라이드에 유지한다", () => {
    const rows = [...Array.from({ length: MAX_TABLE_ROWS_PER_SLIDE + 3 }, (_, i) => [`id${i}`, "값"]), ["[예시]", "[예시]"], ["", ""]];
    const s = planSlides(data([row("1.1", { caption: "표", columns: ["식별자", "값"], rows })])).filter((p) => p.kind === "table");
    expect(s).toHaveLength(2);
    for (const p of s) if (p.kind === "table") expect(p.columns).toEqual(["식별자", "값"]);
    expect(s.reduce((n, p) => n + (p.kind === "table" ? p.rows.length : 0), 0)).toBe(MAX_TABLE_ROWS_PER_SLIDE + 3);
  });

  it("예시뿐인 텍스트·표는 슬라이드를 만들지 않고, 그림은 svg 또는 업로드 이미지로 만든다", () => {
    const plans = planSlides(data([
      row("1.1", { markdown: "[내용]" }),
      row("1.2", { columns: ["a"], rows: [["[예시]"]] }),
      row("1.3", { svg: "<svg/>", caption: "도식" }),
      row("1.4", { assetUrl: "/uploads/x.png" }),
    ]));
    expect(plans.map((p) => p.kind)).toEqual(["title", "history", "figure", "figure", "end"]);
  });

  it("장이 하나뿐이면 목차·구분 슬라이드를 만들지 않는다", () => {
    const kinds = planSlides(data([row("1.1", { markdown: "가" })])).map((p) => p.kind);
    expect(kinds).toEqual(["title", "history", "bullets", "end"]);
  });
});

describe.skipIf(!CHROME_PATH)("검토회의 발표자료 내려받기 (API)", () => {
  let api: Api;
  let versionId: string;
  let projectId = "";
  beforeAll(async () => {
    api = await loginClient();
    const { project, doc } = await createProjectWithDoc(api, "SDD", { name: "슬라이드체계" });
    projectId = project.id;
    const detail = await getDocumentDetail(api, project.id, doc.id);
    await addTextBlock(api, detail.sections.find((s) => s.chapterNo === "2.1")!.id, "○ 슬라이드에 들어갈 요점\n○ 두 번째 요점");
    const sec = detail.sections.find((s) => s.chapterNo === "3.2")!;
    const block = (await api.post(`/sections/${sec.id}/blocks`, { blockType: "DIAGRAM", scope: "LOCAL", orderIndex: 99 }).expect(201)).body;
    await api.post(`/blocks/${block.id}/revisions`, { payload: { diagramType: "flowchart", mermaidSource: 'flowchart LR\n  A["시작"] --> B["끝"]', caption: "흐름" } }).expect(201);
    versionId = (await api.post(`/documents/${doc.id}/versions`, { changeSummary: "신규 제정" }).expect(201)).body.id;
  });

  // 문서별 발표자료는 검토회의 발표자료로 옮겼다: SDD는 PDR·CDR의 검토 대상 문서다.
  const fetchSlides = (query = "") =>
    request(testServer).get(`/api/v1/projects/${projectId}/milestones/PDR/slides${query}`).set("Authorization", `Bearer ${api.token}`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => cb(null, Buffer.concat(chunks)));
    });
  const textOf = async (body: Buffer) => {
    const zip = await JSZip.loadAsync(body);
    const slides = Object.keys(zip.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f));
    return { zip, count: slides.length, all: (await Promise.all(slides.map((f) => zip.file(f)!.async("string")))).join("\n") };
  };

  it("검토회의 발표자료: 표지·검토 대상 산출물·준비도 점검·핵심 자료가 들어 있고, 문서 요약을 고르면 요점과 도식 그림이 붙는다", async () => {
    const res = await fetchSlides().expect(200);
    expect(res.headers["content-type"]).toContain("presentationml.presentation");
    expect(res.headers["content-disposition"]).toContain("attachment");
    const basic = await textOf(res.body as Buffer);
    expect(basic.count).toBe(Number(res.headers["x-slide-count"]));
    for (const part of ["PDR 기본설계검토회의", "슬라이드체계", "검토 대상 산출물", "준비도 점검", "CSC 구성", "설계 결정사항과 할당"]) expect(basic.all).toContain(part);
    expect(basic.all).not.toContain("슬라이드에 들어갈 요점"); // 문서 요약은 고를 때만

    const withDocs = await fetchSlides("?documents=true&theme=light").expect(200);
    const full = await textOf(withDocs.body as Buffer);
    expect(full.count).toBeGreaterThan(basic.count);
    expect(full.all).toContain("슬라이드에 들어갈 요점");
    expect(Object.keys(full.zip.files).some((f) => /^ppt\/media\/.*\.png$/.test(f))).toBe(true); // 도식이 PNG로 들어감
  }, 60_000);

  it("잘못된 테마·없는 회의·로그인 없음은 거절하고, 문서별 발표자료 경로는 없다", async () => {
    await fetchSlides("?theme=neon").expect(422);
    await request(testServer).get(`/api/v1/projects/${projectId}/milestones/XYZ/slides`).set("Authorization", `Bearer ${api.token}`).expect(404);
    await request(testServer).get(`/api/v1/projects/${projectId}/milestones/PDR/slides`).expect(401);
    // 지운 문서별 경로는 접근 규칙에도 없어 기본 거부(403)된다
    await request(testServer).get(`/api/v1/document-versions/${versionId}/slides`).set("Authorization", `Bearer ${api.token}`).expect(403);
  }, 60_000);
});
