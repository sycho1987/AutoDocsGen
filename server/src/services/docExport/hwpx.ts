import JSZip from "jszip";
import { fillTemplate, loadHwpxTemplate, TemplateContext } from "./hwpxTemplate";
import { columnShares, DocBlock, ExportDoc, ExportImage, Run } from "./model";

// 한글(HWPX, KS X 6101/OWPML) 생성기. HWPX는 zip 안의 XML 묶음이다.
//  mimetype → version.xml → META-INF/* → Contents/{content.hpf, header.xml, section0…n.xml} → BinData/*
// 앞부분(표지·경고·이력서·목차)은 기관 서식에서 뗀 조각을 채워 쓰고(hwpxTemplate.ts), 마지막 구역이 본문이다.
// 쪽 나눔·목차 쪽번호는 한글이 열 때 다시 조판한다(PDF와 쪽 구분이 다를 수 있다).

const NS = {
  ha: "http://www.hancom.co.kr/hwpml/2011/app",
  hp: "http://www.hancom.co.kr/hwpml/2011/paragraph",
  hs: "http://www.hancom.co.kr/hwpml/2011/section",
  hc: "http://www.hancom.co.kr/hwpml/2011/core",
  hh: "http://www.hancom.co.kr/hwpml/2011/head",
  hhs: "http://www.hancom.co.kr/hwpml/2011/history",
  hm: "http://www.hancom.co.kr/hwpml/2011/master-page",
  opf: "http://www.idpf.org/2007/opf/",
  dc: "http://purl.org/dc/elements/1.1/",
  ocf: "urn:oasis:names:tc:opendocument:xmlns:container",
  odf: "urn:oasis:names:tc:opendocument:xmlns:manifest:1.0",
};
const nsAttrs = (keys: (keyof typeof NS)[]) => keys.map((k) => `xmlns:${k}="${NS[k]}"`).join(" ");
/** XML 1.0에 쓸 수 없는 글자. 하나라도 있으면 한글이 파일을 열지 못한다(서식 조각에 넣은 프로젝트 이름·서명자 등 사용자 입력 포함). */
const INVALID_XML_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g;

const XML_DECL = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`;

export const esc = (s: string) =>
  String(s)
    .replace(INVALID_XML_CHARS, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

// 쪽(A4)과 여백 — 단위는 HWPUNIT(1/7200인치). 실제 기술문서 서식(별첨1-2~)의 쪽 설정: 위·좌·우 25mm, 아래 15mm, 머리말·꼬리말 10mm, 제본 5mm.
// 본문 폭은 좌우 여백과 제본 여백을 뺀 155mm다(서식의 꼬리말 textWidth와 같다). 표·그림은 이 폭을 넘지 않는다.
const PAGE_W = 59528;
const M_SIDE = 7087;
const M_GUTTER = 1417;
const TEXT_W = PAGE_W - M_SIDE * 2 - M_GUTTER;
export const HWP_PER_PX = 75; // 96dpi 화면 픽셀 → HWPUNIT
const MAX_IMG_W = TEXT_W - 400;
const MAX_IMG_H = 52000;

// 서식 파일(별첨1-2. 기술문서 작성서식)의 스타일 정의. 글꼴·글자 모양·문단 모양·이름 붙은 스타일을 그대로 쓰고,
// 인라인 서식(굵게·기울임·코드)과 목록 들여쓰기처럼 서식에 없는 모양만 뒤에 덧붙인다.

/** 본문에 쓰는 서식의 스타일 이름(표지·경고·이력서·목차는 서식 조각을 그대로 쓴다, hwpxTemplate.ts) */
const STYLE = {
  body: "03_본문_내용",
  heading: "02_본문_항목제목",
  caption: "04_도표그림_제목",
  cellHead: "05_도표내용_항목제목",
  cellText: "07_도표내용_본문혼합",
} as const;
type StyleName = (typeof STYLE)[keyof typeof STYLE];

type Line = "thin" | "thick";
interface Cap {
  no: number;
  title: string;
}

interface StyleRef {
  id: number;
  para: number;
  char: number;
}

class Styles {
  private header: string;
  private styles = new Map<string, StyleRef>();
  private extraChars: string[] = [];
  private extraParas: string[] = [];
  private extraBorders: string[] = [];
  private charCount: number;
  private paraCount: number;
  private borderCount: number;
  private borderCache = new Map<string, number>();
  private charCache = new Map<string, number>();
  private paraCache = new Map<string, number>();
  readonly cellBorder: number;
  /** 장절 제목용 개요 번호 모양(번호는 글자로 이미 적혀 있으므로 표시 형식이 비어 있다) */
  readonly outlineId: number;

  constructor(header: string) {
    this.header = header;
    for (const m of this.header.matchAll(/<hh:style id="(\d+)" type="PARA" name="([^"]*)"[^>]*?paraPrIDRef="(\d+)" charPrIDRef="(\d+)"/g)) {
      this.styles.set(m[2], { id: Number(m[1]), para: Number(m[3]), char: Number(m[4]) });
    }
    this.charCount = Number(/<hh:charProperties itemCnt="(\d+)"/.exec(this.header)![1]);
    this.paraCount = Number(/<hh:paraProperties itemCnt="(\d+)"/.exec(this.header)![1]);
    this.borderCount = Number(/<hh:borderFills itemCnt="(\d+)"/.exec(this.header)![1]);
    const ids = [...this.header.matchAll(/<hh:numbering id="(\d+)"/g)].map((m) => Number(m[1]));
    this.outlineId = Math.max(0, ...ids) + 1;
    const heads = Array.from(
      { length: 7 },
      (_, i) => `<hh:paraHead start="1" level="${i + 1}" align="LEFT" useInstWidth="1" autoIndent="1" widthAdjust="0" textOffsetType="PERCENT" textOffset="50" numFormat="DIGIT" charPrIDRef="4294967295" checkable="0"></hh:paraHead>`
    ).join("");
    const numbering = `<hh:numbering id="${this.outlineId}" start="0">${heads}</hh:numbering>`;
    if (/<hh:numberings itemCnt="\d+">/.test(this.header)) {
      const count = Number(/<hh:numberings itemCnt="(\d+)"/.exec(this.header)![1]);
      this.header = this.header.replace(/<hh:numberings itemCnt="\d+">/, `<hh:numberings itemCnt="${count + 1}">`).replace("</hh:numberings>", `${numbering}</hh:numberings>`);
    } else {
      // 개요 번호 목록이 없는 서식(SRS 등)은 문단 모양 목록 앞에 새로 만든다.
      const block = `<hh:numberings itemCnt="1">${numbering}</hh:numberings>`;
      this.header = /<hh:bullets /.test(this.header) ? this.header.replace("<hh:bullets ", `${block}<hh:bullets `) : this.header.replace("<hh:paraProperties ", `${block}<hh:paraProperties `);
    }
    this.cellBorder = this.addBorder({ l: "thin", r: "thin", t: "thin", b: "thin" });
  }

  style(name: StyleName): StyleRef {
    const s = this.styles.get(name);
    if (!s) throw new Error(`HWPX 서식에 "${name}" 스타일이 없습니다.`);
    return s;
  }

  /** 변마다 선 굵기(없음/기본 0.12mm/굵게 0.4mm)를 정한 테두리(+배경색). 같은 모양은 한 번만 만든다. */
  addBorder(sides: { l?: Line; r?: Line; t?: Line; b?: Line }, fill: string | null = null): number {
    const key = JSON.stringify([sides, fill]);
    const hit = this.borderCache.get(key);
    if (hit !== undefined) return hit;
    const id = this.borderCount + this.extraBorders.length + 1;
    const side = (tag: string, line: Line | undefined) =>
      `<hh:${tag} type="${line ? "SOLID" : "NONE"}" width="${line === "thick" ? "0.4 mm" : line ? "0.12 mm" : "0.1 mm"}" color="#000000"/>`;
    this.extraBorders.push(
      `<hh:borderFill id="${id}" threeD="0" shadow="0" centerLine="NONE" breakCellSeparateLine="0"><hh:slash type="NONE" Crooked="0" isCounter="0"/><hh:backSlash type="NONE" Crooked="0" isCounter="0"/>` +
        side("leftBorder", sides.l) + side("rightBorder", sides.r) + side("topBorder", sides.t) + side("bottomBorder", sides.b) +
        `<hh:diagonal type="NONE" width="0.1 mm" color="#000000"/>` +
        (fill ? `<hc:fillBrush><hc:winBrush faceColor="${fill}" hatchColor="#000000" alpha="0"/></hc:fillBrush>` : "") +
        `</hh:borderFill>`
    );
    this.borderCache.set(key, id);
    return id;
  }

  /** 글자 모양을 복제해 굵게/기울임/고정폭을 더한다. 변형이 없으면 원래 번호를 돌려준다. */
  charVariant(base: number, v: { bold?: boolean; italic?: boolean; mono?: boolean; color?: string; underline?: boolean }): number {
    if (!v.bold && !v.italic && !v.mono && !v.color && !v.underline) return base;
    const key = `${base}|${v.bold ? "b" : ""}${v.italic ? "i" : ""}${v.mono ? "m" : ""}${v.underline ? "u" : ""}${v.color ?? ""}`;
    const hit = this.charCache.get(key);
    if (hit !== undefined) return hit;
    const src = new RegExp(`<hh:charPr id="${base}"[\\s\\S]*?</hh:charPr>`).exec(this.header)![0];
    const id = this.charCount + this.extraChars.length;
    let xml = src.replace(/^<hh:charPr id="\d+"/, `<hh:charPr id="${id}"`);
    if (v.color) xml = xml.replace(/textColor="[^"]*"/, `textColor="${v.color}"`);
    if (v.underline) xml = xml.replace(/<hh:underline type="NONE"/, '<hh:underline type="BOTTOM"');
    if (v.mono) xml = xml.replace(/<hh:fontRef [^>]*\/>/, `<hh:fontRef hangul="1" latin="1" hanja="1" japanese="1" other="1" symbol="1" user="1"/>`);
    if (v.italic && !xml.includes("<hh:italic/>")) xml = xml.replace(/<hh:(bold\/>|underline )/, (m) => `<hh:italic/>${m}`);
    if (v.bold && !xml.includes("<hh:bold/>")) xml = xml.replace("<hh:underline ", "<hh:bold/><hh:underline ");
    this.extraChars.push(xml);
    this.charCache.set(key, id);
    return id;
  }

  /** 스타일의 문단 모양을 바탕으로 들여쓰기·간격만 바꾼 문단 모양을 만든다. */
  paraVariant(base: number, o: { left?: number; indent?: number; prev?: number; next?: number; keepNext?: boolean; align?: string; borderFill?: number; outline?: number }): number {
    const key = `${base}|${JSON.stringify(o)}`;
    const hit = this.paraCache.get(key);
    if (hit !== undefined) return hit;
    const src = new RegExp(`<hh:paraPr id="${base}"[\\s\\S]*?</hh:paraPr>`).exec(this.header)![0];
    const align = o.align ?? /<hh:align horizontal="(\w+)"/.exec(src)![1];
    const line = /<hh:lineSpacing type="PERCENT" value="(\d+)"/.exec(src)?.[1] ?? "160";
    const id = this.paraCount + this.extraParas.length;
    this.extraParas.push(
      `<hh:paraPr id="${id}" tabPrIDRef="0" condense="0" fontLineHeight="0" snapToGrid="0" suppressLineNumbers="0" checked="0">` +
        `<hh:align horizontal="${align}" vertical="BASELINE"/><hh:heading type="${o.outline === undefined ? "NONE" : "OUTLINE"}" idRef="0" level="${o.outline ?? 0}"/>` +
        `<hh:breakSetting breakLatinWord="KEEP_WORD" breakNonLatinWord="KEEP_WORD" widowOrphan="0" keepWithNext="${o.keepNext ? 1 : 0}" keepLines="0" pageBreakBefore="0" lineWrap="BREAK"/>` +
        `<hh:autoSpacing eAsianEng="0" eAsianNum="0"/>` +
        `<hh:margin><hc:intent value="${o.indent ?? 0}" unit="HWPUNIT"/><hc:left value="${o.left ?? 0}" unit="HWPUNIT"/><hc:right value="0" unit="HWPUNIT"/><hc:prev value="${o.prev ?? 0}" unit="HWPUNIT"/><hc:next value="${o.next ?? 0}" unit="HWPUNIT"/></hh:margin>` +
        `<hh:lineSpacing type="PERCENT" value="${line}" unit="HWPUNIT"/>` +
        `<hh:border borderFillIDRef="${o.borderFill ?? 1}" offsetLeft="0" offsetRight="0" offsetTop="${o.borderFill ? 141 : 0}" offsetBottom="${o.borderFill ? 141 : 0}" connect="0" ignoreMargin="0"/></hh:paraPr>`
    );
    this.paraCache.set(key, id);
    return id;
  }

  headerXml(sectionCount: number): string {
    const grow = (xml: string, tag: string, count: number, extra: string[]) =>
      extra.length === 0
        ? xml
        : xml.replace(new RegExp(`<hh:${tag} itemCnt="\\d+">`), `<hh:${tag} itemCnt="${count + extra.length}">`).replace(`</hh:${tag}>`, `${extra.join("")}</hh:${tag}>`);
    let xml = this.header.replace(/secCnt="\d+"/, `secCnt="${sectionCount}"`);
    xml = grow(xml, "borderFills", this.borderCount, this.extraBorders);
    xml = grow(xml, "charProperties", this.charCount, this.extraChars);
    xml = grow(xml, "paraProperties", this.paraCount, this.extraParas);
    return xml;
  }
}

export interface BinItem {
  id: string;
  file: string;
  mime: string;
  data: Buffer;
}

interface TextRun {
  text: string;
  char: number;
}

class SectionWriter {
  private seq = 1000;
  constructor(
    private styles: Styles,
    private bins: BinItem[]
  ) {}
  nextId = () => ++this.seq;

  /** 이름 붙은 스타일로 문단 하나. runs를 생략하면 text를 스타일 기본 글자 모양으로 쓴다. */
  p(styleName: StyleName, runs: TextRun[] | string, opts: { pageBreak?: boolean; para?: number; extra?: string } = {}): string {
    const st = this.styles.style(styleName);
    const list = typeof runs === "string" ? [{ text: runs, char: st.char }] : runs;
    const body = list.map((r) => `<hp:run charPrIDRef="${r.char}"><hp:t>${esc(r.text)}</hp:t></hp:run>`).join("") || `<hp:run charPrIDRef="${st.char}"><hp:t></hp:t></hp:run>`;
    return `<hp:p id="${this.nextId()}" paraPrIDRef="${opts.para ?? st.para}" styleIDRef="${st.id}" pageBreak="${opts.pageBreak ? 1 : 0}" columnBreak="0" merged="0">${opts.extra ?? ""}${body}</hp:p>`;
  }

  runs(styleName: StyleName, rs: Run[], marker?: string): TextRun[] {
    const base = this.styles.style(styleName).char;
    const out = rs.map((r) => ({ text: r.text, char: this.styles.charVariant(base, { bold: r.bold, italic: r.italic, mono: r.mono }) }));
    return marker ? [{ text: `${marker} `, char: base }, ...out] : out;
  }

  /** 서식 규정: 표 바깥선과 제목란 구분선은 굵은선(0.4mm), 나머지는 기본선(0.12mm) */
  private cellBorderAt(row: number, col: number, rows: number, cols: number, head: boolean): number {
    return this.styles.addBorder(
      { l: col === 0 ? "thick" : "thin", r: col === cols - 1 ? "thick" : "thin", t: row === 0 ? "thick" : "thin", b: row === rows - 1 || head ? "thick" : "thin" },
      head ? "#E7EBF0" : null
    );
  }

  /** 표·그림에 붙는 캡션(샘플 서식과 같은 hp:caption). 표는 위, 그림은 아래. 번호는 한글의 자동 번호라 표·그림 차례로 모을 수 있다. */
  caption(side: "TOP" | "BOTTOM", kind: "표" | "그림", no: number, title: string, objectWidth: number): string {
    const st = this.styles.style(STYLE.caption);
    const autoNum = `<hp:ctrl><hp:autoNum num="${no}" numType="${kind === "표" ? "TABLE" : "PICTURE"}"><hp:autoNumFormat type="DIGIT" userChar="" prefixChar="" suffixChar="" supscript="0"/></hp:autoNum></hp:ctrl>`;
    const p =
      `<hp:p id="${this.nextId()}" paraPrIDRef="${st.para}" styleIDRef="${st.id}" pageBreak="0" columnBreak="0" merged="0">` +
      `<hp:run charPrIDRef="${st.char}"><hp:t>${kind} </hp:t>${autoNum}<hp:t>${title ? `. ${esc(title)}` : ""}</hp:t></hp:run></hp:p>`;
    return (
      `<hp:caption side="${side}" fullSz="0" width="8504" gap="850" lastWidth="${objectWidth}">` +
      `<hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="TOP" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">${p}</hp:subList></hp:caption>`
    );
  }

  /** 칸 너비는 본문 폭(TEXT_W)을 내용 길이에 비례해 나눈다(columnShares). 캡션이 없는 표는 표 번호를 세지 않는다. */
  table(columns: string[], rows: string[][], caption?: Cap): string {
    const colW = columnShares(columns, rows).map((f) => Math.floor(TEXT_W * f));
    const n = colW.length;
    const all = [...(columns.length ? [columns] : []), ...rows];
    const rowH = 1800;
    const trs = all
      .map((r, ri) => {
        const head = columns.length > 0 && ri === 0;
        const cells = Array.from({ length: n }, (_, ci) => {
          const ps = String(r[ci] ?? "")
            .split("\n")
            .map((t) => this.p(head ? STYLE.cellHead : STYLE.cellText, t))
            .join("");
          return (
            `<hp:tc name="" header="${head ? 1 : 0}" hasMargin="0" protect="0" editable="0" dirty="0" borderFillIDRef="${this.cellBorderAt(ri, ci, all.length, n, head)}">` +
            `<hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="CENTER" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">${ps}</hp:subList>` +
            `<hp:cellAddr colAddr="${ci}" rowAddr="${ri}"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="${colW[ci]}" height="${rowH}"/><hp:cellMargin left="283" right="283" top="141" bottom="141"/></hp:tc>`
          );
        }).join("");
        return `<hp:tr>${cells}</hp:tr>`;
      })
      .join("");
    const width = colW.reduce((a, b) => a + b, 0);
    return (
      `<hp:run charPrIDRef="0"><hp:tbl id="${this.nextId()}" zOrder="0" numberingType="${caption ? "TABLE" : "NONE"}" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" pageBreak="CELL" repeatHeader="${columns.length ? 1 : 0}" rowCnt="${all.length}" colCnt="${n}" cellSpacing="0" borderFillIDRef="${this.styles.cellBorder}" noAdjust="0">` +
      `<hp:sz width="${width}" widthRelTo="ABSOLUTE" height="${rowH * all.length}" heightRelTo="ABSOLUTE" protect="0"/>` +
      `<hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="PARA" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/>` +
      `<hp:outMargin left="0" right="0" top="0" bottom="0"/>${caption ? this.caption("TOP", "표", caption.no, caption.title, width) : ""}<hp:inMargin left="283" right="283" top="141" bottom="141"/>${trs}</hp:tbl></hp:run>`
    );
  }

  /** 표를 담는 문단(글자처럼 취급) */
  tableParagraph(columns: string[], rows: string[][], caption?: Cap): string {
    const st = this.styles.style(STYLE.body);
    return `<hp:p id="${this.nextId()}" paraPrIDRef="${this.styles.paraVariant(st.para, { align: "LEFT" })}" styleIDRef="${st.id}" pageBreak="0" columnBreak="0" merged="0">${this.table(columns, rows, caption)}</hp:p>`;
  }

  /** 그림은 원래 비율로 maxW×maxH 안에 줄여 넣는다. 캡션이 없는 그림(표지 그림)은 그림 번호를 세지 않는다. */
  picture(image: ExportImage, maxW = MAX_IMG_W, maxH = MAX_IMG_H, caption?: Cap): string {
    const data = image.ext === "jpg" ? image.jpg : image.png;
    const id = `adgimg${this.bins.length + 1}`;
    const mime = image.ext === "jpg" ? "image/jpeg" : `image/${image.ext}`;
    this.bins.push({ id, file: `BinData/${id}.${image.ext}`, mime, data });
    const scale = Math.min(1, maxW / (image.width * HWP_PER_PX), maxH / (image.height * HWP_PER_PX));
    const w = Math.max(100, Math.round(image.width * HWP_PER_PX * scale));
    const h = Math.max(100, Math.round(image.height * HWP_PER_PX * scale));
    const org = { w: image.width * HWP_PER_PX, h: image.height * HWP_PER_PX };
    const matrix = `<hc:transMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/><hc:scaMatrix e1="${(w / org.w).toFixed(6)}" e2="0" e3="0" e4="0" e5="${(h / org.h).toFixed(6)}" e6="0"/><hc:rotMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/>`;
    return (
      `<hp:run charPrIDRef="0"><hp:pic id="${this.nextId()}" zOrder="0" numberingType="${caption ? "PICTURE" : "NONE"}" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" href="" groupLevel="0" instid="${this.nextId()}" reverse="0">` +
      `<hp:offset x="0" y="0"/><hp:orgSz width="${org.w}" height="${org.h}"/><hp:curSz width="${w}" height="${h}"/><hp:flip horizontal="0" vertical="0"/>` +
      `<hp:rotationInfo angle="0" centerX="${Math.round(w / 2)}" centerY="${Math.round(h / 2)}" rotateimage="1"/><hp:renderingInfo>${matrix}</hp:renderingInfo>` +
      `<hp:imgRect><hc:pt0 x="0" y="0"/><hc:pt1 x="${org.w}" y="0"/><hc:pt2 x="${org.w}" y="${org.h}"/><hc:pt3 x="0" y="${org.h}"/></hp:imgRect>` +
      `<hp:imgClip left="0" right="${org.w}" top="0" bottom="${org.h}"/><hp:inMargin left="0" right="0" top="0" bottom="0"/><hp:imgDim dimwidth="${org.w}" dimheight="${org.h}"/>` +
      `<hc:img binaryItemIDRef="${id}" bright="0" contrast="0" effect="REAL_PIC" alpha="0"/><hp:effects/>` +
      `<hp:sz width="${w}" widthRelTo="ABSOLUTE" height="${h}" heightRelTo="ABSOLUTE" protect="0"/>` +
      `<hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="PARA" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/>` +
      `<hp:outMargin left="0" right="0" top="0" bottom="0"/>${caption ? this.caption("BOTTOM", "그림", caption.no, caption.title, w) : ""}</hp:pic></hp:run>`
    );
  }

  pictureParagraph(image: ExportImage, caption?: Cap): string {
    const st = this.styles.style(STYLE.caption);
    return `<hp:p id="${this.nextId()}" paraPrIDRef="${st.para}" styleIDRef="${st.id}" pageBreak="0" columnBreak="0" merged="0">${this.picture(image, MAX_IMG_W, MAX_IMG_H, caption)}</hp:p>`;
  }

  block(b: DocBlock): string {
    const bodyPara = this.styles.style(STYLE.body).para;
    switch (b.kind) {
      case "para": {
        // 서식 규정: 항목 제목 다음의 본문은 제목 글자 위치만큼 들여쓰고, 목록 항목은 기호 너비만큼 내어쓴다.
        const para = this.styles.paraVariant(bodyPara, b.depth > 0 ? { left: 1200 * b.depth + 900, indent: -900 } : {});
        return this.p(STYLE.body, this.runs(STYLE.body, b.runs, b.marker), { para });
      }
      case "note":
        return this.p(STYLE.body, [{ text: b.text, char: this.styles.charVariant(this.styles.style(STYLE.body).char, { mono: true, color: "#666666" }) }]);
      case "table":
        // 표 번호·제목은 표 위 가운데, 그림 번호·제목은 그림 아래 가운데(서식 규정).
        return this.tableParagraph(b.columns, b.rows, { no: b.capNo, title: b.capTitle }) + this.p(STYLE.body, "");
      case "image":
        return this.pictureParagraph(b.image, { no: b.capNo, title: b.capTitle }) + this.p(STYLE.body, "");
    }
  }
}

export async function buildHwpx(doc: ExportDoc): Promise<Buffer> {
  const tpl = loadHwpxTemplate(doc.meta.code, { nameKr: doc.meta.nameKr }, doc.meta.manualVersion);
  if (!tpl) throw new Error(`${doc.meta.code} 문서의 한글 서식 조각이 없습니다.`);
  const styles = new Styles(tpl.header);
  const bins: BinItem[] = [];
  const w = new SectionWriter(styles, bins);
  const blank = (n = 1) => w.p(STYLE.body, "").repeat(n);

  // 앞부분(표지·경고·이력서·목차)은 샘플 서식 조각을 그대로 쓰고 자리표시자만 채운다.
  const m = doc.meta;
  const ctx: TemplateContext = {
    system: doc.cover.system,
    device: doc.cover.device,
    nameKr: m.nameKr,
    nameEn: m.nameEn,
    versionNo: m.versionNo,
    vShort: m.vShort,
    code: m.code,
    firstDate: m.firstDate,
    revisionDate: m.revisionDate,
    publishDate: m.publishDate,
    org: doc.cover.org,
  };
  const cover = doc.cover.image;
  const filled = fillTemplate(tpl, doc, ctx, new Set(m.enabledCodes), (maxW, maxH) => (cover ? w.picture(cover, maxW, maxH) : null));

  // 본문: 샘플의 스타일로 만든다. 1단계 항목이 바뀔 때는 쪽을 넘기고, 2단계 항목이 바뀔 때는 두 행을 띄운다(별첨1-2 규정).
  let body = "";
  doc.chapters.forEach((chapter, ci) => {
    let prevHadContent = true;
    chapter.sections.forEach((s, i) => {
      if (i > 0 && prevHadContent) body += blank(s.level <= 2 ? 2 : 1);
      body += w.p(STYLE.heading, s.title.startsWith(s.no) ? s.title : `${s.no} ${s.title}`, { pageBreak: i === 0 && ci > 0, para: styles.paraVariant(styles.style(STYLE.heading).para, { keepNext: true, outline: Math.min(s.level, 7) - 1 }) });
      for (const b of s.blocks) body += w.block(b);
      prevHadContent = s.blocks.length > 0;
    });
  });
  // 본문 첫 문단에 쪽 설정·머리말·꼬리말·쪽번호를 얹는다.
  // 장절 제목은 개요 수준 문단이므로 한글의 "차례 만들기"·탐색창에서 그대로 쓸 수 있다.
  const leadRun = filled.bodyLeadRun.replace(/outlineShapeIDRef="\d+"/, `outlineShapeIDRef="${styles.outlineId}"`);
  body = body.replace(/^(<hp:p [^>]*>)/, `$1${leadRun}`);

  const sections = [...filled.frontSections.map((x) => x.replace(/^<hs:sec [^>]*>|<\/hs:sec>$/g, "")), body];
  tpl.bins.forEach((b) => bins.push({ id: b.id, file: `BinData/${b.file}`, mime: b.mime, data: b.data }));
  return packHwpx({ title: doc.title, nsDecl: filled.nsDecl, header: styles.headerXml(sections.length), sections, bins });
}

/** HWPX 묶음(zip)을 만든다. sections는 구역마다 <hs:sec> 안쪽 XML이다. */
export async function packHwpx(pkg: { title: string; nsDecl: string; header: string; sections: string[]; bins: BinItem[] }): Promise<Buffer> {
  const { title, nsDecl, header, sections, bins } = pkg;
  const sectionXml = (inner: string) => `${XML_DECL}<hs:sec ${nsDecl}>${inner.replace(INVALID_XML_CHARS, "")}</hs:sec>`;
  const zip = new JSZip();
  const put = (name: string, data: string | Buffer, compression: "STORE" | "DEFLATE" = "DEFLATE") => zip.file(name, data, { compression, createFolders: false });
  // mimetype은 첫 항목이며 압축하지 않는다(한글이 형식을 알아보는 표지).
  put("mimetype", "application/hwp+zip", "STORE");
  put("version.xml", `${XML_DECL}<hv:HCFVersion xmlns:hv="http://www.hancom.co.kr/hwpml/2011/version" tagetApplication="WORDPROCESSOR" major="5" minor="1" micro="0" buildNumber="0" os="1" xmlVersion="1.4" application="AutoDocsGen" appVersion="1.0"/>`);
  put("settings.xml", `${XML_DECL}<ha:HWPApplicationSetting ${nsAttrs(["ha"])}><ha:CaretPosition listIDRef="0" paraIDRef="0" pos="0"/></ha:HWPApplicationSetting>`);
  put("META-INF/container.xml", `${XML_DECL}<ocf:container ${nsAttrs(["ocf"])} xmlns:hpf="http://www.hancom.co.kr/schema/2011/hpf"><ocf:rootfiles><ocf:rootfile full-path="Contents/content.hpf" media-type="application/hwpml-package+xml"/></ocf:rootfiles></ocf:container>`);
  put("META-INF/manifest.xml", `${XML_DECL}<odf:manifest ${nsAttrs(["odf"])}/>`);

  const items = [
    `<opf:item id="header" href="Contents/header.xml" media-type="application/xml"/>`,
    ...sections.map((_, i) => `<opf:item id="section${i}" href="Contents/section${i}.xml" media-type="application/xml"/>`),
    `<opf:item id="settings" href="settings.xml" media-type="application/xml"/>`,
    ...bins.map((b) => `<opf:item id="${b.id}" href="${b.file}" media-type="${b.mime}" isEmbeded="1"/>`),
  ].join("");
  put(
    "Contents/content.hpf",
    `${XML_DECL}<opf:package ${nsAttrs(["ha", "hp", "hs", "hc", "hh", "hhs", "hm", "opf", "dc"])} version="" unique-identifier="" id="">` +
      `<opf:metadata><opf:title>${esc(title)}</opf:title><opf:language>ko</opf:language><opf:meta name="creator" content="text">AutoDocsGen</opf:meta></opf:metadata>` +
      `<opf:manifest>${items}</opf:manifest><opf:spine><opf:itemref idref="header" linear="yes"/>${sections.map((_, i) => `<opf:itemref idref="section${i}" linear="yes"/>`).join("")}</opf:spine></opf:package>`
  );
  put("Contents/header.xml", header);
  sections.forEach((inner, i) => put(`Contents/section${i}.xml`, sectionXml(inner)));
  for (const b of bins) put(b.file, b.data, "STORE");
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
