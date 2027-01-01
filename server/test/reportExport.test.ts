import { DOMParser } from "@xmldom/xmldom";
import fs from "fs";
import JSZip from "jszip";
import os from "os";
import path from "path";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDiagramRenderer } from "../src/services/diagramRender";
import type { DocBlock, ExportDoc } from "../src/services/docExport/model";
import { loadReportForm } from "../src/services/docExport/reportForm";
import { buildReportHwpx, fitColumns, tocLevel } from "../src/services/docExport/reportHwpx";
import { checkReport, convertRefs, MAX_REVIEW, reportHeadings, roman, syllable } from "../src/services/docExport/reportNumbers";
import { addTextBlock, Api, createProjectWithDoc, getDocumentDetail, loginClient } from "./helpers";
import { makeReportForm } from "./reportForm";
import { testServer } from "./server";

const REAL_FORM = path.resolve(__dirname, "../report-form");
const formDir = makeReportForm();
const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), "report-none-"));
const before = process.env.REPORT_FORM_DIR;
const useForm = (dir: string) => (process.env.REPORT_FORM_DIR = dir);

afterAll(async () => {
  if (before === undefined) delete process.env.REPORT_FORM_DIR;
  else process.env.REPORT_FORM_DIR = before;
  fs.rmSync(formDir, { recursive: true });
  fs.rmSync(emptyDir, { recursive: true });
  await closeDiagramRenderer();
});

const para = (text: string): DocBlock => ({ kind: "para", runs: [{ text }], depth: 0 });
function docOf(sections: [no: string, title: string, blocks?: DocBlock[]][]): ExportDoc {
  return {
    meta: { code: "SDD", manualVersion: "2024-12-26", nameKr: "소프트웨어설계기술서", nameEn: "SDD", versionNo: "Ver 1.0", vShort: "v1.0", firstDate: "-", revisionDate: "-", publishDate: "2027. 1. 2.", enabledCodes: [] },
    filenameBase: "x", title: "체계 <A&B> 소프트웨어설계기술서", headerTitle: "", footerText: "",
    cover: { lines: [], system: "체계 <A&B>", device: "", title: "", titleEn: "", version: "(Ver 1.0)", date: "", org: "", image: null },
    signerLines: [], history: [], toc: [], tables: [], figures: [],
    chapters: [{ no: "1", title: "", sections: sections.map(([no, title, blocks = []]) => ({ no, title, level: no.split(".").length, blocks })) }],
  };
}
const OUTLINE: Parameters<typeof docOf>[0] = [["1", "개요"], ["1.1", "적용범위"], ["3", "설계"], ["3.2", "구조"], ["3.2.1", "가나"], ["3.2.2", "다라"], ["3.3", "자료"], ["부록A", "용어"]];

describe("일반보고서 번호", () => {
  it("로마 숫자와 가나다(하 다음은 거)를 만든다", () => {
    expect([1, 4, 9, 14, 40 - 1].map(roman)).toEqual(["I", "IV", "IX", "XIV", "XXXIX"]);
    expect([1, 2, 14, 15, 16, 28, 29].map(syllable)).toEqual(["가", "나", "하", "거", "너", "허", "고"]);
  });

  it("문서의 차례대로 센다(빠진 번호는 건너뛰지 않고, 부록은 번호를 붙이지 않는다)", () => {
    const h = reportHeadings(docOf(OUTLINE));
    expect(h.get("3")).toMatchObject({ level: 1, shown: "II.", ref: "II" });
    expect(h.get("3.2")).toMatchObject({ level: 2, shown: "1.", ref: "II.1" });
    expect(h.get("3.2.2")).toMatchObject({ level: 3, shown: "나.", ref: "II.1.나", title: "다라" });
    expect(h.get("부록A")).toMatchObject({ level: 0, title: "부록A. 용어" });
    // 중간 단계가 없는 절은 한 단계만 내린다
    expect(reportHeadings(docOf([["1", "a"], ["1.1.1", "b"], ["1.1.1.1", "c"]])).get("1.1.1.1")).toMatchObject({ level: 3, ref: "I.1.가" });
  });

  it("이 문서를 가리키는 것이 분명한 번호만 바꾼다", () => {
    const h = reportHeadings(docOf(OUTLINE));
    expect(convertRefs("본 문서의 3.2.2, 3.3과 이 문서 3.2절을 본다.", h)).toBe("본 문서의 II.1.나, II.2과 이 문서 II.1절을 본다.");
    for (const same of ["본 문서의 9.9를 본다", "본 문서의 3.2, 9.9", "3.2.2를 본다", "SRS 3.2", "본 문서의 3.2.2.5", "본 문서의 1종", "이 문서의 3가지 목적", "본 문서 1부", "원본 문서의 3.2절", "기본 문서 3.2", "본 문서의 3절차", "본 문서의 3.2%", "본 문서의 3과 1"]) expect(convertRefs(same, h)).toBe(same);
    expect(convertRefs("본 문서의 3, 1장과 본 문서의 3.2 및 2개 표, 본 문서 제3장, 이 문서의 3.2부터", h)).toBe("본 문서의 II, I장과 본 문서의 II.1 및 2개 표, 본 문서 제II장, 이 문서의 II.1부터");
  });

  it("상위 절이 빠진 형제 절은 같은 단계로 두고, 번호로 시작하는 제목은 지킨다", () => {
    const h = reportHeadings(docOf([["3", "a"], ["3.1.1", "b"], ["3.1.2", "c"], ["3.1.2.1", "d"], ["3.2", "3.2GHz 대역"], ["4", "4. 제목"]]));
    expect([...h.values()].map((x) => x.ref)).toEqual(["I", "I.1", "I.2", "I.2.가", "I.3", "II"]);
    expect([h.get("3.2")!.title, h.get("4")!.title]).toEqual(["3.2GHz 대역", "제목"]);
  });

  it("확인할 번호를 알리고 버전·날짜·식별자·주소는 알리지 않는다", () => {
    const text = "3.2.2를 본다. SDP 6장. 7장 참고. WCAG 2.1, Node 3.3, v3.2, R-SRV-SFR-001, 127.0.0.1, 2026.1.1, 2024 절, 3.2.2.9, 크기 3.5배, 1.2 항목";
    const c = checkReport(docOf([...OUTLINE.slice(0, 3), ["3.2", "구조", [para(text), para("본 문서의 3.3")]], ...OUTLINE.slice(4)]));
    expect(c.review.map((r) => r.found)).toEqual(["3.2.2", "SDP 6장", "7장"]);
    expect(c.review[0]).toMatchObject({ section: "II.1 구조" });
    expect(c.changed).toEqual([{ section: "II.1 구조", from: "본 문서의 3.3", to: "본 문서의 II.2" }]);
    const many = checkReport(docOf([["1", "개요", Array.from({ length: MAX_REVIEW + 5 }, () => para("7장"))]]));
    expect([many.review.length, many.reviewTotal]).toEqual([MAX_REVIEW, MAX_REVIEW + 5]);
  });

  it("표의 전체 폭을 지키며 짧은 낱말이 들어갈 폭을 준다, 차례가 길면 단계를 줄인다", () => {
    const w = fitColumns([2000, 30000], [["2026-01-01", "긴 설명"]], 1000);
    expect(w[0]).toBeGreaterThan(6000);
    expect(w[0] + w[1]).toBeLessThanOrEqual(32000);
    expect(tocLevel([1, 2, 3])).toBe(3);
    expect(tocLevel([1, ...Array<number>(150).fill(2), ...Array<number>(150).fill(3)])).toBe(2);
  });
});

/** XML로 읽히는지와, 본문이 가리키는 모양 번호가 모두 머리 파일에 있는지 본다 */
async function inspect(file: Buffer) {
  const zip = await JSZip.loadAsync(file);
  const names = Object.keys(zip.files).filter((n) => /^Contents\/section\d+\.xml$/.test(n));
  const header = await zip.file("Contents/header.xml")!.async("string");
  const sections = await Promise.all(names.map((n) => zip.file(n)!.async("string")));
  const errors: string[] = [];
  for (const xml of [header, ...sections]) new DOMParser({ onError: (_l: string, m: string) => errors.push(m) }).parseFromString(xml, "text/xml");
  const all = sections.join("");
  for (const [attr, tag] of [["paraPrIDRef", "paraPr"], ["charPrIDRef", "charPr"], ["borderFillIDRef", "borderFill"], ["styleIDRef", "style"]]) {
    const ids = new Set([...header.matchAll(new RegExp(`<hh:${tag} id="(\\d+)"`, "g"))].map((m) => m[1]));
    for (const m of all.matchAll(new RegExp(`${attr}="(\\d+)"`, "g"))) if (!ids.has(m[1])) errors.push(`${attr} ${m[1]}`);
  }
  expect(errors).toEqual([]);
  expect(header).toContain(`secCnt="${names.length}"`);
  return { zip, sections, all };
}

describe("일반보고서 한글 파일", () => {
  const blocks: DocBlock[] = [
    para("본 문서의 3.3 <&>"),
    { kind: "table", caption: "", capNo: 1, capTitle: "목록 <1>", columns: ["이름", "값"], rows: [["a\nb", "3.2.2"], ["c"]] },
    { kind: "image", caption: "", capNo: 1, capTitle: "그림", image: { ext: "png", png: Buffer.from("x"), width: 4000, height: 100 } },
    { kind: "table", caption: "", capNo: 2, capTitle: "", columns: [], rows: [] },
  ];
  const doc = () => ({ ...docOf([...OUTLINE.slice(0, 7), ["부록A", "용어", [para("부록 글")]]]), tables: [{ no: 1, title: "목록 <1>" }], figures: [{ no: 1, title: "그림" }] });
  const withBlocks = () => {
    const d = doc();
    d.chapters[0].sections[3].blocks = blocks;
    return d;
  };

  it("제목·차례·표·그림·부록을 옮기고 값이 없는 자리는 비운다", async () => {
    useForm(formDir);
    const { sections, all, zip } = await inspect(await buildReportHwpx(withBlocks(), loadReportForm()!));
    expect(sections).toHaveLength(4); // 표지, 차례, 본문, 부록+서지사항
    expect(all).not.toMatch(/\{\{/);
    expect(sections[0]).toContain("2027. 1. 2.");
    expect(sections[1]).toMatch(/나\. 다라[\s\S]*참고문헌[\s\S]*부록A\. 용어[\s\S]*표 1\. 목록 &lt;1&gt;/);
    expect(sections[1].match(/type="TABLEOFCONTENTS"/g)).toHaveLength(3);
    expect(sections[1].match(/<hp:fieldEnd /g)).toHaveLength(3);
    expect(sections[2]).toContain("본 문서의 II.2 &lt;&amp;&gt;");
    expect(sections[2]).toContain("<hp:t>3.2.2</hp:t>"); // 분명하지 않은 번호는 그대로
    expect(sections[3]).toMatch(/부록 표지[\s\S]*부록 글[\s\S]*서지사항/);
    expect(sections[2].match(/<hp:tbl /g)).toHaveLength(2); // 빈 표도 번호를 지킨다
    expect(zip.file("BinData/reportimg1.png")).not.toBeNull();
    expect(zip.file("BinData/reportlogo.png")).not.toBeNull();
  });

  it("부록이 없으면 부록 표지를 넣지 않는다", async () => {
    useForm(formDir);
    const { sections } = await inspect(await buildReportHwpx(docOf([["1", "개요"]]), loadReportForm()!));
    expect(sections).toHaveLength(3);
    expect(sections[2]).toMatch(/참 고 문 헌[\s\S]*서지사항/);
  });

  it.skipIf(!fs.existsSync(path.join(REAL_FORM, "form.json")))("실제 서식으로도 모양 번호가 모두 맞고 견본 글이 남지 않는다", async () => {
    useForm(REAL_FORM);
    const { all } = await inspect(await buildReportHwpx(withBlocks(), loadReportForm()!));
    expect(all).not.toMatch(/\{\{|○○○|홍\s?길\s?동|비밀보고서|승급/);
  });
});

describe("일반보고서 내려받기 (API)", () => {
  let api: Api;
  let projectId: string;
  let docId: string;
  beforeAll(async () => {
    api = await loginClient();
    const made = await createProjectWithDoc(api, "SDD", { name: "일반보고서체계" });
    [projectId, docId] = [made.project.id, made.doc.id];
    const detail = await getDocumentDetail(api, projectId, docId);
    await addTextBlock(api, detail.sections.find((s) => s.chapterNo === "2.1")!.id, "본 문서의 2.1과 SDP 6장을 본다.");
  });
  const file = (url: string) =>
    request(testServer).get(`/api/v1${url}`).set("Authorization", `Bearer ${api.token}`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => cb(null, Buffer.concat(chunks)));
    });

  it("서식이 없으면 기능이 없다고 알리고 내려받기는 404다", async () => {
    useForm(emptyDir);
    expect((await api.get("/report-form").expect(200)).body.available).toBe(false);
    for (const url of [`/documents/${docId}/report-hwpx`, `/documents/${docId}/report-check`, `/projects/${projectId}/documents-export?format=report`]) {
      expect((await api.get(url).expect(404)).body.detail).toMatch(/서식이 없습니다/);
    }
  });

  it("작성 중·확정 버전을 내려받고, 번호를 확인할 곳을 알린다", async () => {
    useForm(formDir);
    const status = (await api.get("/report-form").expect(200)).body;
    expect(status.available).toBe(true);
    expect(status.blanks.length).toBeGreaterThan(3);
    const version = (await api.post(`/documents/${docId}/versions`, { changeSummary: "신규 제정" }).expect(201)).body.id;
    for (const base of [`/documents/${docId}`, `/document-versions/${version}`]) {
      const check = (await api.get(`${base}/report-check`).expect(200)).body;
      expect(check.changed).toContainEqual({ section: expect.stringMatching(/^II\.1 /), from: "본 문서의 2.1", to: "본 문서의 II.1" });
      expect(check.review.map((r: { found: string }) => r.found)).toContain("SDP 6장");
      const res = await file(`${base}/report-hwpx`).expect(200);
      expect(decodeURIComponent(res.headers["content-disposition"])).toContain("_일반보고서.hwpx");
      expect((await inspect(res.body as Buffer)).all).toContain("본 문서의 II.1과 SDP 6장을 본다.");
    }
    await api.get(`/documents/00000000-0000-0000-0000-000000000000/report-hwpx`).expect(404);
  });

  it("모두 내려받기 zip에 보고서와 확인할 곳 안내가 들어 있다", async () => {
    useForm(formDir);
    const zip = await JSZip.loadAsync((await file(`/projects/${projectId}/documents-export?format=report`).expect(200)).body as Buffer);
    expect(Object.keys(zip.files).filter((n) => n.endsWith("_일반보고서.hwpx"))).toHaveLength(1);
    const note = await zip.file("확인할_곳.txt")!.async("string");
    expect(note).toContain("보고서 번호");
    expect(note).toContain('"SDP 6장"');
  });
});

describe("조작한 긴 입력", () => {
  it("숫자·공백이 길게 이어져도 번호 찾기가 오래 걸리지 않는다", () => {
    const bad = ["1.".repeat(100_000) + "1", "9".repeat(200_000), `본 문서의 1${" ".repeat(50_000)}x`, "본 문서의 1, ".repeat(20_000), "1장 ".repeat(50_000)];
    const start = Date.now();
    for (const text of bad) checkReport(docOf([["1", "개요", [para(text)]]]));
    expect(Date.now() - start).toBeLessThan(5_000);
  });
});
