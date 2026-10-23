import { DOMParser } from "@xmldom/xmldom";
import JSZip from "jszip";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testServer } from "./server";
import { CHROME_PATH } from "../src/services/chrome";
import { closeDiagramRenderer } from "../src/services/diagramRender";
import { buildHwpx } from "../src/services/docExport/hwpx";
import { extractHwpTables } from "../src/services/hwpImport/extract";
import { buildExportDoc, markdownBlocks } from "../src/services/docExport/model";
import { VersionData } from "../src/render/data";
import { addTextBlock, Api, createProjectWithDoc, getDocumentDetail, loginClient } from "./helpers";

afterAll(async () => {
  await closeDiagramRenderer();
});

describe("마크다운 → 문서 모델 (순수 함수)", () => {
  it("문단·목록·굵게·코드를 옮긴다", () => {
    const blocks = markdownBlocks(["일반 **굵게** 문장", "", "- 항목1", "- 항목2", "", "```", "코드줄", "```"].join("\n"));
    const paras = blocks.filter((b) => b.kind === "para") as Extract<(typeof blocks)[number], { kind: "para" }>[];
    expect(paras[0].runs.some((r) => r.bold && r.text === "굵게")).toBe(true);
    expect(paras.filter((p) => p.marker === "○").map((p) => p.runs[0].text)).toEqual(["항목1", "항목2"]);
    expect(paras.some((p) => p.runs[0].mono && p.runs[0].text === "코드줄")).toBe(true);
  });
});

describe.skipIf(!CHROME_PATH)("Word·한글 내려받기 (API)", () => {
  let api: Api;
  let versionId: string;
  beforeAll(async () => {
    api = await loginClient();
    const { project, doc } = await createProjectWithDoc(api, "SDD", { name: "한글내보내기체계" });
    const detail = await getDocumentDetail(api, project.id, doc.id);
    await addTextBlock(api, detail.sections.find((s) => s.chapterNo === "2.1")!.id, "○ 문서에 들어갈 문장 <&>\n○ 두 번째");
    const sec = detail.sections.find((s) => s.chapterNo === "3.2")!;
    const block = (await api.post(`/sections/${sec.id}/blocks`, { blockType: "DIAGRAM", scope: "LOCAL", orderIndex: 99 }).expect(201)).body;
    await api.post(`/blocks/${block.id}/revisions`, { payload: { diagramType: "flowchart", mermaidSource: 'flowchart LR\n  A["시작"] --> B["끝"]', caption: "흐름" } }).expect(201);
    versionId = (await api.post(`/documents/${doc.id}/versions`, { changeSummary: "신규 제정" }).expect(201)).body.id;
  });

  const fetchFile = (ext: string, token: string | null = api.token) => {
    const req = request(testServer).get(`/api/v1/document-versions/${versionId}/${ext}`);
    return (token ? req.set("Authorization", `Bearer ${token}`) : req).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => cb(null, Buffer.concat(chunks)));
    });
  };

  it("DOCX: 유효한 zip이고 본문·표지·그림이 들어 있다", async () => {
    const res = await fetchFile("docx").expect(200);
    expect(res.headers["content-type"]).toContain("wordprocessingml.document");
    expect(res.headers["content-disposition"]).toContain("attachment");
    const zip = await JSZip.loadAsync(res.body as Buffer);
    const xml = await zip.file("word/document.xml")!.async("string");
    expect(xml).toContain("문서에 들어갈 문장 &lt;&amp;&gt;");
    expect(xml).toContain("한글내보내기체계");
    expect(xml).toContain("제·개정 이력서");
    expect(Object.keys(zip.files).some((f) => /^word\/media\/.*\.png$/.test(f))).toBe(true);
  }, 60_000);

  it("HWPX: mimetype이 첫 항목(무압축)이고 XML이 올바르며 본문·그림이 들어 있다", async () => {
    const res = await fetchFile("hwpx").expect(200);
    const buf = res.body as Buffer;
    expect(buf.subarray(30, 30 + 8).toString()).toBe("mimetype"); // 첫 로컬 파일 헤더의 이름
    const zip = await JSZip.loadAsync(buf);
    expect(await zip.file("mimetype")!.async("string")).toBe("application/hwp+zip");
    const sectionNames = Object.keys(zip.files).filter((f) => /^Contents\/section\d+\.xml$/.test(f));
    expect(sectionNames.length).toBeGreaterThanOrEqual(2); // 앞부분(샘플 서식)과 본문
    for (const name of ["Contents/header.xml", "Contents/content.hpf", ...sectionNames]) {
      const xml = await zip.file(name)!.async("string");
      expect(xml.startsWith("<?xml"), name).toBe(true);
      const errors: string[] = [];
      new DOMParser({ onError: (level, msg) => errors.push(`${level}: ${msg}`) }).parseFromString(xml, "text/xml");
      expect(errors, name).toEqual([]); // 올바른 XML
    }
    const section = (await Promise.all(sectionNames.map((n) => zip.file(n)!.async("string")))).join("\n");
    expect(section).toContain("문서에 들어갈 문장 &lt;&amp;&gt;");
    expect(section).toContain("hp:pic");
    expect(section).toContain("경   고");
    expect(section).toContain("hp:header"); // 머리말
    expect(section).toContain("hp:footer");
    expect(section).toContain("<hp:caption side=\"BOTTOM\""); // 그림 캡션은 개체에 붙는다
    expect(section).toMatch(/<hp:autoNum num="1" numType="PICTURE">/); // 번호는 한글 자동 번호
    // 제목 차례와 그림 차례는 한글이 열 때 다시 만드는 차례 필드다.
    const fields = [...section.matchAll(/<hp:fieldBegin [^>]*type="TABLEOFCONTENTS"[^>]*dirty="1"[\s\S]*?<hp:stringParam name="Command"[^>]*>([^<]*)</g)].map((m) => m[1]);
    expect(fields.length).toBe(3); // 제목·표·그림
    expect(fields[0]).toContain("ContentsStyles:wstring:11:02_본문_항목제목;");
    expect(fields[1]).toContain("ContentsMake:uint:2 ");
    expect(fields[2]).toContain("ContentsMake:uint:4 ");
    for (const f of fields) {
      const n = Number(/^TableOfContents:set:(\d+):/.exec(f)![1]);
      expect(f.slice(f.indexOf(":", 21) + 1).trimEnd().length + 1).toBe(n); // 길이 표기가 내용과 맞다
    }
    expect((section.match(/<hp:fieldEnd /g) ?? []).length).toBe(3);
    expect(section).toContain("표  목  차");
    expect(section).toContain("그 림 목 차");
    const head = await zip.file("Contents/header.xml")!.async("string");
    expect(head).toContain('<hh:heading type="OUTLINE"'); // 장절 제목은 개요 수준 문단
    expect(section).toMatch(/outlineShapeIDRef="\d+"/);
    expect(Object.keys(zip.files).some((f) => /^BinData\/adgimg\d+\.png$/.test(f))).toBe(true);
    expect(Object.keys(zip.files).some((f) => f.endsWith("/"))).toBe(false); // 폴더 항목 없음
  }, 60_000);

  it("HWPX: 다른 한글 구현(rhwp)으로 다시 열어도 쪽·본문·표가 그대로 읽힌다", async () => {
    const res = await fetchFile("hwpx").expect(200);
    const doc = await extractHwpTables(res.body as Buffer, { text: true });
    expect(doc.format).toBe("HWPX");
    expect(doc.pageCount).toBeGreaterThan(3); // 표지·경고·이력·차례·본문
    expect(doc.text).toContain("문서에 들어갈 문장 <&>");
    expect(doc.text).toContain("한글내보내기체계");
    expect(doc.tables.some((t) => t.rows[0]?.join("|").replace(/\s/g, "") === "제·개정일자|버전번호|개정내용|관련근거")).toBe(true);
    // 줄 배치 정보(lineseg)를 쓰지 않는 것 말고는 구조 경고가 없어야 한다(한글이 열 때 줄 배치를 다시 계산한다).
    expect(Object.keys(doc.warnings).filter((k) => !/lineseg/.test(k))).toEqual([]);
  }, 60_000);

  it("로그인 없이는 401, 없는 버전은 404", async () => {
    await fetchFile("docx", null).expect(401);
    await fetchFile("hwpx", null).expect(401);
    await request(testServer).get(`/api/v1/document-versions/00000000-0000-0000-0000-000000000000/hwpx`).set("Authorization", `Bearer ${api.token}`).expect(404);
  });
});

describe("한글 서식(샘플 기반) — 문서 11종", () => {
  const CODES = ["SDP", "SRS", "SDD", "IDD", "DBDD", "STD", "SIP", "SIG", "SVD", "SPS", "SCS"];
  const sample = (code: string): VersionData => ({
    version: { id: "v1", projectDocumentId: "d", versionNo: "Ver 1.2", changeSummary: "개정", revisionDate: "2026-03-05", relatedBasis: null, projectId: "p", documentTypeCode: code, nameKr: "시험문서", nameEn: "Test Document", projectName: "시험체계", modelNo: "TS-1", managingOrg: "시험기관", deviceName: null },
    history: [
      { id: "v0", versionNo: "Ver 1.0", revisionDate: "2026-01-02", changeSummary: "신규 제정", relatedBasis: null },
      { id: "v1", versionNo: "Ver 1.2", revisionDate: "2026-03-05", changeSummary: "개정", relatedBasis: "ROC" },
    ],
    signers: [
      { role: "AUTHOR", org: "기관", dept: null, title: "연구원", name: "김작성", signedDate: "2026-03-01" },
      { role: "REVIEWER", org: "기관", dept: null, title: "연구원", name: "이검토", signedDate: "2026-03-02" },
      { role: "APPROVER", org: "기관", dept: null, title: "팀장", name: "박승인", signedDate: "2026-03-04" },
    ],
    conceptImageUrl: undefined,
    snapshot: [{ chapterNo: "1.1", sectionTitle: "적용범위", payload: { markdown: "본문 문장입니다." } }],
    sections: [{ chapterNo: "1", title: "개요" }, { chapterNo: "1.1", title: "적용범위" }],
  });

  it.each(CODES)("%s: 표지·경고·이력서·목차를 샘플 서식으로 채우고 자리표시자를 남기지 않는다", async (code) => {
    const buf = await buildHwpx(await buildExportDoc(sample(code), [code]));
    const zip = await JSZip.loadAsync(buf);
    const names = Object.keys(zip.files).filter((f) => /^Contents\/section\d+\.xml$/.test(f)).sort();
    const xml = (await Promise.all(names.map((n) => zip.file(n)!.async("string")))).join("\n");
    const text = xml.replace(/<hp:linesegarray>[\s\S]*?<\/hp:linesegarray>/g, "").replace(/<[^>]+>/g, "");
    for (const left of ["AAA", "YYYY.MM.DD", "yyyy.mm.dd", "기관명", "000팀", "DID"]) expect(text).not.toContain(left);
    expect(text).toContain("시험체계 TS-1");
    expect(text).toContain(`문서번호 : ${code}`);
    expect(text).toContain("(Ver 1.2)");
    expect(text).toContain("김작성");
    expect(text).toContain("신규 제정");
    expect(text).toContain("1.1 적용범위");
    expect(text).toContain("본문 문장입니다.");
    expect(text).not.toContain("작성방법"); // 샘플의 "작성방법" 안내 쪽은 들어오지 않는다
    const head = await zip.file("Contents/header.xml")!.async("string");
    const outline = /outlineShapeIDRef="(\d+)"/.exec(xml.slice(xml.lastIndexOf("outlineShapeIDRef") - 5))![1];
    expect(head).toContain(`<hh:numbering id="${outline}"`); // 본문이 쓰는 개요 번호 모양이 서식에 있다
  });
});
