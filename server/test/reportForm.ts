import fs from "fs";
import os from "os";
import path from "path";

/** 시험용 일반보고서 서식: 실제 서식은 저장소에 없으므로 같은 모양의 가장 작은 조각을 만들어 쓴다. */
export function makeReportForm(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "report-form-"));
  const many = (n: number, f: (i: number) => string) => Array.from({ length: n }, (_, i) => f(i)).join("");
  const p = (text: string, run = "") => `<hp:p id="0" paraPrIDRef="0" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0">${run}<hp:run charPrIDRef="0"><hp:t>${text}</hp:t></hp:run></hp:p>`;
  const sec = `<hp:run charPrIDRef="0"><hp:secPr id=""><hp:pagePr width="59528" height="84188"/></hp:secPr></hp:run>`;
  const files: Record<string, string> = {
    "header.xml":
      `<?xml version="1.0" encoding="UTF-8"?><hh:head xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head" version="1.4" secCnt="1"><hh:refList>` +
      `<hh:borderFills itemCnt="16">${many(16, (i) => `<hh:borderFill id="${i + 1}"/>`)}</hh:borderFills><hh:charProperties itemCnt="4">${many(4, (i) => `<hh:charPr id="${i}"/>`)}</hh:charProperties>` +
      `<hh:paraProperties itemCnt="8">${many(8, (i) => `<hh:paraPr id="${i}"/>`)}</hh:paraProperties><hh:styles itemCnt="8">${many(8, (i) => `<hh:style id="${i}" type="PARA" name="s${i}"/>`)}</hh:styles></hh:refList></hh:head>`,
    "cover.xml": p("표지 {{SYSTEM}}<hp:lineBreak/>{{DOC}} {{VERSION}} {{COVER_DATE}}", sec) + p("보고서 제목: {{TITLE}} 보고서 번호: ADDR- 작성일 {{DATE}}"),
    "front.xml": p("주의", sec) + `{{TOC_TITLE}}${p("표 차례")}{{TOC_TABLE}}${p("그림 차례").replace('pageBreak="0"', 'pageBreak="{{FIGURE_BREAK}}"')}{{TOC_FIGURE}}`,
    "body-lead.xml": sec,
    "appendix.xml": p("부록 표지", sec),
    "biblio.xml": p("서지사항 {{TITLE}} 요약문:"),
    "logo.png": "png",
    "form.json": JSON.stringify({
      version: 1,
      ns: `xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core"`,
      textWidth: 45352,
      char: { body: 0, bold: 1, cellHead: 2, cell: 2, cellHeadSmall: 3, cellSmall: 3, tableCaption: 0, figureCaption: 0, toc: 0, front: 0 },
      para: { body: 0, bodyLeft: 1, list: [2, 2, 2], listLeft: [3, 3, 3], cellLeft: 4, cellCenter: 5, object: 6, gap: 6, tableCaption: 0, figureCaption: 0, front: 0, appendixHeading: 7, toc: [0, 1, 2, 3, 4], tocList: 0 },
      style: { body: 0, tableCaption: 0, figureCaption: 0, front: 7, frontName: "s7" },
      headings: Array.from({ length: 7 }, (_, i) => ({ para: i, style: i, char: 0 })),
      borders: Array.from({ length: 16 }, (_, i) => i + 1),
      logo: "logo.png",
    }),
  };
  for (const [name, data] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), data);
  return dir;
}
