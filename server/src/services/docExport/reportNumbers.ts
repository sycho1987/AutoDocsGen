import type { DocBlock, ExportDoc, ExportSection } from "./model";

// 일반보고서의 장절 번호(Ⅰ. → 1. → 가. → 1) → 가) → (1) → (가))와 본문 속 번호 바꾸기.
// 번호는 한글이 개요 문단에 자동으로 붙이므로, 여기서는 같은 규칙으로 세어 차례와 본문의 참조에 쓴다.

const ROMAN: [number, string][] = [[10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
export function roman(n: number): string {
  let out = "";
  for (const [v, s] of ROMAN) while (n >= v) { out += s; n -= v; }
  return out;
}

const INITIALS = [0, 2, 3, 5, 6, 7, 9, 11, 12, 14, 15, 16, 17, 18]; // 가나다라마바사아자차카타파하
const VOWELS = [0, 4, 8, 13, 18, 20]; // 하 다음은 거, 너, 더 … (공문서의 항목 기호와 같다)
export function syllable(n: number): string {
  const i = (n - 1) % 14;
  const v = Math.min(VOWELS.length - 1, Math.floor((n - 1) / 14));
  return String.fromCharCode(0xac00 + (INITIALS[i] * 21 + VOWELS[v]) * 28);
}

const PLAIN = [roman, String, syllable, String, syllable, String, syllable];
const SHOWN = [(s: string) => `${s}.`, (s: string) => `${s}.`, (s: string) => `${s}.`, (s: string) => `${s})`, (s: string) => `${s})`, (s: string) => `(${s})`, (s: string) => `(${s})`];

export interface ReportHeading {
  /** 개요 수준 1~7. 부록은 0(번호를 붙이지 않는다) */
  level: number;
  /** 제목 앞에 보이는 번호: "I.", "1.", "가.", "1)" … */
  shown: string;
  /** 본문에서 가리킬 때의 번호: "III.2.나" */
  ref: string;
  title: string;
}

export const isAppendix = (no: string): boolean => no.startsWith("부록");

/** 제목 앞에 이미 적힌 장절번호를 뗀다 */
const bareTitle = (s: ExportSection): string => {
  const rest = s.title.startsWith(s.no) ? s.title.slice(s.no.length) : null;
  // "3.2GHz 대역"처럼 글자가 바로 이어지면 번호가 아니다
  const sep = rest === null ? null : /^(?:\.(?!\d)\s*|\s+|$)/.exec(rest);
  return sep ? rest!.slice(sep[0].length) : s.title;
};

export function reportHeadings(doc: Pick<ExportDoc, "chapters">): Map<string, ReportHeading> {
  const out = new Map<string, ReportHeading>();
  const count = Array<number>(8).fill(0);
  for (const s of doc.chapters.flatMap((c) => c.sections)) {
    if (isAppendix(s.no)) {
      const title = bareTitle(s);
      out.set(s.no, { level: 0, shown: "", ref: s.no, title: title ? `${s.no}. ${title}` : s.no });
      continue;
    }
    // 상위 절이 빠진 절(3 다음에 3.1.1)은 있는 상위 절의 바로 아래로 둔다. 그대로 두면 한글이 빠진 단계를 0으로 센다.
    let up = s.no;
    while (up.includes(".") && !out.has((up = up.slice(0, up.lastIndexOf("."))))) continue;
    const level = Math.min(7, (out.get(up)?.level ?? 0) + 1);
    count[level]++;
    count.fill(0, level + 1);
    const marks = Array.from({ length: level }, (_, i) => PLAIN[i](count[i + 1]));
    out.set(s.no, { level, shown: SHOWN[level - 1](marks[level - 1]), ref: marks.join("."), title: bareTitle(s) });
  }
  return out;
}

// 자릿수와 단계를 제한한다: 긴 숫자열을 넣어도 되짚기로 서버가 멈추지 않는다.
const NO = String.raw`\d{1,3}(?:\.\d{1,3}){0,8}`;
const END = String.raw`(?!\.?\d|[A-Za-z_])`;
// "본 문서의 3.3, 3.4와 4.2" — 이 문서를 가리키는 것이 글에 적혀 있는 경우만 바꾼다.
// 단계가 하나뿐인 번호는 "3가지"·"1부" 같은 수량일 수 있어 장·절·항이 붙은 것만(나열이면 끝에 붙은 것도) 본다. "원본 문서"는 다른 문서다.
const UNIT = String.raw`(?:장|절(?!차)|항(?!목))`;
const SEP = String.raw`\s*(?:,|·|및|와|과|~)\s*`;
const DOTTED = String.raw`\d{1,3}(?:\.\d{1,3}){1,8}`;
const COUNTED = String.raw`(?!\s?(?:%|종|개|가지|배|차|부(?!터)))`;
const ITEM = String.raw`(?:${DOTTED}${END}(?:\s?${UNIT}|${COUNTED})|\d{1,3}(?:\s?${UNIT}|(?=(?:${SEP}${NO}){1,9}\s?${UNIT})))`;
const OWN = new RegExp(String.raw`((?<![가-힣A-Za-z])(?:본|이)\s?문서의?\s*(?:제\s?)?)(${ITEM}(?:${SEP}${ITEM})*)`, "g");

export interface RefChange {
  from: string;
  to: string;
}

/** 이 문서를 가리키는 것이 분명한 번호만 새 번호로 바꾼다. */
export function convertRefs(text: string, headings: Map<string, ReportHeading>, onChange?: (c: RefChange) => void): string {
  return text.replace(OWN, (whole, lead: string, list: string) => {
    const nos = list.match(new RegExp(NO, "g")) ?? [];
    // 하나라도 이 문서에 없는 번호면 장절이 아닐 수 있으므로 통째로 둔다.
    if (!nos.length || !nos.every((n) => headings.has(n))) return whole;
    const to = lead + list.replace(new RegExp(NO, "g"), (n) => headings.get(n)!.ref);
    onChange?.({ from: whole, to });
    return to;
  });
}

// 확인할 것: 이 문서에 있는 여러 단계 번호, "N장"·"N절", "SRS 2.1"처럼 문서 약어 뒤의 번호.
const MAYBE = new RegExp(String.raw`(?<![\d.\-/A-Za-z_(@])(?:([A-Z][A-Za-z]{2,5})\s?)?(${NO})(\s?(?:장|절|항(?!목)))?${END}`, "g");
const DOC_CODE = /^(SDP|SSRS|SSDD|SRS|SDD|IDD|DBDD|ICD|STP|STD|STR|STrP|SIP|SIG|SIR|SVD|SPS|SCS|SUM|SCOM|COM|CPM|OTESP|OTESR)$/;

export interface ReviewItem {
  /** 보고서에서의 번호와 제목 */
  section: string;
  found: string;
  context: string;
}

const around = (text: string, at: number, len: number): string => {
  const a = Math.max(0, at - 30);
  const z = Math.min(text.length, at + len + 30);
  return `${a > 0 ? "…" : ""}${text.slice(a, z).replace(/\s+/g, " ")}${z < text.length ? "…" : ""}`;
};

function maybeRefs(text: string, headings: Map<string, ReportHeading>): { found: string; at: number }[] {
  const own = [...text.matchAll(OWN)].filter((m) => convertRefs(m[0], headings) !== m[0]).map((m) => [m.index, m.index + m[0].length]);
  const out: { found: string; at: number }[] = [];
  for (const m of text.matchAll(MAYBE)) {
    const [found, code, no, unit] = m;
    if (own.some(([a, z]) => m.index >= a && m.index < z)) continue;
    const coded = code !== undefined && DOC_CODE.test(code);
    if (code !== undefined && !coded) continue; // "WCAG 2.1", "Node 22.12"
    if (coded || unit || (no.includes(".") && headings.has(no))) out.push({ found: found.trim(), at: m.index });
  }
  return out;
}

export function blockTexts(b: DocBlock): string[] {
  switch (b.kind) {
    case "para":
      return [b.runs.map((r) => r.text).join("")];
    case "table":
      return [b.capTitle, ...b.columns, ...b.rows.flat()];
    case "image":
      return [b.capTitle];
    case "note":
      return [b.text];
  }
}

export interface ReportCheck {
  /** 자동으로 바꾼 번호 */
  changed: (RefChange & { section: string })[];
  /** 사람이 확인할 번호(그대로 두었다) */
  review: ReviewItem[];
  /** review가 많아 일부만 담았으면 전체 건수 */
  reviewTotal: number;
}

export const MAX_REVIEW = 300;

export function checkReport(doc: Pick<ExportDoc, "chapters">): ReportCheck {
  const headings = reportHeadings(doc);
  const changed: ReportCheck["changed"] = [];
  const review: ReviewItem[] = [];
  let reviewTotal = 0;
  for (const s of doc.chapters.flatMap((c) => c.sections)) {
    const h = headings.get(s.no)!;
    const section = h.level === 0 ? h.title : `${h.ref} ${h.title}`;
    for (const text of s.blocks.flatMap(blockTexts)) {
      convertRefs(text, headings, (c) => changed.push({ ...c, section }));
      for (const r of maybeRefs(text, headings)) {
        reviewTotal++;
        if (review.length < MAX_REVIEW) review.push({ section, found: r.found, context: around(text, r.at, r.found.length) });
      }
    }
  }
  return { changed, review, reviewTotal };
}
