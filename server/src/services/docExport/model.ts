import MarkdownIt from "markdown-it";
import { pool } from "../../db";
import { DocRef, DRAFT_SUMMARY, loadVersionData, VersionData, VersionSigner } from "../../render/data";
import { paragraphizeMarkdown } from "../../render/blocks";
import { fmtDate, shortVersion, topLevelOf } from "../../render/format";
import { measureImage, svgToPng } from "../diagramRender";
import { assetNameOf, readAsset } from "../uploads";

// 문서 버전 → 형식 중립 문서 모델. DOCX·HWPX 생성기가 같은 모델을 그리므로 두 파일의 내용이 어긋나지 않는다.
// 쪽 나눔·목차 쪽번호는 Word/한글이 다시 조판하므로 모델에는 담지 않는다(목차는 필드/제목 목록으로 둔다).

/**
 * 표의 칸 너비 비율(합 1). PDF(브라우저가 내용으로 정한다)와 비슷하게, 칸마다 가장 긴 줄의 글자 폭에 비례하게 나눈다.
 * 글자 폭은 한글·전각 2, 영문 대문자·숫자·기호 1.3, 소문자 1.1, 빈칸 0.8로 어림하고(한글 내보내기 서체에서 잰 비율), 머리글은 굵은 글자라 1.1배,
 * 칸 여백 몫으로 3을 더한다. 짧은 칸도 6, 긴 칸이 다른 칸을 밀어내지 않게 40에서 자른다.
 */
export function columnShares(columns: string[], rows: string[][]): number[] {
  const n = Math.max(columns.length, ...rows.map((r) => r.length), 1);
  const charW = (ch: string) => (/[\u1100-\u11ff\u2e80-\ua4cf\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/.test(ch) ? 2 : ch === " " ? 0.8 : /[a-z]/.test(ch) ? 1.1 : 1.3);
  const width = (s: string) => Math.max(0, ...s.split("\n").map((line) => Array.from(line).reduce((a, ch) => a + charW(ch), 0)));
  const need = (i: number) => Math.max(width(String(columns[i] ?? "")) * 1.1, ...rows.map((r) => width(String(r[i] ?? "")))) + 3;
  const weights = Array.from({ length: n }, (_, i) => Math.min(40, Math.max(6, need(i))));
  const sum = weights.reduce((a, b) => a + b, 0);
  return weights.map((w) => w / sum);
}

export interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  mono?: boolean;
}

export interface PngImage {
  png: Buffer;
  width: number;
  height: number;
}

export interface JpgImage {
  jpg: Buffer;
  width: number;
  height: number;
}

export type ExportImage = (PngImage & { ext: "png" }) | (JpgImage & { ext: "jpg" }) | (PngImage & { ext: "gif" });

export type DocBlock =
  | { kind: "para"; runs: Run[]; /** 목록 항목의 깊이(0이면 일반 문단) */ depth: number; marker?: string }
  | { kind: "table"; caption: string; /** 표 번호(문서 전체 순번)와 캡션 제목 */ capNo: number; capTitle: string; columns: string[]; rows: string[][] }
  | { kind: "image"; caption: string; capNo: number; capTitle: string; image: ExportImage }
  | { kind: "note"; text: string };

export interface ExportSection {
  no: string;
  title: string;
  level: number;
  blocks: DocBlock[];
}

export interface ExportChapter {
  no: string;
  title: string;
  sections: ExportSection[];
}

export interface ExportMeta {
  code: string;
  /** 프로젝트의 적용 규정(한글 서식 조각을 고른다) */
  manualVersion: string;
  nameKr: string;
  nameEn: string;
  versionNo: string;
  vShort: string;
  firstDate: string;
  revisionDate: string;
  publishDate: string;
  /** 이 프로젝트가 작성하는(테일러링에서 빠지지 않은) 문서의 코드 */
  enabledCodes: string[];
}

export interface ExportDoc {
  meta: ExportMeta;
  filenameBase: string;
  title: string;
  headerTitle: string;
  /** 꼬리말 — 문서번호 */
  footerText: string;
  cover: { lines: string[]; system: string; device: string; title: string; titleEn: string; version: string; date: string; org: string; image: ExportImage | null };
  signerLines: string[];
  history: string[][];
  toc: { no: string; title: string; level: number }[];
  /** 표 목차·그림 목차용 목록(문서 순서) */
  tables: { no: number; title: string }[];
  figures: { no: number; title: string }[];
  chapters: ExportChapter[];
}

const md = new MarkdownIt();

interface InlineToken {
  type: string;
  content: string;
  children?: InlineToken[] | null;
}

function inlineRuns(children: InlineToken[] | null | undefined): Run[] {
  const runs: Run[] = [];
  let bold = 0;
  let italic = 0;
  for (const t of children ?? []) {
    if (t.type === "strong_open") bold++;
    else if (t.type === "strong_close") bold--;
    else if (t.type === "em_open") italic++;
    else if (t.type === "em_close") italic--;
    else if (t.type === "text") runs.push({ text: t.content, bold: bold > 0 || undefined, italic: italic > 0 || undefined });
    else if (t.type === "code_inline") runs.push({ text: t.content, mono: true });
    else if (t.type === "softbreak" || t.type === "hardbreak") runs.push({ text: " " });
  }
  return runs;
}

/** 마크다운 본문 → 문단·목록·코드(표는 TABLE 블록으로만 들어오며, 줄마다 문단이 되는 편집 규칙상 마크다운 표는 쓰지 않는다). 인라인 서식은 굵게/기울임/코드만 옮긴다. */
export function markdownBlocks(markdown: string): DocBlock[] {
  const tokens = md.parse(paragraphizeMarkdown(markdown), {}) as unknown as (InlineToken & { tag?: string; level?: number; markup?: string; map?: number[] })[];
  const out: DocBlock[] = [];
  const listStack: { ordered: boolean; n: number }[] = [];
  let itemMarker: string | undefined;
  for (const t of tokens) {
    switch (t.type) {
      case "bullet_list_open":
        listStack.push({ ordered: false, n: 0 });
        break;
      case "ordered_list_open":
        listStack.push({ ordered: true, n: 0 });
        break;
      case "bullet_list_close":
      case "ordered_list_close":
        listStack.pop();
        break;
      case "list_item_open": {
        const top = listStack[listStack.length - 1];
        top.n++;
        itemMarker = top.ordered ? `${top.n}.` : "○";
        break;
      }
      case "inline":
        if (t.content.trim()) {
          out.push({ kind: "para", runs: inlineRuns(t.children), depth: listStack.length, marker: listStack.length ? itemMarker : undefined });
          itemMarker = undefined;
        }
        break;
      case "fence":
      case "code_block":
        for (const line of t.content.replace(/\n$/, "").split("\n")) out.push({ kind: "para", runs: [{ text: line, mono: true }], depth: 0 });
        break;
      default:
        break;
    }
  }
  return out;
}

async function toExportImage(data: Buffer, ext: string, mime: string): Promise<ExportImage | null> {
  try {
    if (ext === "webp") {
      // DOCX·HWPX가 webp를 지원하지 않으므로 PNG로 바꾼다.
      const size = await measureImage(data, mime);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size.width} ${size.height}"><image href="data:${mime};base64,${data.toString("base64")}" width="${size.width}" height="${size.height}"/></svg>`;
      const r = await svgToPng(svg);
      return { ext: "png", png: r.png, width: r.width, height: r.height };
    }
    const { width, height } = await measureImage(data, mime);
    if (ext === "jpg") return { ext: "jpg", jpg: data, width, height };
    return { ext: ext as "png" | "gif", png: data, width, height };
  } catch {
    return null;
  }
}

async function assetImage(assetUrl: unknown): Promise<ExportImage | null> {
  const name = assetNameOf(assetUrl);
  const asset = name ? readAsset(name) : null;
  return asset ? toExportImage(asset.data, asset.type.ext, asset.type.mime) : null;
}

async function svgImage(svg: string): Promise<ExportImage | null> {
  try {
    const r = await svgToPng(svg);
    return { ext: "png", png: r.png, width: r.width, height: r.height };
  } catch {
    return null;
  }
}

function signerText(label: string, s: VersionSigner | null): string {
  if (!s) return `${label} : (미지정)`;
  const name = `${s.org ? s.org + " " : ""}${s.title ?? ""} ${s.name}`.trim();
  return `${label} : ${name}    일 자 :`;
}

const ROLE_LABEL: Record<VersionSigner["role"], string> = { AUTHOR: "작성자", REVIEWER: "검토자", APPROVER: "승인자" };

function signerLines(signers: VersionSigner[]): string[] {
  const lines: string[] = [];
  for (const role of ["AUTHOR", "REVIEWER", "APPROVER"] as const) {
    const group = signers.filter((s) => s.role === role);
    if (group.length === 0) lines.push(signerText(ROLE_LABEL[role], null));
    else group.forEach((s, i) => lines.push(signerText(group.length > 1 ? `${ROLE_LABEL[role]}${i + 1}` : ROLE_LABEL[role], s)));
  }
  return lines;
}

/** 표지 발행일은 그 버전의 개정일(render/frontMatter.ts와 같은 규칙). */
function publishDate(data: VersionData): string {
  return fmtDate(data.version.revisionDate);
}

/** images를 끄면 그림을 만들지 않고 자리만 둔다(글만 살필 때 — Chrome을 쓰지 않아 빠르다). */
export interface BuildOptions {
  images?: boolean;
}
export const NO_IMAGE: ExportImage = { ext: "png", png: Buffer.alloc(0), width: 1, height: 1 };

export async function buildExportDoc(data: VersionData, enabledCodes: string[] = [], opts: BuildOptions = {}): Promise<ExportDoc> {
  const withImages = opts.images ?? true;
  const { version } = data;
  const counters = { table: 0, figure: 0 };
  const snapshotByNo = new Map<string, { title: string; blocks: DocBlock[] }>();

  for (const row of data.snapshot) {
    const entry = snapshotByNo.get(row.chapterNo) ?? { title: row.sectionTitle, blocks: [] };
    snapshotByNo.set(row.chapterNo, entry);
    const p = row.payload;
    const caption = typeof p.caption === "string" ? p.caption : "";
    const label = (kind: "표" | "그림", n: number) => `${kind} ${n}${caption ? `. ${caption}` : ""}`;
    if (typeof p.markdown === "string") {
      entry.blocks.push(...markdownBlocks(p.markdown));
    } else if (Array.isArray(p.rows)) {
      counters.table++;
      entry.blocks.push({
        kind: "table",
        caption: label("표", counters.table),
        capNo: counters.table,
        capTitle: caption,
        // 예전에 저장된 모양이 틀린 표(행이 배열이 아님)가 출력 전체를 막지 않게 걸러 낸다.
        columns: (Array.isArray(p.columns) ? (p.columns as unknown[]) : []).map(String),
        rows: (p.rows as unknown[]).filter(Array.isArray).map((r) => (r as unknown[]).map((c) => String(c ?? ""))),
      });
    } else if (typeof p.assetUrl === "string") {
      counters.figure++;
      const image = withImages ? await assetImage(p.assetUrl) : NO_IMAGE;
      entry.blocks.push(image ? { kind: "image", caption: label("그림", counters.figure), capNo: counters.figure, capTitle: caption, image } : { kind: "note", text: "(이미지를 불러올 수 없습니다)" });
    } else if (typeof p.mermaidSource === "string") {
      counters.figure++;
      const image = !withImages ? NO_IMAGE : typeof p.svg === "string" && p.svg ? await svgImage(p.svg) : null;
      entry.blocks.push(image ? { kind: "image", caption: label("그림", counters.figure), capNo: counters.figure, capTitle: caption, image } : { kind: "note", text: p.mermaidSource });
    }
  }

  const tables: { no: number; title: string }[] = [];
  const figures: { no: number; title: string }[] = [];
  for (const { blocks } of snapshotByNo.values()) {
    for (const b of blocks) {
      if (b.kind === "table") tables.push({ no: b.capNo, title: b.capTitle });
      else if (b.kind === "image") figures.push({ no: b.capNo, title: b.capTitle });
    }
  }
  const titleByNo = new Map(data.sections.map((s) => [s.chapterNo, s.title]));
  const chapters: ExportChapter[] = [];
  for (const s of data.sections) {
    const top = topLevelOf(s.chapterNo);
    let chapter = chapters[chapters.length - 1];
    if (!chapter || chapter.no !== top) {
      chapter = { no: top, title: titleByNo.get(top) ?? s.title, sections: [] };
      chapters.push(chapter);
    }
    const snap = snapshotByNo.get(s.chapterNo);
    chapter.sections.push({ no: s.chapterNo, title: snap?.title ?? s.title, level: s.chapterNo.split(".").length, blocks: snap?.blocks ?? [] });
  }

  const first = data.history[0];
  const upToCurrent = data.history.slice(0, data.history.findIndex((v) => v.id === version.id) + 1);
  const modelNo = version.modelNo ? ` ${version.modelNo}` : "";
  const safe = `${version.projectName}_${version.documentTypeCode}_Ver${shortVersion(version.versionNo, "v").slice(1)}${version.changeSummary === DRAFT_SUMMARY ? "_작성중" : ""}`.replace(/[\\/:*?"<>|\s]+/g, "_");
  const publish = publishDate(data);
  return {
    meta: {
      code: version.documentTypeCode,
      manualVersion: version.manualVersion,
      nameKr: version.nameKr,
      nameEn: version.nameEn,
      versionNo: version.versionNo,
      vShort: shortVersion(version.versionNo, "v"),
      firstDate: first ? fmtDate(first.revisionDate) : "-",
      revisionDate: fmtDate(version.revisionDate),
      publishDate: publish,
      enabledCodes,
    },
    filenameBase: safe,
    title: `${version.projectName} ${version.nameKr}`,
    footerText: version.documentTypeCode,
    headerTitle: `${version.projectName}${modelNo} ${version.nameKr}(${shortVersion(version.versionNo, "v")})`,
    cover: {
      lines: [`문서번호 : ${version.documentTypeCode}`, `제정일자 : ${first ? fmtDate(first.revisionDate) : "-"}`, `개정일자 : ${fmtDate(version.revisionDate)}`],
      system: `${version.projectName}${modelNo}`,
      device: version.deviceName ?? version.projectName,
      title: version.nameKr,
      titleEn: `(${version.nameEn})`,
      version: `(${version.versionNo})`,
      date: publish,
      org: version.managingOrg ?? "",
      image: data.conceptImageUrl && withImages ? await assetImage(data.conceptImageUrl) : null,
    },
    signerLines: signerLines(data.signers),
    history: upToCurrent.map((v) => [fmtDate(v.revisionDate), shortVersion(v.versionNo, "V"), v.changeSummary ?? "", v.relatedBasis ?? ""]),
    toc: chapters.flatMap((c) => c.sections.map((s) => ({ no: s.no, title: s.title, level: s.level }))),
    chapters,
    tables: tables.sort((a, b) => a.no - b.no),
    figures: figures.sort((a, b) => a.no - b.no),
  };
}

export async function loadExportDoc(ref: DocRef, opts: BuildOptions = {}): Promise<ExportDoc | null> {
  const data = await loadVersionData(ref, { diagrams: opts.images });
  if (!data) return null;
  const docs = await pool.query(
    `SELECT document_type_code AS code FROM project_documents WHERE project_id = $1 AND status <> 'TAILORED_OUT'`,
    [data.version.projectId]
  );
  return buildExportDoc(data, [...new Set(docs.rows.map((r: { code: string }) => r.code))], opts);
}
