import PptxGenJS from "pptxgenjs";
import { VersionData } from "../render/data";
import { measureImage, svgToPng } from "./diagramRender";
import { assetNameOf, readAsset } from "./uploads";

// 문서(확정 버전 또는 작성 중인 내용)를 발표자료 슬라이드로 옮기는 규칙과 .pptx 그리기.
// 검토회의 발표자료(services/reviewSlides.ts)가 쓴다 — 문서별 발표자료 내보내기는 검토회의 쪽으로 옮겼다.
//  - 문서의 절 구조를 그대로 따른다: 장 → 구분 슬라이드, 절의 텍스트 → 요점 슬라이드, 표 → 표 슬라이드(행이 많으면 나눔), 그림·도식 → 그림 슬라이드.
//  - 텍스트 요약은 규칙 기반(문장·목록 항목을 요점으로)이며 LLM을 쓰지 않는다. 결과는 초안이므로 PowerPoint에서 다듬는 것을 전제로 한다.
//  - 계획(planSlides)과 그리기(buildPptx)를 나눠, 계획은 순수 함수로 테스트한다.

export type SlideTheme = "midnight" | "light";
export const SLIDE_THEMES: { id: SlideTheme; label: string }[] = [
  { id: "midnight", label: "미드나이트 (어두운 표지, 개발 느낌)" },
  { id: "light", label: "라이트 (밝고 단순)" },
];

export const MAX_BULLETS_PER_SLIDE = 6;
export const MAX_BULLET_CHARS = 110;
export const MAX_TABLE_ROWS_PER_SLIDE = 8;
export const MAX_TABLE_COLUMNS = 8;
const MAX_CELL_CHARS = 90;

export type SlidePlan =
  | { kind: "title"; title: string; subtitle: string; meta: string[] }
  | { kind: "history"; rows: string[][] }
  | { kind: "agenda"; items: string[] }
  | { kind: "divider"; no: string; title: string }
  | { kind: "bullets"; heading: string; bullets: string[]; cont: boolean }
  | { kind: "table"; heading: string; caption: string; columns: string[]; rows: string[][]; cont: boolean }
  | { kind: "figure"; heading: string; caption: string; svg?: string; assetUrl?: string }
  | { kind: "end"; title: string };

// 양식의 예시 자리표시자: "[내용]", "[CSC-01 명칭]", "{{PROJECT}}". 숫자만 든 대괄호(참고문헌 [1])는 자리표시자가 아니다.
const PLACEHOLDER = /\[[^\]\d][^\]]*\]|\{\{/;
const isPlaceholder = (s: string) => PLACEHOLDER.test(s);
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** Markdown 본문에서 발표용 요점을 뽑는다. 목록 항목과 문장을 한 줄씩, 예시([…])만 있는 줄과 표·코드는 제외. 예시 자리표시자가 남은 줄도 아직 작성 전이므로 제외. */
export function markdownToBullets(markdown: string): string[] {
  const out: string[] = [];
  let inCode = false;
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("```")) {
      inCode = !inCode;
      continue;
    }
    if (inCode || !line || line.startsWith("|") || /^[-=*_]{3,}$/.test(line)) continue;
    const text = line
      .replace(/^#{1,6}\s+/, "")
      .replace(/^([-*+○·•▪◦]|\d+[.)])\s+/, "")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/(\*\*|__|`)/g, "")
      .trim();
    if (!text || isPlaceholder(text)) continue;
    // 한 줄이 길면 문장 단위로 나눈다.
    const sentences = text.length > MAX_BULLET_CHARS ? text.split(/(?<=[.!?。]|다\.)\s+/) : [text];
    for (const s of sentences) if (s.trim() && !isPlaceholder(s)) out.push(clip(s.trim(), MAX_BULLET_CHARS));
  }
  return out;
}

/** 빈 행과 아직 채우지 않은 행(채워진 칸의 절반 이상이 예시 자리표시자)을 뺀다. */
function usableRows(rows: string[][]): string[][] {
  return rows.filter((r) => {
    const filled = r.map((c) => String(c ?? "").trim()).filter(Boolean);
    return filled.length > 0 && filled.filter(isPlaceholder).length * 2 < filled.length;
  });
}

export const chunk = <T>(items: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

/** 버전 번호에는 이미 "Ver"가 붙어 있는 경우가 있다. */
const versionLabel = (no: string) => (/^ver/i.test(no.trim()) ? no.trim() : `Ver ${no}`);

const formatDate = (v: unknown): string => {
  if (!v) return "";
  const d = new Date(v as string);
  return Number.isNaN(d.getTime()) ? String(v) : `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`;
};

/** 문서 버전 데이터 → 슬라이드 계획. 순수 함수. */
/** 표 하나를 슬라이드 크기에 맞게 나눈다(열·칸 글자 수 제한, 행이 많으면 "(계속)"). */
export function tableSlides(heading: string, caption: string, allColumns: string[], allRows: string[][]): SlidePlan[] {
  const keep = Math.min(allColumns.length, MAX_TABLE_COLUMNS);
  const columns = allColumns.slice(0, keep);
  const rows = allRows.map((r) => r.slice(0, keep).map((c) => clip(String(c ?? ""), MAX_CELL_CHARS)));
  const perSlide = keep >= 6 ? MAX_TABLE_ROWS_PER_SLIDE - 2 : MAX_TABLE_ROWS_PER_SLIDE;
  return chunk(rows, perSlide).map((r, i) => ({ kind: "table", heading, caption, columns, rows: r, cont: i > 0 }));
}

/** 문서 본문(작성 중인 내용 포함)의 내용 슬라이드만(표지·이력·목차·끝 없이). 검토회의 발표자료에 문서 요약으로 붙인다. */
export function contentSlides(data: VersionData): SlidePlan[] {
  return planSlides(data).filter((p) => p.kind !== "title" && p.kind !== "history" && p.kind !== "agenda" && p.kind !== "end");
}

export function planSlides(data: VersionData): SlidePlan[] {
  const { version } = data;
  const content: { chapter: string; plan: SlidePlan }[] = [];
  const titleOf = (chapterNo: string, title: string) => `${chapterNo} ${title}`;

  for (const row of data.snapshot) {
    const p = row.payload;
    const chapter = row.chapterNo.split(".")[0];
    const heading = titleOf(row.chapterNo, row.sectionTitle);
    const caption = typeof p.caption === "string" ? p.caption : "";
    if (typeof p.markdown === "string") {
      const bullets = markdownToBullets(p.markdown);
      chunk(bullets, MAX_BULLETS_PER_SLIDE).forEach((b, i) => content.push({ chapter, plan: { kind: "bullets", heading, bullets: b, cont: i > 0 } }));
    } else if (Array.isArray(p.rows)) {
      const allColumns = ((p.columns as unknown[]) ?? []).map(String);
      const keep = Math.min(allColumns.length, MAX_TABLE_COLUMNS);
      const columns = allColumns.slice(0, keep);
      const rows = usableRows((p.rows as unknown[]).filter(Array.isArray) as string[][]).map((r) => r.slice(0, keep).map((c) => clip(String(c ?? ""), MAX_CELL_CHARS)));
      const perSlide = keep >= 6 ? MAX_TABLE_ROWS_PER_SLIDE - 2 : MAX_TABLE_ROWS_PER_SLIDE;
      chunk(rows, perSlide).forEach((r, i) => content.push({ chapter, plan: { kind: "table", heading, caption, columns, rows: r, cont: i > 0 } }));
    } else if (typeof p.svg === "string" && p.svg) {
      content.push({ chapter, plan: { kind: "figure", heading, caption, svg: p.svg } });
    } else if (typeof p.assetUrl === "string") {
      content.push({ chapter, plan: { kind: "figure", heading, caption, assetUrl: p.assetUrl } });
    }
  }

  const chapterTitles = new Map(data.sections.filter((s) => !s.chapterNo.includes(".")).map((s) => [s.chapterNo, s.title]));
  const chaptersWithContent = [...new Set(content.map((c) => c.chapter))];

  const plans: SlidePlan[] = [
    {
      kind: "title",
      title: version.nameKr,
      subtitle: [version.projectName, version.deviceName].filter(Boolean).join(" · "),
      meta: [versionLabel(version.versionNo), formatDate(version.revisionDate), version.managingOrg ?? ""].filter(Boolean),
    },
  ];
  const historyRows = data.history.map((h) => [h.versionNo, formatDate(h.revisionDate), clip(h.changeSummary ?? "", 80)]);
  if (historyRows.length > 0) plans.push({ kind: "history", rows: historyRows.slice(-MAX_TABLE_ROWS_PER_SLIDE) });
  if (chaptersWithContent.length > 1) {
    plans.push({ kind: "agenda", items: chaptersWithContent.map((c) => `${c}. ${chapterTitles.get(c) ?? ""}`.trim()) });
  }
  let last = "";
  for (const c of content) {
    if (c.chapter !== last) {
      last = c.chapter;
      if (chaptersWithContent.length > 1) plans.push({ kind: "divider", no: c.chapter, title: chapterTitles.get(c.chapter) ?? "" });
    }
    plans.push(c.plan);
  }
  plans.push({ kind: "end", title: "감사합니다" });
  return plans;
}

interface Palette {
  titleBg: string; titleText: string; titleSub: string; accent: string; ink: string; muted: string; bg: string;
  headFill: string; headText: string; zebra: string; line: string;
}
const PALETTES: Record<SlideTheme, Palette> = {
  midnight: { titleBg: "0B1220", titleText: "F8FAFC", titleSub: "94A3B8", accent: "38BDF8", ink: "0F172A", muted: "64748B", bg: "FFFFFF", headFill: "0F172A", headText: "F8FAFC", zebra: "F1F5F9", line: "CBD5E1" },
  light: { titleBg: "F8FAFC", titleText: "0F172A", titleSub: "475569", accent: "2563EB", ink: "1E293B", muted: "64748B", bg: "FFFFFF", headFill: "2563EB", headText: "FFFFFF", zebra: "EFF6FF", line: "CBD5E1" },
};
const FONT = "맑은 고딕";
const MONO = "Consolas";
const W = 13.333;
const H = 7.5;

async function figureImage(plan: Extract<SlidePlan, { kind: "figure" }>): Promise<{ data: string; width: number; height: number } | null> {
  try {
    if (plan.svg) {
      const r = await svgToPng(plan.svg);
      return { data: `image/png;base64,${r.png.toString("base64")}`, width: r.width, height: r.height };
    }
    if (plan.assetUrl) {
      // 확장자가 아니라 파일 내용으로 종류를 판단한다(업로드 파일 이름에 확장자가 없는 예전 파일도 처리).
      const name = assetNameOf(plan.assetUrl);
      const asset = name ? readAsset(name) : null;
      if (!asset) return null;
      const size = await measureImage(asset.data, asset.type.mime);
      return { data: `${asset.type.mime};base64,${asset.data.toString("base64")}`, ...size };
    }
  } catch (err) {
    console.warn("[slides] 그림 변환 실패:", err instanceof Error ? err.message : err);
  }
  return null;
}

/** 슬라이드 계획을 .pptx로 그린다. */
export async function buildPptx(plans: SlidePlan[], theme: SlideTheme, footer: string): Promise<Buffer> {
  const c = PALETTES[theme];
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE";
  pptx.title = footer;

  pptx.defineSlideMaster({
    title: "CONTENT",
    background: { color: c.bg },
    objects: [
      { rect: { x: 0, y: 0, w: 0.18, h: H, fill: { color: c.accent } } },
      { text: { text: footer, options: { x: 0.6, y: 7.05, w: 10, h: 0.3, fontFace: FONT, fontSize: 10, color: c.muted } } },
    ],
    slideNumber: { x: 12.2, y: 7.05, w: 0.8, h: 0.3, fontFace: MONO, fontSize: 10, color: c.muted, align: "right" },
  });
  pptx.defineSlideMaster({ title: "COVER", background: { color: c.titleBg } });

  const heading = (slide: PptxGenJS.Slide, text: string, cont: boolean) => {
    slide.addText(text + (cont ? " (계속)" : ""), { x: 0.6, y: 0.35, w: W - 1.2, h: 0.7, fontFace: FONT, fontSize: 28, bold: true, color: c.ink, fit: "shrink" });
    slide.addShape("rect", { x: 0.6, y: 1.08, w: 1.2, h: 0.06, fill: { color: c.accent }, line: { color: c.accent, width: 0 } });
  };
  const cover = (slide: PptxGenJS.Slide) => {
    slide.addText("</>", { x: 8.3, y: 1.0, w: 4.8, h: 3.6, fontFace: MONO, fontSize: 150, bold: true, color: c.accent, transparency: 82, align: "right" });
    slide.addShape("rect", { x: 0.8, y: 2.2, w: 0.09, h: 2.3, fill: { color: c.accent }, line: { color: c.accent, width: 0 } });
  };

  for (const plan of plans) {
    if (plan.kind === "title") {
      const s = pptx.addSlide({ masterName: "COVER" });
      cover(s);
      s.addText(plan.title, { x: 1.1, y: 2.15, w: 9.5, h: 1.3, fontFace: FONT, fontSize: 44, bold: true, color: c.titleText, fit: "shrink" });
      s.addText(plan.subtitle, { x: 1.1, y: 3.5, w: 9.5, h: 0.6, fontFace: FONT, fontSize: 22, color: c.accent });
      s.addText(plan.meta.join("   |   "), { x: 1.1, y: 4.15, w: 9.5, h: 0.4, fontFace: MONO, fontSize: 14, color: c.titleSub });
    } else if (plan.kind === "end") {
      const s = pptx.addSlide({ masterName: "COVER" });
      cover(s);
      s.addText(plan.title, { x: 1.1, y: 2.9, w: 9, h: 1.2, fontFace: FONT, fontSize: 44, bold: true, color: c.titleText });
    } else if (plan.kind === "divider") {
      const s = pptx.addSlide({ masterName: "COVER" });
      s.addText(/^\d+$/.test(plan.no) ? plan.no.padStart(2, "0") : plan.no, { x: 0.9, y: 2.3, w: 3, h: 1.4, fontFace: MONO, fontSize: 80, bold: true, color: c.accent });
      s.addText(plan.title, { x: 0.9, y: 3.8, w: 11, h: 1, fontFace: FONT, fontSize: 36, bold: true, color: c.titleText, fit: "shrink" });
    } else if (plan.kind === "agenda") {
      const s = pptx.addSlide({ masterName: "CONTENT" });
      heading(s, "목차", false);
      s.addText(
        plan.items.slice(0, 12).map((t) => ({ text: t, options: { bullet: false, breakLine: true } })),
        { x: 0.9, y: 1.5, w: 11.5, h: 5.2, fontFace: FONT, fontSize: 22, color: c.ink, paraSpaceAfter: 10, valign: "top" }
      );
    } else if (plan.kind === "history") {
      const s = pptx.addSlide({ masterName: "CONTENT" });
      heading(s, "개정이력", false);
      addTable(s, ["버전", "일자", "변경 내용"], plan.rows, [1.4, 1.8, W - 1.2 - 3.2 - 0.6], c, 16);
    } else if (plan.kind === "bullets") {
      const s = pptx.addSlide({ masterName: "CONTENT" });
      heading(s, plan.heading, plan.cont);
      const long = plan.bullets.some((b) => b.length > 70);
      s.addText(
        plan.bullets.map((b) => ({ text: b, options: { bullet: { code: "25A0" }, breakLine: true } })),
        { x: 0.9, y: 1.5, w: W - 1.8, h: 5.2, fontFace: FONT, fontSize: long ? 18 : 22, color: c.ink, paraSpaceAfter: 12, valign: "top", fit: "shrink" }
      );
    } else if (plan.kind === "table") {
      const s = pptx.addSlide({ masterName: "CONTENT" });
      heading(s, plan.heading, plan.cont);
      let y = 1.4;
      if (plan.caption) {
        s.addText(plan.caption, { x: 0.6, y: 1.3, w: W - 1.2, h: 0.4, fontFace: FONT, fontSize: 14, italic: true, color: c.muted });
        y = 1.8;
      }
      const total = W - 1.2;
      const weights = plan.columns.map((col, i) => Math.max(4, col.length, ...plan.rows.map((r) => Math.min(30, (r[i] ?? "").length))));
      const sum = weights.reduce((a, b) => a + b, 0);
      addTable(s, plan.columns, plan.rows, weights.map((w) => (w / sum) * total), c, plan.columns.length >= 6 ? 12 : plan.columns.length >= 4 ? 14 : 16, y);
    } else if (plan.kind === "figure") {
      const s = pptx.addSlide({ masterName: "CONTENT" });
      heading(s, plan.heading, false);
      const img = await figureImage(plan);
      const boxX = 0.6, boxY = 1.4, boxW = W - 1.2, boxH = plan.caption ? 5.0 : 5.4;
      if (img) {
        const scale = Math.min(boxW / img.width, boxH / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        s.addImage({ data: img.data, x: boxX + (boxW - w) / 2, y: boxY + (boxH - h) / 2, w, h });
      } else {
        s.addText("(그림을 슬라이드로 변환하지 못했습니다)", { x: boxX, y: boxY, w: boxW, h: boxH, align: "center", fontFace: FONT, fontSize: 16, color: c.muted });
      }
      if (plan.caption) s.addText(plan.caption, { x: 0.6, y: 6.5, w: W - 1.2, h: 0.4, align: "center", fontFace: FONT, fontSize: 14, color: c.muted });
    }
  }
  return (await pptx.write({ outputType: "nodebuffer" })) as Buffer;
}

function addTable(slide: PptxGenJS.Slide, columns: string[], rows: string[][], colW: number[], c: Palette, fontSize: number, y = 1.5) {
  const head = columns.map((t) => ({ text: t, options: { bold: true, color: c.headText, fill: { color: c.headFill }, fontFace: FONT, fontSize, align: "center" as const, valign: "middle" as const } }));
  const body = rows.map((r, i) =>
    columns.map((_, j) => ({ text: r[j] ?? "", options: { color: c.ink, fill: { color: i % 2 ? c.zebra : c.bg }, fontFace: FONT, fontSize, valign: "middle" as const } }))
  );
  slide.addTable([head, ...body], { x: 0.6, y, w: colW.reduce((a, b) => a + b, 0), colW, border: { type: "solid", pt: 0.75, color: c.line }, margin: [0.06, 0.1, 0.06, 0.1], rowH: 0.42, autoPage: false });
}
