import { DOMParser, XMLSerializer, Document, Element, Node } from "@xmldom/xmldom";
import fs from "fs";
import path from "path";
import { levelOf } from "../../render/format";
import { ExportDoc } from "./model";
import { MANUAL_2022 } from "../manualVersions";

// 기술문서 샘플(별첨1-3~1-16 .hwpx)에서 떼어 둔 앞부분(표지·경고·이력서·목차)과 본문 첫 쪽 설정을 프로젝트 값으로 채운다.
// 조각은 server/scripts/build_hwpx_templates.py 가 만들어 assets/hwpx/<문서코드>/(2024-6호), assets/hwpx/2022/<문서코드>/(2022-6호) 에 둔다. 조각의 서식은 샘플 그대로이고,
// 바뀌는 것은 자리표시자(AAA체계, YYYY.MM.DD, AAASDP …)·서명란·이력서 행·목차 항목·표지 그림과, 표·그림 번호를 세지 않게 하는 표시뿐이다.

const ASSET_ROOT = path.join(__dirname, "..", "..", "..", "assets", "hwpx");
const HP = "hp:";

export interface TemplateBin {
  id: string;
  file: string;
  mime: string;
  data: Buffer;
}

export interface HwpxTemplate {
  header: string;
  /** 앞부분 문단들(최상위) — 목차 자리에 <!--TOC--> 주석이 있다 */
  frontXml: string;
  /** 본문 첫 쪽의 secPr·머리말·꼬리말·쪽번호 컨트롤 */
  leadXml: string;
  /** 수준별 목차 항목 견본 */
  tocXml: string;
  bins: TemplateBin[];
}

const cache = new Map<string, HwpxTemplate | null>();

/**
 * 문서 종류별 조각이 없을 때(개별 서식 파일이 없는 문서) 쓰는 공통 조각. 별첨1-2 "7. 기술문서 작성서식 예"의 표지·경고·이력서·목차 견본에서
 * 뽑았고(assets/hwpx/COMMON, build_hwpx_templates.py), 견본이 SDD라서 문서 이름만 바꿔 쓴다.
 */
const DONOR = { code: "COMMON", nameKr: "소프트웨어설계기술서" };

function readTemplate(...segments: string[]): HwpxTemplate | null {
  const dir = path.join(ASSET_ROOT, ...segments.map((s) => s.replace(/[^A-Za-z0-9]/g, "")));
  try {
    const read = (f: string) => fs.readFileSync(path.join(dir, f), "utf8");
    const meta = JSON.parse(read("meta.json")) as { bins: { id: string; file: string; mime: string }[] };
    return {
      header: read("header.xml"),
      frontXml: read("front.xml"),
      leadXml: read("lead.xml"),
      tocXml: read("toc.xml"),
      bins: meta.bins.map((b) => ({ ...b, data: fs.readFileSync(path.join(dir, "bin", b.file)) })),
    };
  } catch {
    return null;
  }
}

/**
 * 문서 종류의 한글 서식 조각을 읽는다. 개별 서식 파일(.hwpx)이 없는 문서(별첨1-2 표준 목차만 있는 문서)는
 * 별첨1-2의 공통 조각(COMMON)에서 문서 이름만 바꿔 쓴다. 공통 조각도 없으면 null.
 */
export function loadHwpxTemplate(code: string, names?: { nameKr: string }, manualVersion?: string): HwpxTemplate | null {
  // 2022-6호 서식은 assets/hwpx/2022/ 아래에 있다(같은 코드라도 STD는 2022 시험절차서, 2024 통합시험서).
  const sub = manualVersion === MANUAL_2022 ? ["2022"] : [];
  const key = [...sub, code].join("/");
  if (cache.has(key)) return cache.get(key)!;
  let tpl = readTemplate(...sub, code);
  if (!tpl && names) {
    const donor = readTemplate(...sub, DONOR.code) ?? readTemplate(DONOR.code);
    if (donor) {
      const swap = (xml: string) => adaptDonor(xml, names.nameKr);
      const swapText = (xml: string) => xml.split(DONOR.nameKr).join(names.nameKr);
      tpl = { ...donor, header: swapText(donor.header), frontXml: swap(donor.frontXml), leadXml: swap(donor.leadXml), tocXml: swapText(donor.tocXml) };
    }
  }
  cache.set(key, tpl);
  return tpl;
}

/** 공통 견본에만 있는 작성 안내(표지의 말풍선·주석, 머리말의 "해당 장절 번호 제목") */
const DONOR_GUIDE = /국방규격서 작성관리기관명|해당 장절 번호 제목|작성자 및 검토자1는/;

/** 공통 견본을 이 문서의 것으로 바꾼다: 문서 이름(글자 서식이 달라 둘로 나뉜 것도)을 바꾸고 작성 안내를 지운다. */
function adaptDonor(xml: string, nameKr: string): string {
  const doc = parse(xml);
  const root = rootOf(doc);
  for (const rect of descendants(root, HP + "rect")) {
    if (DONOR_GUIDE.test(descendants(rect, HP + "p").map(textOf).join(""))) rect.parentNode?.removeChild(rect);
  }
  for (const p of allParagraphs(root)) {
    const text = textOf(p);
    if (/^\s*(\* 규격화시|<\s*장비형상 표시\s*>)/.test(text)) setText(p, ""); // 그림 칸은 비워 두어야 개념도가 들어간다
    if (!text.includes(DONOR.nameKr)) continue;
    const nodes = ownTextNodes(p);
    if (nodes.some((n) => (n.nodeValue ?? "").includes(DONOR.nameKr))) {
      for (const n of nodes) n.nodeValue = (n.nodeValue ?? "").split(DONOR.nameKr).join(nameKr);
    } else {
      // 표지 제목은 "소"와 "프트웨어설계기술서"로 나뉘어 있다: 제목의 글자 서식을 가진 뒤쪽에 모은다.
      nodes.forEach((n, i) => (n.nodeValue = i === nodes.length - 1 ? text.split(DONOR.nameKr).join(nameKr) : ""));
    }
  }
  return serialize(doc);
}

// ───────────────────────────── DOM 도우미 ─────────────────────────────

type El = Element;
type Nd = Node;

const parse = (xml: string): Document => new DOMParser().parseFromString(xml, "text/xml");
const serialize = (n: Nd): string => new XMLSerializer().serializeToString(n);
const rootOf = (d: Document): Element => {
  if (!d.documentElement) throw new Error("빈 XML");
  return d.documentElement;
};
const isEl = (n: Nd | null): n is El => !!n && n.nodeType === 1;

function childEls(el: El, tag?: string): El[] {
  const out: El[] = [];
  for (let n = el.firstChild; n; n = n.nextSibling) if (isEl(n) && (!tag || n.nodeName === tag)) out.push(n);
  return out;
}

function descendants(el: El, tag: string): El[] {
  return Array.from(el.getElementsByTagName(tag));
}

/** 문단 자신의 글자 노드들(표·머리말 등 안쪽 문단의 것은 제외) */
function ownTextNodes(p: El): Nd[] {
  const out: Nd[] = [];
  for (const run of childEls(p, HP + "run")) {
    for (const t of childEls(run, HP + "t")) {
      for (let n = t.firstChild; n; n = n.nextSibling) if (n.nodeType === 3) out.push(n);
    }
  }
  return out;
}

const textOf = (p: El): string => ownTextNodes(p).map((n) => n.nodeValue ?? "").join("");

/** 문단의 글자를 바꾼다. 서식(run) 구분을 살릴 수 있으면 노드별로, 아니면 첫 노드에 몰아 넣는다. */
function rewrite(p: El, fn: (text: string) => string): boolean {
  const nodes = ownTextNodes(p);
  const before = nodes.map((n) => n.nodeValue ?? "");
  const whole = before.join("");
  const next = fn(whole);
  if (next === whole) return false;
  const perNode = before.map(fn);
  if (perNode.join("") === next) {
    nodes.forEach((n, i) => (n.nodeValue = perNode[i]));
  } else if (nodes.length) {
    nodes.forEach((n, i) => (n.nodeValue = i === 0 ? next : ""));
  } else {
    setText(p, next);
  }
  return true;
}

/** 문단의 글자를 통째로 바꾼다(첫 글자 노드에 넣고 나머지는 비운다). 글자 노드가 없으면 만든다. */
function setText(p: El, text: string): void {
  const nodes = ownTextNodes(p);
  if (nodes.length) {
    nodes.forEach((n, i) => (n.nodeValue = i === 0 ? text : ""));
    return;
  }
  const doc = p.ownerDocument!;
  let run = childEls(p, HP + "run")[0];
  if (!run) {
    run = doc.createElement(HP + "run");
    run.setAttribute("charPrIDRef", "0");
    p.appendChild(run);
  }
  let t = childEls(run, HP + "t")[0];
  if (!t) {
    t = doc.createElement(HP + "t");
    run.appendChild(t);
  }
  t.appendChild(doc.createTextNode(text));
}

function allParagraphs(root: El): El[] {
  return descendants(root, HP + "p");
}

/**
 * 서식 조각의 표·그림·선이 표·그림 번호를 세지 않게 한다.
 * 한글은 캡션이 없어도 번호 종류(numberingType)가 있는 개체를 표·그림 번호에 세므로, 그대로 두면 표지·경고·이력서의 표와 표지 그림이
 * 표 차례·그림 차례에 "표 1"·"그림 1"로 끼어들거나(SRS·SDD 서식은 본문 첫머리에서 번호를 1로 되돌린다) 본문 번호가 밀린다.
 */
function stopNumbering(root: El): void {
  for (const el of descendants(root, "*")) if (el.getAttribute("numberingType")) el.setAttribute("numberingType", "NONE");
}

function fragment(doc: Document, xml: string, nsDecl: string): El[] {
  const wrapper = new DOMParser().parseFromString(`<w ${nsDecl}>${xml}</w>`, "text/xml");
  return childEls(rootOf(wrapper)).map((e) => doc.importNode(e, true) as El);
}

// ───────────────────────────── 채우기 ─────────────────────────────

// 2022-6호 서식에는 STP·STR가 있고, SIG 견본의 문서번호는 FIG로 적혀 있다.
const CODES = "SDP|SRS|SDD|IDD|DBDD|STP|STD|STR|SIP|SIG|FIG|SVD|SPS|SCS";

function rootNs(xml: string): string {
  const m = /^<[^>]*?(xmlns:[^>]*?)\/?>/.exec(xml.replace(/^<\?xml[^>]*\?>\s*/, ""));
  return m ? m[1].replace(/\s*\/$/, "") : "";
}

export interface TemplateContext {
  system: string;
  /** 표지의 장비명·구성품명 칸(CSCI별 문서면 CSCI 이름) */
  device?: string;
  nameKr: string;
  nameEn: string;
  versionNo: string;
  vShort: string;
  code: string;
  firstDate: string;
  revisionDate: string;
  publishDate: string;
  org: string;
}

/** 자리표시자 → 프로젝트 값. 문단 하나의 글자를 받아 새 글자를 돌려준다. 값은 함수로 넣는다(값에 든 `$&`·`$1`이 치환 문법으로 해석되지 않게). */
export function replacePlaceholders(text: string, c: TemplateContext): string {
  let t = text;
  // 견본 문서번호 뒤의 빈칸은 꼬리말에서 쪽 번호 자리를 맞추는 것이라(IDD "89050000IDD      - 1 -"), 번호 길이가 달라져도 전체 길이를 지킨다.
  t = t.replace(new RegExp(`(?:AAA|\\d{8})(?:${CODES})\\b( *)`, "g"), (m: string, ws: string) =>
    ws ? c.code + " ".repeat(Math.max(1, m.length - c.code.length)) : c.code
  );
  // 체계명(+모델번호) 뒤에 문서 이름이 오면 한 칸 띄운다(견본은 "AAA체계 AAC-601K 소프트웨어…", 공통 양식은 "AAA체계(AAC-601K)소프트웨어…").
  t = t.replace(/AAA체계(\s*\(\s*AAC-601K\s*\)|\s+AAC-601K)?([ \t]*)(?=(\S?))/g, (_m, model: string | undefined, ws: string, next: string) =>
    next && (model || ws) ? `${c.system} ` : c.system + ws
  );
  t = t.replace("적용 장비명 또는 구성품명 기록(CSCI별)", () => c.device ?? c.system);
  t = t.replace("장비명 또는 구성품명", () => c.system);
  t = t.replace("소프트웨어 기술문서명(DID 영문약칭)", () => `${c.nameKr}(${c.vShort})`);
  t = t.replace(/\(v\d+(?:\.\d+)*\)/g, () => `(${c.vShort})`);
  t = t.replace(/\(Ver\s*[\dx]+(?:\.[\dx]+)*\)/g, () => `(${c.versionNo})`);
  t = t.replace(/^\s*\([A-Za-z][A-Za-z ,\-:&]*\)\s*$/, () => `(${c.nameEn})`);
  t = t.replace(/(제정일자\s*:\s*)YYYY\.MM\.DD/, (_m, a: string) => a + c.firstDate);
  t = t.replace(/(개정일자\s*:\s*)YYYY\.MM\.DD/, (_m, a: string) => a + c.revisionDate);
  t = t.replace(/^(\s*)YYYY\.MM\.DD(\s*)$/, (_m, a: string, b: string) => a + c.publishDate + b);
  t = t.replace(/방\s*위\s*사\s*업\s*청\s*\d*\s*팀?/, () => c.org);
  return t;
}

const SIGNER_ROLE = /^\s*(작성자|검토자|승인자)\s*(\d?)\s*:/;

/** 경고 쪽의 서명란: 역할별로 우리 서명자 줄을 채우고, 남는 견본 줄은 지우며, 모자라면 복제한다. */
function fillSigners(root: El, lines: string[]): void {
  const roleOf = (s: string) => /^\s*(작성자|검토자|승인자)/.exec(s)?.[1] ?? "";
  const ours = new Map<string, string[]>();
  for (const l of lines) {
    const r = roleOf(l);
    ours.set(r, [...(ours.get(r) ?? []), l]);
  }
  for (const list of descendants(root, HP + "subList")) {
    const paras = childEls(list, HP + "p");
    const byRole = new Map<string, El[]>();
    for (const p of paras) {
      const t = textOf(p);
      if (SIGNER_ROLE.test(t)) byRole.set(roleOf(t), [...(byRole.get(roleOf(t)) ?? []), p]);
    }
    for (const [role, samples] of byRole) {
      const want = ours.get(role) ?? [];
      samples.forEach((p, i) => {
        if (i < want.length) {
          setText(p, want[i]);
          return;
        }
        // 남는 견본 줄과, 그 뒤의 빈 줄 하나를 지운다.
        const next = p.nextSibling;
        if (next && isEl(next) && next.nodeName === HP + "p" && !textOf(next).trim()) list.removeChild(next);
        list.removeChild(p);
      });
      const last = samples[Math.min(samples.length, want.length) - 1] ?? samples[0];
      let anchor: Nd = last;
      for (let i = samples.length; i < want.length; i++) {
        const spacerSrc = last.nextSibling && isEl(last.nextSibling) && !textOf(last.nextSibling).trim() ? (last.nextSibling as El) : null;
        const spacer = spacerSrc ? (spacerSrc.cloneNode(true) as El) : null;
        const line = last.cloneNode(true) as El;
        setText(line, want[i]);
        const after = anchor.nextSibling;
        // 마지막 견본 뒤에 [빈 줄, 새 줄]을 덧붙인다.
        if (spacer) anchor.parentNode!.insertBefore(spacer, after);
        anchor.parentNode!.insertBefore(line, spacer ? spacer.nextSibling : after);
        anchor = line;
      }
    }
  }
}

function cellParagraphs(tc: El): El[] {
  const list = childEls(tc, HP + "subList")[0];
  return list ? childEls(list, HP + "p") : [];
}

function setCell(tc: El, text: string): void {
  const ps = cellParagraphs(tc);
  if (!ps.length) return;
  ps.slice(1).forEach((p) => p.parentNode!.removeChild(p));
  setText(ps[0], text);
}

function rowsOf(tbl: El): El[] {
  return childEls(tbl, HP + "tr");
}

/** 제·개정 이력서 표: 견본 행을 지우고 우리 이력으로 채운다(행이 모자라면 마지막 행을 복제). */
function fillHistory(tbl: El, history: string[][]): void {
  const rows = rowsOf(tbl);
  const dataRows = rows.slice(1);
  if (!dataRows.length) return;
  const need = Math.max(history.length, 0);
  let height = 0;
  const addrOf = (tr: El) => childEls(tr, HP + "tc").map((tc) => descendants(tc, HP + "cellAddr")[0]);
  const rowHeight = Number(descendants(dataRows[dataRows.length - 1], HP + "cellSz")[0]?.getAttribute("height") ?? 0);
  for (let i = dataRows.length; i < need; i++) {
    const clone = dataRows[dataRows.length - 1].cloneNode(true) as El;
    const idx = rows.length + (i - dataRows.length);
    for (const a of addrOf(clone)) a?.setAttribute("rowAddr", String(idx));
    tbl.appendChild(clone);
    dataRows.push(clone);
    height += rowHeight;
  }
  dataRows.forEach((tr, i) => {
    const cells = childEls(tr, HP + "tc");
    const values = history[i] ?? ["", "", "", ""];
    cells.forEach((tc, ci) => setCell(tc, values[ci] ?? ""));
  });
  if (height) {
    tbl.setAttribute("rowCnt", String(rowsOf(tbl).length));
    const sz = childEls(tbl, HP + "sz")[0];
    if (sz) sz.setAttribute("height", String(Number(sz.getAttribute("height")) + height));
  }
}

/** 계약요구 자료목록: 이 프로젝트가 작성하는 문서(코드)에 ○ 표시 */
function fillContractList(tbl: El, enabled: Set<string>): void {
  for (const tr of rowsOf(tbl).slice(1)) {
    const cells = childEls(tr, HP + "tc");
    if (cells.length < 3) continue;
    const code = /\(([A-Za-z]+)\)\s*$/.exec(cellParagraphs(cells[1]).map(textOf).join("").trim())?.[1];
    if (!code || !new RegExp(`^(${CODES})$`).test(code)) continue;
    const current = cellParagraphs(cells[2]).map(textOf).join("").trim();
    if (current.startsWith("△")) continue; // 다른 문서에 포함되는 문서는 견본 그대로 둔다
    setCell(cells[2], enabled.has(code) ? "○" : "");
  }
}

// ───────────────────────────── 한글 차례(TABLEOFCONTENTS) 필드 ─────────────────────────────
// 한글이 직접 저장한 문서의 필드 형식을 따른다. dirty="1"이면 한글이 문서를 열 때 차례를 다시 만든다(항목·쪽번호 모두 한글이 계산).
// 안에 들어 있는 항목은 한글이 아닌 프로그램이 볼 때를 위한 사본(쪽번호 제외)이다.
const TOC_FIELD_ID = "628387683"; // 한글이 TABLEOFCONTENTS 필드에 쓰는 고정 값
const HEADING_STYLE = "02_본문_항목제목";
// ContentsMake 비트: 1 제목 차례, 2 표 차례, 4 그림 차례, 8 수식 차례, 16 개요 문단, 32 스타일(한글이 만든 문서·참고 자료에서 확인한 값)
const TOC_KINDS = {
  title: { make: 33, styles: HEADING_STYLE, level: 7 },
  table: { make: 2, styles: "", level: 1 },
  figure: { make: 4, styles: "", level: 1 },
} as const;
type TocKind = keyof typeof TOC_KINDS;

function tocCommand(kind: TocKind): string {
  const k = TOC_KINDS[kind];
  const styles = k.styles ? `${[...k.styles].length + 1}:${k.styles};` : "0:";
  const core = `ContentsMake:uint:${k.make} ContentsStyles:wstring:${styles} ContentsLevel:int:${k.level} ContentsAutoTabRight:int:0 ContentsLeader:int:3 ContentsHyperlink:bool:0`;
  return `TableOfContents:set:${[...core].length + 1}:${core}  `;
}

let fieldSeq = 1714345000;
function tocFieldParagraphs(frontDoc: Document, kind: TocKind, nsDecl: string): { open: El; close: El } {
  const id = String(++fieldSeq);
  const open = `<hp:p id="${++fieldSeq}" paraPrIDRef="0" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="0"><hp:ctrl><hp:fieldBegin id="${id}" type="TABLEOFCONTENTS" name="" editable="1" dirty="1" zorder="-1" fieldid="${TOC_FIELD_ID}" metaTag=""><hp:parameters cnt="2" name=""><hp:integerParam name="Prop">8</hp:integerParam><hp:stringParam name="Command" xml:space="preserve">${tocCommand(kind)}</hp:stringParam></hp:parameters></hp:fieldBegin></hp:ctrl><hp:t/></hp:run></hp:p>`;
  const close = `<hp:p id="${++fieldSeq}" paraPrIDRef="0" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="0"><hp:ctrl><hp:fieldEnd beginIDRef="${id}" fieldid="${TOC_FIELD_ID}"/></hp:ctrl><hp:t/></hp:run></hp:p>`;
  return { open: fragment(frontDoc, open, nsDecl)[0], close: fragment(frontDoc, close, nsDecl)[0] };
}

export interface FilledTemplate {
  /** 섹션 파일마다 한 덩어리(<hs:sec …>…</hs:sec>) */
  frontSections: string[];
  /** 본문 첫 문단에 넣을 run(secPr·머리말·꼬리말·쪽번호) XML */
  bodyLeadRun: string;
  nsDecl: string;
}

export function fillTemplate(
  tpl: HwpxTemplate,
  doc: ExportDoc,
  ctx: TemplateContext,
  enabledCodes: Set<string>,
  pictureXml: (maxW: number, maxH: number) => string | null
): FilledTemplate {
  const frontDoc = parse(tpl.frontXml);
  const root = rootOf(frontDoc);
  const nsDecl = rootNs(tpl.frontXml);

  // 1) 자리표시자
  for (const p of allParagraphs(root)) rewrite(p, (t) => replacePlaceholders(t, ctx));

  // 2) 서명란
  fillSigners(root, doc.signerLines);

  // 3) 표: 이력서, 계약요구 자료목록, 표지 그림 상자
  const tables = descendants(root, HP + "tbl");
  for (const tbl of tables) {
    const first = descendants(tbl, HP + "p").map(textOf).join("|");
    if (/^제·개정\s*일자/.test(first)) fillHistory(tbl, doc.history);
    else if (/^번호\|표준\s*산출물/.test(first)) fillContractList(tbl, enabledCodes);
  }
  const imageBox = tables.find((t) => !descendants(t, HP + "p").some((p) => textOf(p).trim()) && t.getAttribute("rowCnt") === "1" && t.getAttribute("colCnt") === "1");
  if (imageBox) {
    const tc = descendants(imageBox, HP + "tc")[0];
    const sz = descendants(tc, HP + "cellSz")[0];
    const w = Number(sz?.getAttribute("width") ?? 0);
    const h = Number(sz?.getAttribute("height") ?? 0);
    const xml = w && h ? pictureXml(w - 600, h - 600) : null;
    if (tc && xml) {
      const p = cellParagraphs(tc)[0];
      if (p) {
        for (const run of childEls(p, HP + "run")) p.removeChild(run);
        for (const el of fragment(frontDoc, xml, nsDecl)) p.appendChild(el);
        // 개념도는 흔히 가로로 길어 폭에 맞추면 상자 위쪽에 붙는다: 견본이 상자를 채우려고 둔 빈 문단을 지우고 가운데에 둔다(상자 높이는 칸 크기로 정해져 있다).
        for (const extra of cellParagraphs(tc).slice(1)) if (!textOf(extra).trim()) extra.parentNode?.removeChild(extra);
        descendants(tc, HP + "subList")[0]?.setAttribute("vertAlign", "CENTER");
      }
    }
  }

  stopNumbering(root);

  // 4) 목차
  const tocDoc = parse(tpl.tocXml);
  const samples = new Map<number, El>();
  for (const level of Array.from(rootOf(tocDoc).getElementsByTagName("level")) as Element[]) {
    const p = childEls(level, HP + "p")[0];
    if (p) samples.set(Number(level.getAttribute("n")), p);
  }
  const maxLevel = Math.max(...samples.keys());
  const entryFor = (lv: number, label: string): El => {
    const src = samples.get(Math.min(lv, maxLevel)) ?? samples.get([...samples.keys()].filter((k) => k <= lv).pop() ?? 1)!;
    const p = frontDoc.importNode(src, true) as El;
    // 견본의 "제목 …… 쪽번호" 중 제목만 우리 것으로, 쪽번호 칸은 비운다(한글이 열 때 쪽이 정해진다).
    // 견본이 앞 빈칸으로 수준을 들여 쓴 것("  1.1 적용범위")은 그 빈칸을 남긴다.
    const nodes = ownTextNodes(p);
    const indent = /^[ \u3000]*/.exec(nodes[0]?.nodeValue ?? "")![0];
    nodes.forEach((n, i) => (n.nodeValue = i === 0 ? indent + label : ""));
    if (!nodes.length) setText(p, label);
    return p;
  };
  const blocks: El[] = [];
  const addToc = (kind: TocKind, entries: El[]) => {
    const { open, close } = tocFieldParagraphs(frontDoc, kind, nsDecl);
    blocks.push(open, ...entries, close);
  };
  addToc(
    "title",
    doc.toc.map((t) => entryFor(levelOf(t.no), t.title.startsWith(t.no) ? t.title : `${t.no} ${t.title}`))
  );
  // 표 목차·그림 목차: 샘플처럼 "목 차" 제목 문단을 본떠 새 쪽에서 시작한다.
  const titleParaSrc = Array.from(childEls(root, HP + "p")).find((p) => /^목\s*차$/.test(textOf(p).trim()));
  const listBlock = (title: string, kind: TocKind, items: { label: string }[]) => {
    if (!items.length || !titleParaSrc) return;
    const t = titleParaSrc.cloneNode(true) as El;
    setText(t, title);
    t.setAttribute("pageBreak", "1");
    blocks.push(t);
    addToc(kind, items.map((i) => entryFor(1, i.label)));
  };
  listBlock("표  목  차", "table", doc.tables.map((t) => ({ label: `표 ${t.no}${t.title ? `. ${t.title}` : ""}` })));
  listBlock("그 림 목 차", "figure", doc.figures.map((f) => ({ label: `그림 ${f.no}${f.title ? `. ${f.title}` : ""}` })));
  for (let n = root.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 8 && n.nodeValue === "TOC") {
      for (const p of blocks) root.insertBefore(p, n);
      root.removeChild(n);
      break;
    }
  }

  // 5) 섹션 나누기: secPr가 있는 최상위 문단마다 새 섹션
  const sections: El[][] = [];
  for (const p of childEls(root, HP + "p")) {
    if (!sections.length || descendants(p, HP + "secPr").length > 0) sections.push([]);
    sections[sections.length - 1].push(p);
  }
  const wrap = (ps: El[]) => `<hs:sec ${nsDecl}>${ps.map(serialize).join("")}</hs:sec>`;

  // 6) 본문 쪽 설정
  const leadDoc = parse(tpl.leadXml);
  for (const p of allParagraphs(rootOf(leadDoc))) rewrite(p, (t) => replacePlaceholders(t, ctx));
  stopNumbering(rootOf(leadDoc)); // 머리말·꼬리말의 선
  const bodyLeadRun = `<hp:run charPrIDRef="0">${childEls(rootOf(leadDoc)).map(serialize).join("")}</hp:run>`;

  return { frontSections: sections.map(wrap), bodyLeadRun, nsDecl };
}
