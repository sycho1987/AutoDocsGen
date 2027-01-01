import { beforeAll, describe, expect, it } from "vitest";
import { CHROME_PATH } from "../src/services/chrome";
import { renderVersionPdf } from "../src/services/pdfExport";
import { addTextBlock, Api, createProjectWithDoc, getDocumentDetail, loginClient, pdfStr } from "./helpers";

// 서식 회귀를 잡기 위한 테스트: 픽셀이 아니라 텍스트·구조(쪽수, 쪽번호, 목차 쪽번호, 머리말/꼬리말, 삭제된 문구)를 확인한다.
// 실제 Chrome으로 PDF를 만들기 때문에 Chrome이 없는 환경에서는 건너뛴다.

/** 쪽마다 PDF 텍스트 항목(item) 목록을 돌려준다. 항목 경계는 목차 쪽번호를 정확히 읽는 데 쓴다. */
async function pageItems(bytes: Uint8Array): Promise<string[][]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true, verbosity: 0 }).promise;
  const pages: string[][] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    pages.push(content.items.map((it) => ("str" in it ? pdfStr(it.str) : "")));
  }
  return pages;
}

const squash = (s: string) => s.replace(/\s+/g, "");
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// 쪽번호 "- N -"는 꼬리말에 그려지므로 쪽 텍스트의 마지막 부분에 있다. 본문에 우연히 섞인 하이픈 표기와 구분하려고 앞뒤 경계를 확인한다.
const PAGE_LABEL = /(?:^|\s)-\s*(\d+)\s*-(?=\s|$)/;
const pageNumberOf = (text: string): number | null => {
  const all = [...text.matchAll(new RegExp(PAGE_LABEL, "g"))];
  return all.length ? Number(all[all.length - 1][1]) : null;
};

describe.skipIf(!CHROME_PATH)("PDF 내보내기 서식", () => {
  let pages: string[];
  let items: string[][];
  let sections: { chapterNo: string; title: string }[];
  let firstBody: number; // 본문 1쪽의 0-base 인덱스

  beforeAll(async () => {
    const api: Api = await loginClient();
    const { project, doc } = await createProjectWithDoc(api, "SDD", { name: "AAA체계", modelNo: "AAC-601K", managingOrg: "방위사업청 000팀" });
    const detail = await getDocumentDetail(api, project.id, doc.id);
    await addTextBlock(api, detail.sections.find((s) => s.chapterNo === "2.1")!.id, "본 문서는 AAA체계의 설계 내용을 기술한다.\n○ 첫째\n○ 둘째");
    sections = detail.sections;

    for (const [role, org, title, name] of [
      ["AUTHOR", "OO연구소", "기술문서 작성자", "홍길동"],
      ["REVIEWER", "OO연구소", "사업관리 담당자", "김철수"],
      ["REVIEWER", "방위사업청", "사업관리 담당자", "이영희"],
      ["APPROVER", "방위사업청", "사업관리팀장", "박민수"],
    ]) {
      await api.post(`/documents/${doc.id}/signers`, { role, org, title, name }).expect(201);
    }
    const version = (await api.post(`/documents/${doc.id}/versions`, { changeSummary: "신규 제정" }).expect(201)).body;

    const bytes = await renderVersionPdf(version.id);
    expect(bytes).toBeTruthy();
    items = await pageItems(bytes!);
    pages = items.map((its) => its.join(" "));
    firstBody = pages.findIndex((t) => pageNumberOf(t) === 1);
  });

  it("표지: 프로젝트 정보가 있고, 삭제하기로 한 안내 문구는 없으며, 쪽번호가 없다", () => {
    const cover = pages[0];
    expect(cover).toContain("AAA체계");
    expect(cover).toContain("AAC-601K");
    expect(squash(cover)).toContain("소프트웨어설계기술서");
    expect(squash(cover)).toContain("방위사업청000팀");
    expect(squash(cover)).not.toContain("국방규격서작성관리기관명");
    expect(squash(cover)).not.toContain("규격화시");
    expect(pageNumberOf(cover)).toBeNull();
  });

  it("경고 쪽: 서명자가 모두 나오고 하단 안내 박스는 없다", () => {
    const warning = squash(pages[1]);
    expect(warning).toContain("경고");
    for (const name of ["홍길동", "김철수", "이영희", "박민수"]) expect(warning).toContain(name);
    expect(warning).toContain("검토자1");
    expect(warning).toContain("검토자2");
    expect(warning).not.toContain("여러명일경우");
  });

  it("제·개정 이력서: V1.0 표기", () => {
    expect(squash(pages[2])).toContain("제·개정이력서");
    expect(pages[2]).toContain("V1.0");
  });

  it("표지·경고·이력서·목차에는 쪽번호가 없고, 본문은 - 1 -부터 차례로 이어진다", () => {
    expect(firstBody).toBeGreaterThan(3); // 표지, 경고, 이력서, 목차(1쪽 이상)
    for (let i = 0; i < firstBody; i++) expect(pageNumberOf(pages[i]), `${i + 1}번째 쪽`).toBeNull();
    for (let i = firstBody; i < pages.length; i++) {
      expect(pageNumberOf(pages[i]), `${i + 1}번째 쪽의 쪽번호`).toBe(i - firstBody + 1);
    }
  });

  it("모든 쪽에 머리말(문서명)과 꼬리말(문서번호)이 있다", () => {
    for (const [i, text] of pages.entries()) {
      expect(squash(text), `${i + 1}쪽 머리말`).toContain("AAA체계AAC-601K소프트웨어설계기술서(v1.0)");
      expect(text, `${i + 1}쪽 꼬리말`).toContain("SDD");
    }
  });

  it("본문 머리말 오른쪽 박스에는 현재 장 번호와 제목이 표시된다", () => {
    const chapter1 = squash(pages[firstBody]);
    expect(chapter1).toContain("1개요");
  });

  it("목차의 쪽번호는 각 절이 실제로 시작하는 본문 쪽과 일치한다", () => {
    expect(squash(pages.slice(3, firstBody).join(" "))).toContain("목차");
    // 항목 사이를 "¦"로 이어 붙여, 제목 글자 사이의 공백/항목 경계는 무시하고 쪽번호 항목만 정확히 읽는다.
    const toc = items.slice(3, firstBody).flat().join("¦");

    let checked = 0;
    for (const { chapterNo, title } of sections) {
      const heading = squash(`${chapterNo} ${title}`);
      // 앞 글자가 숫자·점이면 다른 장절번호의 일부(예: "11 개요" 속 "1 개요")이므로 제외한다.
      const at = new RegExp(`(?<![\\d.])${escapeRe(heading)}`);
      const actualIdx = pages.findIndex((t, i) => i >= firstBody && at.test(squash(t)));
      if (actualIdx < 0) continue; // 본문에서 제목을 찾지 못하는 경우(예: 특수문자)는 건너뛴다
      const expected = actualIdx - firstBody + 1;
      const loose = heading.split("").map(escapeRe).join("[\\s¦]*");
      const m = new RegExp(`(?<![\\d.])${loose}[\\s¦]*·+[\\s¦]*(\\d+)(?=¦|$)`).exec(toc);
      expect(m, `${chapterNo} ${title}이(가) 목차에 없다`).toBeTruthy();
      expect(Number(m![1]), `${chapterNo} ${title}의 목차 쪽번호`).toBe(expected);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(40);
  });
});

// 한 쪽을 넘는 표: 머리행 반복, 행 누락/중복/잘림 없음, 앞 내용과 같은 쪽에서 시작(불필요한 빈 공간 없음), 식별자 줄바꿈 없음.
describe.skipIf(!CHROME_PATH)("PDF 내보내기: 여러 쪽에 걸친 표", () => {
  const ROWS = 80;
  const HASH = "0123456789abcdef".repeat(4);
  let pages: string[];
  let items: string[][];
  let tablePages: number[];

  beforeAll(async () => {
    const api: Api = await loginClient();
    const { project, doc } = await createProjectWithDoc(api, "SDD", { managingOrg: "방위사업청 000팀" });
    const sec = (await getDocumentDetail(api, project.id, doc.id)).sections.find((s) => s.chapterNo === "2.2")!;
    const block = (await api.post(`/sections/${sec.id}/blocks`, { blockType: "TABLE", scope: "LOCAL", orderIndex: 99 }).expect(201)).body;
    const rows = Array.from({ length: ROWS }, (_, i) => [
      String(i + 1),
      `FUNC-${String(i + 1).padStart(3, "0")}`,
      i % 7 === 0 ? "여러 줄로 길게 이어지는 설명입니다. ".repeat(8) : `기능 ${i + 1} 설명`,
    ]);
    await api.post(`/blocks/${block.id}/revisions`, { payload: { columns: ["번호", "식별자", "설명"], rows, caption: "행이 많은 표" } }).expect(201);
    // 줄을 바꿀 자리가 없는 64자 값이 든 표(뒤 칸이 종이 밖으로 밀리지 않는지 본다)
    const hashBlock = (await api.post(`/sections/${sec.id}/blocks`, { blockType: "TABLE", scope: "LOCAL", orderIndex: 100 }).expect(201)).body;
    await api.post(`/blocks/${hashBlock.id}/revisions`, { payload: { columns: ["순번", "파일명", "버전", "크기(Byte)", "첵섬", "수정일", "끝칸"], rows: [["1", "AutoDocsGen-Setup-0.17.2.30.exe", "0.17.2.30", "79,900,699", "3D07EF95", "2027.01.01", `해시 ${HASH}`]], caption: "긴 값이 든 표" } }).expect(201);
    const version = (await api.post(`/documents/${doc.id}/versions`, { changeSummary: "긴 표" }).expect(201)).body;

    items = await pageItems((await renderVersionPdf(version.id))!);
    pages = items.map((its) => its.join(" "));
    tablePages = pages.map((t, i) => (/FUNC-\d{3}/.test(t) ? i : -1)).filter((i) => i >= 0);
  });

  it("표가 여러 쪽에 걸치고, 모든 행이 빠짐없이 한 번씩만 나온다", () => {
    expect(tablePages.length).toBeGreaterThan(2);
    const ids = pages.flatMap((t) => [...t.matchAll(/FUNC-(\d{3})/g)].map((m) => Number(m[1])));
    expect(ids).toHaveLength(ROWS);
    expect(new Set(ids).size).toBe(ROWS);
    // 쪽 순서대로 번호가 이어진다(행이 쪽 경계에서 뒤섞이거나 잘리지 않음).
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
  });

  it("머리행이 표가 걸친 모든 쪽에 반복되고, 캡션은 첫 쪽에만 나온다", () => {
    for (const i of tablePages) {
      expect(["번호", "식별자", "설명"].every((h) => items[i].includes(h)), `${i + 1}번째 쪽 머리행`).toBe(true);
    }
    // 낱말이 항목으로 나뉘어 읽힐 수 있으므로 공백을 빼고 비교한다.
    expect(tablePages.filter((i) => squash(pages[i]).includes("행이많은표"))).toEqual([tablePages[0]]);
  });

  it("표는 앞 절의 내용과 같은 쪽에서 시작한다(통째로 다음 쪽으로 밀려 빈 공간이 생기지 않음)", () => {
    expect(squash(pages[tablePages[0]])).toContain("2.2상태와모드");
  });

  it("식별자(FUNC-001)가 하이픈에서 줄바꿈되지 않고 한 덩어리로 나온다", () => {
    expect(items.flat().some((s) => s.trim() === "FUNC-001")).toBe(true);
  });

  it("줄을 바꿀 자리가 없는 긴 값은 칸 안에서 줄이 바뀌고, 마지막 칸까지 종이 안에 나온다", () => {
    const page = pages.find((t) => squash(t).includes("긴값이든표"));
    expect(page).toBeDefined();
    expect(squash(page!)).toContain("끝칸");
    expect(squash(page!)).toContain(HASH);
  });

  it("표가 끝난 뒤 다음 절이 이어지고 쪽번호가 끊기지 않는다", () => {
    const last = tablePages[tablePages.length - 1];
    const numbers = pages.map(pageNumberOf).filter((n): n is number => n !== null);
    expect(numbers).toEqual(numbers.map((_, i) => i + 1));
    expect(squash(pages.slice(last).join(" "))).toContain("2.3상용제품");
  });
});
