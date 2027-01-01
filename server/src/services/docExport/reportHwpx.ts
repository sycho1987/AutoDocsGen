import { BinItem, esc, HWP_PER_PX, packHwpx } from "./hwpx";
import { columnShares, DocBlock, ExportDoc, ExportImage } from "./model";
import { ReportForm } from "./reportForm";
import { convertRefs, isAppendix, reportHeadings } from "./reportNumbers";

// 일반보고서(별지 제1호 평문 보고서) 한글 파일을 만든다. 본문은 산출문서와 같은 문서 모델(model.ts)이고,
// 표지·작성 및 확인사항·주의·차례·부록 표지·서지사항은 서식 조각(reportForm.ts)에 제목과 날짜만 채운다.
// 보고서 번호·작성자·요약문처럼 사람이 정하는 값은 빈칸으로 두고 한글에서 적는다(REPORT_BLANKS).

export const REPORT_BLANKS = [
  "보고서 번호",
  "관리등급과 보고서 종류",
  "작성자·확인자(소속, 직급, 성명, 서명)와 저자 고유번호",
  "발행부서, 기술분류, 발행일자, 면수, 발행부수, 과제·계약부호",
  "요약문(600자 이내)과 키워드",
  "영문 제목, 영문 키워드, 영문 초록(600단어 이내)",
  "참고문헌(없으면 \"해당없음\")",
] as const;

const TABLE_W = 44800;
const IMG_W = 44000;
const IMG_H = 45000;
/** 이보다 높을 것 같은 표는 쪽 경계에서 나뉘도록 "글자처럼 취급"을 끈다(서식은 켜도록 하지만, 켜면 한 쪽을 넘는 표가 잘린다). */
const SPLIT_H = 24000;
/** 제목 차례에 싣는 항목 수의 목표. 넘으면 낮은 단계부터 뺀다. */
const MAX_TOC = 200;
const SUBLIST = `<hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="VALIGN" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">`;
const subList = (v: "TOP" | "CENTER") => SUBLIST.replace("VALIGN", v);

interface TextRun {
  char: number;
  text: string;
}

class ReportWriter {
  private seq = 1000;
  readonly bins: BinItem[] = [];
  constructor(
    private form: ReportForm,
    private ref: (text: string) => string
  ) {}
  id = () => ++this.seq;

  p(para: number, runs: TextRun[], o: { style?: number; pageBreak?: boolean; lead?: string } = {}): string {
    const body = runs.map((r) => `<hp:run charPrIDRef="${r.char}"><hp:t>${esc(r.text).replace(/\r?\n/g, "<hp:lineBreak/>")}</hp:t></hp:run>`).join("");
    return `<hp:p id="${this.id()}" paraPrIDRef="${para}" styleIDRef="${o.style ?? 0}" pageBreak="${o.pageBreak ? 1 : 0}" columnBreak="0" merged="0">${o.lead ?? ""}${body}</hp:p>`;
  }

  private caption(kind: "표" | "그림", no: number, title: string, width: number): string {
    const { para, style, char } = this.form;
    const table = kind === "표";
    return (
      `<hp:caption side="${table ? "TOP" : "BOTTOM"}" fullSz="0" width="8504" gap="850" lastWidth="${width}">${subList("TOP")}` +
      `<hp:p id="${this.id()}" paraPrIDRef="${table ? para.tableCaption : para.figureCaption}" styleIDRef="${table ? style.tableCaption : style.figureCaption}" pageBreak="0" columnBreak="0" merged="0">` +
      `<hp:run charPrIDRef="${table ? char.tableCaption : char.figureCaption}"><hp:t>${kind} </hp:t><hp:ctrl><hp:autoNum num="${no}" numType="${table ? "TABLE" : "PICTURE"}"><hp:autoNumFormat type="DIGIT" userChar="" prefixChar="" suffixChar="" supscript="0"/></hp:autoNum></hp:ctrl>` +
      `<hp:t>${title ? `. ${esc(title)}` : ""}</hp:t></hp:run></hp:p></hp:subList></hp:caption>`
    );
  }

  private table(b: Extract<DocBlock, { kind: "table" }>): string {
    const { char, para, borders } = this.form;
    const shares = columnShares(b.columns, b.rows);
    const n = shares.length;
    const small = n >= 7;
    const size = small ? 800 : 1000;
    const head = b.columns.length > 0;
    const rows = [...(head ? [b.columns] : []), ...b.rows].map((r) => Array.from({ length: n }, (_, i) => this.ref(String(r[i] ?? ""))));
    const colW = fitColumns(shares.map((f) => Math.floor(TABLE_W * f)), rows, size);
    const centered = colW.map((w, i) => rows.slice(head ? 1 : 0).every((r) => r[i].length <= 12 && !r[i].includes("\n") && textWidth(r[i], size) < w - 600));
    let total = 0;
    const trs = rows.map((r, ri) => {
      const lines = Math.max(...r.map((t, i) => t.split("\n").reduce((a, l) => a + Math.max(1, Math.ceil(textWidth(l, size) / Math.max(300, colW[i] - 620))), 0)));
      const h = lines * Math.round(size * 1.3) + 300;
      total += h;
      const isHead = head && ri === 0;
      const ch = isHead ? (small ? char.cellHeadSmall : char.cellHead) : small ? char.cellSmall : char.cell;
      const cells = r.map((t, i) => {
        const border = borders[(i === 0 ? 8 : 0) + (i === n - 1 ? 4 : 0) + (ri === 0 ? 2 : 0) + (ri === rows.length - 1 ? 1 : 0)];
        const ps = t.split("\n").map((l) => this.p(isHead || centered[i] ? para.cellCenter : para.cellLeft, [{ char: ch, text: l }])).join("");
        return (
          `<hp:tc name="" header="${isHead ? 1 : 0}" hasMargin="0" protect="0" editable="0" dirty="0" borderFillIDRef="${border}">${subList("CENTER")}${ps}</hp:subList>` +
          `<hp:cellAddr colAddr="${i}" rowAddr="${ri}"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="${colW[i]}" height="${h}"/><hp:cellMargin left="283" right="283" top="141" bottom="141"/></hp:tc>`
        );
      });
      return `<hp:tr>${cells.join("")}</hp:tr>`;
    });
    const width = colW.reduce((a, w) => a + w, 0);
    const inline = total < SPLIT_H;
    return (
      `<hp:run charPrIDRef="${char.body}"><hp:tbl id="${this.id()}" zOrder="0" numberingType="TABLE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" pageBreak="CELL" repeatHeader="${head ? 1 : 0}" rowCnt="${rows.length}" colCnt="${n}" cellSpacing="0" borderFillIDRef="${borders[0]}" noAdjust="0">` +
      `<hp:sz width="${width}" widthRelTo="ABSOLUTE" height="${total}" heightRelTo="ABSOLUTE" protect="0"/>` +
      `<hp:pos treatAsChar="${inline ? 1 : 0}" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="COLUMN" vertAlign="TOP" horzAlign="${inline ? "LEFT" : "CENTER"}" vertOffset="0" horzOffset="0"/>` +
      `<hp:outMargin left="140" right="140" top="140" bottom="140"/>${this.caption("표", b.capNo, this.ref(b.capTitle), width)}<hp:inMargin left="283" right="283" top="141" bottom="141"/>${trs.join("")}</hp:tbl></hp:run>`
    );
  }

  private picture(image: ExportImage, no: number, title: string): string {
    const id = `reportimg${this.bins.length + 1}`;
    this.bins.push({ id, file: `BinData/${id}.${image.ext}`, mime: image.ext === "jpg" ? "image/jpeg" : `image/${image.ext}`, data: image.ext === "jpg" ? image.jpg : image.png });
    const [w0, h0] = [image.width * HWP_PER_PX, image.height * HWP_PER_PX];
    const scale = Math.min(1, IMG_W / w0, IMG_H / h0);
    const [w, h] = [Math.max(100, Math.round(w0 * scale)), Math.max(100, Math.round(h0 * scale))];
    return (
      `<hp:run charPrIDRef="${this.form.char.body}"><hp:pic id="${this.id()}" zOrder="0" numberingType="PICTURE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" href="" groupLevel="0" instid="${this.id()}" reverse="0">` +
      `<hp:offset x="0" y="0"/><hp:orgSz width="${w0}" height="${h0}"/><hp:curSz width="${w}" height="${h}"/><hp:flip horizontal="0" vertical="0"/><hp:rotationInfo angle="0" centerX="${Math.round(w / 2)}" centerY="${Math.round(h / 2)}" rotateimage="1"/>` +
      `<hp:renderingInfo><hc:transMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/><hc:scaMatrix e1="${(w / w0).toFixed(6)}" e2="0" e3="0" e4="0" e5="${(h / h0).toFixed(6)}" e6="0"/><hc:rotMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/></hp:renderingInfo>` +
      `<hp:imgRect><hc:pt0 x="0" y="0"/><hc:pt1 x="${w0}" y="0"/><hc:pt2 x="${w0}" y="${h0}"/><hc:pt3 x="0" y="${h0}"/></hp:imgRect><hp:imgClip left="0" right="${w0}" top="0" bottom="${h0}"/><hp:inMargin left="0" right="0" top="0" bottom="0"/><hp:imgDim dimwidth="${w0}" dimheight="${h0}"/>` +
      `<hc:img binaryItemIDRef="${id}" bright="0" contrast="0" effect="REAL_PIC" alpha="0"/><hp:effects/><hp:sz width="${w}" widthRelTo="ABSOLUTE" height="${h}" heightRelTo="ABSOLUTE" protect="0"/>` +
      `<hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="COLUMN" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/><hp:outMargin left="0" right="0" top="0" bottom="0"/>${this.caption("그림", no, this.ref(title), w)}</hp:pic></hp:run>`
    );
  }

  /** 표·그림은 가운데 문단에 넣고 뒤에 한 줄을 띄운다 */
  private object(run: string): string {
    const { para, char } = this.form;
    return `<hp:p id="${this.id()}" paraPrIDRef="${para.object}" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0">${run}<hp:run charPrIDRef="${char.body}"><hp:t/></hp:run></hp:p>${this.p(para.gap, [{ char: char.cell, text: "" }])}`;
  }

  block(b: DocBlock): string {
    const { para, char, style } = this.form;
    // 빈 표도 빈 칸 하나로 남긴다: 빼면 표 차례와 뒤 표의 번호가 어긋난다.
    if (b.kind === "table") return this.object(this.table(b.columns.length + b.rows.length > 0 ? b : { ...b, rows: [[""]] }));
    if (b.kind === "image") return this.object(this.picture(b.image, b.capNo, b.capTitle));
    if (b.kind === "note") return this.p(para.bodyLeft, [{ char: char.cell, text: b.text }], { style: style.body });
    // 번호 바꾸기는 문단 전체에서 판단해야 하므로("본 문서의 "가 굵은 글자일 수 있다) 바뀔 것이 있으면 한 덩어리로 쓴다.
    const text = b.runs.map((r) => r.text).join("");
    const converted = this.ref(text);
    const runs = converted === text ? b.runs.map((r) => ({ char: r.bold ? char.bold : char.body, text: r.text })) : [{ char: char.body, text: converted }];
    if (b.marker) runs.unshift({ char: char.body, text: `${b.marker} ` });
    // 경로처럼 끊을 수 없는 긴 글자가 있으면 양쪽 정렬이 낱말 사이를 크게 벌리므로 왼쪽 정렬을 쓴다.
    const long = /[!-~]{20,}/.test(text);
    const depth = Math.min(3, b.depth);
    return this.p(depth > 0 ? (long ? para.listLeft : para.list)[depth - 1] : long ? para.bodyLeft : para.body, runs, { style: style.body });
  }

  /** 한글 차례 필드. dirty="1"이라 한글이 열 때 쪽번호까지 다시 만든다. 안의 항목은 다른 프로그램에서 볼 때를 위한 사본이다(쪽번호 없음). */
  toc(kind: "title" | "table" | "figure", level: number, entries: { para: number; text: string }[]): string {
    const { para, char, style } = this.form;
    const fieldId = 1714400000 + this.id();
    // ContentsMake 비트: 1 제목 차례, 2 표 차례, 4 그림 차례, 16 개요 문단, 32 스타일(hwpxTemplate.ts와 같다)
    const make = { title: 49, table: 2, figure: 4 }[kind];
    const name = kind === "title" ? `${style.frontName.length + 1}:${style.frontName};` : "0:";
    const core = `ContentsMake:uint:${make} ContentsStyles:wstring:${name} ContentsLevel:int:${level} ContentsAutoTabRight:int:0 ContentsLeader:int:3 ContentsHyperlink:bool:0`;
    const begin =
      `<hp:run charPrIDRef="${char.toc}"><hp:ctrl><hp:fieldBegin id="${fieldId}" type="TABLEOFCONTENTS" name="" editable="1" dirty="1" zorder="-1" fieldid="628387683" metaTag=""><hp:parameters cnt="2" name=""><hp:integerParam name="Prop">8</hp:integerParam>` +
      `<hp:stringParam name="Command" xml:space="preserve">TableOfContents:set:${core.length + 1}:${core}  </hp:stringParam></hp:parameters></hp:fieldBegin></hp:ctrl><hp:t/></hp:run>`;
    const end = `<hp:run charPrIDRef="${char.toc}"><hp:ctrl><hp:fieldEnd beginIDRef="${fieldId}" fieldid="628387683"/></hp:ctrl><hp:t/></hp:run>`;
    const line = (pr: number, inner: string) => `<hp:p id="${this.id()}" paraPrIDRef="${pr}" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0">${inner}</hp:p>`;
    const items = entries.map((e, i) => {
      const tab = Math.max(1000, this.form.textWidth - 1400 - textWidth(e.text, 1100));
      return line(e.para, `<hp:run charPrIDRef="${char.toc}"><hp:t>${esc(e.text)}<hp:tab width="${tab}" leader="3" type="2"/></hp:t></hp:run>${i === entries.length - 1 ? end : ""}`);
    });
    return line(para.toc[0], begin + (entries.length ? "" : end)) + items.join("");
  }
}

/** 글자 폭 어림(HWPUNIT): 한글은 글자 크기만큼, 영문 대문자·숫자는 0.64, 나머지는 0.54 */
function textWidth(s: string, size: number): number {
  let w = 0;
  for (const c of s) w += c.charCodeAt(0) > 0x2000 ? size : /[A-Z0-9]/.test(c) ? size * 0.64 : size * 0.54;
  return w;
}

/** 첵섬·날짜·버전처럼 짧은 낱말이 두 줄로 나뉘지 않게, 여유가 있는 열에서 폭을 옮긴다. 전체 폭은 그대로다. */
export function fitColumns(widths: number[], rows: string[][], size: number): number[] {
  const need = widths.map((_, i) => Math.max(0, ...rows.flatMap((r) => r[i].split(/[\s/]+/).filter((w) => w.length <= 14).map((w) => textWidth(w, size)))) + 760);
  const lack = widths.map((w, i) => Math.max(0, need[i] - w));
  const room = widths.map((w, i) => Math.max(0, w - need[i]));
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  const k = sum(lack) / Math.max(1, sum(room));
  return k > 1 ? widths : widths.map((w, i) => Math.floor(w + lack[i] - room[i] * k));
}

/** 차례에 실을 가장 낮은 개요 단계: 항목이 너무 많으면 줄인다(1단계는 늘 싣는다) */
export function tocLevel(levels: number[]): number {
  let level = Math.min(5, Math.max(1, ...levels));
  while (level > 1 && levels.filter((l) => l > 0 && l <= level).length > MAX_TOC) level--;
  return level;
}

export async function buildReportHwpx(doc: ExportDoc, form: ReportForm): Promise<Buffer> {
  const headings = reportHeadings(doc);
  const w = new ReportWriter(form, (t) => convertRefs(t, headings));
  const { para, char, style } = form;
  const [y = "", m = "", d = ""] = doc.meta.publishDate.split(/\D+/);
  const values: Record<string, string> = {
    TITLE: doc.title,
    SYSTEM: doc.cover.system,
    DOC: doc.meta.nameKr,
    VERSION: doc.cover.version,
    COVER_DATE: y && m ? `${y}. ${Number(m)}.` : "",
    DATE: y && m && d ? `${y}. ${Number(m)}. ${Number(d)}.` : "",
  };
  const fill = (xml: string, raw: Record<string, string> = {}) => xml.replace(/\{\{(\w+)\}\}/g, (_, k: string) => raw[k] ?? esc(values[k] ?? ""));

  const sections = doc.chapters.flatMap((c) => c.sections);
  const main = sections.filter((s) => !isAppendix(s.no));
  const appendix = sections.filter((s) => isAppendix(s.no));
  const level = tocLevel(main.map((s) => headings.get(s.no)!.level));
  const titleEntries = [
    ...main.map((s) => headings.get(s.no)!).filter((h) => h.level <= level).map((h) => ({ para: para.toc[h.level - 1], text: `${h.shown} ${h.title}` })),
    { para: para.toc[0], text: "참고문헌" },
    ...(appendix.length ? [{ para: para.toc[0], text: "부록" }] : []),
    ...appendix.filter((s) => s.level === 1).map((s) => ({ para: para.toc[0], text: headings.get(s.no)!.title })),
  ];
  const list = (kind: "표" | "그림", items: { no: number; title: string }[]) => items.map((t) => ({ para: para.tocList, text: `${kind} ${t.no}${t.title ? `. ${t.title}` : ""}` }));
  const front = fill(form.parts.front, {
    TOC_TITLE: w.toc("title", level, titleEntries),
    TOC_TABLE: w.toc("table", 1, list("표", doc.tables)),
    TOC_FIGURE: w.toc("figure", 1, list("그림", doc.figures)),
    FIGURE_BREAK: doc.tables.length > 20 ? "1" : "0",
  });

  let body = "";
  for (const s of main) {
    const h = headings.get(s.no)!;
    const look = form.headings[h.level - 1];
    body += w.p(look.para, [{ char: look.char, text: h.title }], { style: look.style, pageBreak: h.level === 1 && body !== "", lead: body === "" ? form.parts["body-lead"] : "" });
    for (const b of s.blocks) body += w.block(b);
  }
  // 본문 절이 하나도 없는 문서(부록뿐)도 쪽 설정은 있어야 한다.
  if (!body) body = w.p(para.body, [{ char: char.body, text: "" }], { lead: form.parts["body-lead"] });
  body += w.p(para.front, [{ char: char.front, text: "참 고 문 헌" }], { style: style.front, pageBreak: true }) + w.p(para.body, [{ char: char.body, text: "" }], { style: style.body }).repeat(3);

  let tail = "";
  if (appendix.length) {
    tail = form.parts.appendix;
    for (const s of appendix) {
      const title = headings.get(s.no)!.title;
      tail +=
        s.level === 1
          ? w.p(para.front, [{ char: char.front, text: title }], { style: style.front, pageBreak: true }) + w.p(para.gap, [{ char: char.body, text: "" }])
          : w.p(para.appendixHeading, [{ char: form.headings[1].char, text: title }]);
      for (const b of s.blocks) tail += w.block(b);
    }
  }
  const biblio = fill(form.parts.biblio);
  const parts = [fill(form.parts.cover), front, ...(tail ? [body, tail + biblio] : [body + biblio])];
  const ext = form.logo.split(".")[1];
  w.bins.push({ id: "reportlogo", file: `BinData/report${form.logo}`, mime: `image/${ext === "jpg" ? "jpeg" : ext === "tif" ? "tiff" : ext}`, data: form.logoData });
  return packHwpx({ title: doc.title, nsDecl: form.ns, header: form.parts.header.replace(/secCnt="\d+"/, `secCnt="${parts.length}"`), sections: parts, bins: w.bins });
}
