import JSZip from "jszip";
import { pool } from "../db";
import { HttpError, notFound } from "../http";
import { CHROME_PATH } from "./chrome";
import { renderMermaid, svgToPrintPng } from "./diagramRender";
import { blockState } from "./progress";
import { log, errField } from "../logger";

// 도식을 이미지 파일(SVG·PNG)로 내려받는다. 기준은 각 도식 블록의 최신 저장본이다(버전 확정과 무관).
//  - PNG: 저장 때 서버가 렌더링해 둔 SVG(화면·PDF와 같은 그림)를 한글 본문 폭(155mm) 이내, 300dpi로 그리고 해상도를 파일에 기록한다.
//  - SVG 파일: 저장된 SVG 그대로. Mermaid 12까지 저장한 그림은 글자가 HTML(foreignObject)이라 PowerPoint·한글에서 보이지 않으므로
//    코드에서 다시 그린다. 코드가 없거나 다시 그리지 못하면 저장된 SVG를 쓴다.
//  - 프로젝트 일괄: 문서별 폴더 + "장절_캡션" 파일 이름으로 zip을 만들고, 목록(목록.txt)에 출처와 상태를 적는다.

export const EXPORT_DPI = 300;
/** 한 번에 묶을 수 있는 도식 수(PNG 렌더링이 서버 자원을 오래 쓰지 않도록). */
export const MAX_EXPORT_DIAGRAMS = 300;

/** AUTO: 구성·원천 표에서 자동 생성 · AI_UNREVIEWED: 확인하지 않은 AI 초안 · SAMPLE: 양식 예시 그대로 · EDITED: 사람이 저장 */
export type DiagramStatus = "AUTO" | "AI_UNREVIEWED" | "SAMPLE" | "EDITED";

export interface ProjectDiagram {
  blockId: string;
  documentId: string;
  documentTypeCode: string;
  deviceName: string | null;
  sectionId: string;
  chapterNo: string;
  sectionTitle: string;
  caption: string;
  diagramType: string | null;
  status: DiagramStatus;
  updatedAt: string;
}

interface DiagramRow extends ProjectDiagram {
  payload: Record<string, unknown>;
}

const DIAGRAM_SELECT = `
  SELECT cb.id AS "blockId", pd.id AS "documentId", pd.document_type_code AS "documentTypeCode", d.name AS "deviceName",
         ds.id AS "sectionId", ds.chapter_no AS "chapterNo", COALESCE(ds.title_override, ds.title) AS "sectionTitle",
         r.payload, r.created_at AS "updatedAt",
         (EXISTS (SELECT 1 FROM content_block_revisions x WHERE x.block_id = cb.id AND x.author_id IS NOT NULL) OR r.revision_no > 1) AS edited
  FROM section_block_bindings sbb
  JOIN document_sections ds ON ds.id = sbb.section_id
  JOIN project_documents pd ON pd.id = ds.project_document_id
  LEFT JOIN devices d ON d.id = pd.device_id
  JOIN content_blocks cb ON cb.id = sbb.block_id
  JOIN content_block_revisions r ON r.block_id = cb.id
   AND r.revision_no = (SELECT MAX(x.revision_no) FROM content_block_revisions x WHERE x.block_id = cb.id)
  WHERE cb.block_type = 'DIAGRAM'`;

function toRow(raw: Record<string, unknown>): DiagramRow | null {
  const payload = (typeof raw.payload === "string" ? JSON.parse(raw.payload) : raw.payload) as Record<string, unknown> | null;
  if (!payload) return null;
  const hasSource = typeof payload.mermaidSource === "string" && payload.mermaidSource.trim() !== "";
  if (!hasSource && typeof payload.svg !== "string") return null; // 아직 그린 것이 없는 빈 도식
  const ai = payload.ai as { reviewed?: boolean } | undefined;
  const state = blockState(payload, Boolean(raw.edited));
  const status: DiagramStatus = payload.generator ? "AUTO" : state === "SAMPLE" ? "SAMPLE" : ai && ai.reviewed !== true ? "AI_UNREVIEWED" : "EDITED";
  const updated = raw.updatedAt instanceof Date ? raw.updatedAt.toISOString() : String(raw.updatedAt);
  return {
    blockId: String(raw.blockId),
    documentId: String(raw.documentId),
    documentTypeCode: String(raw.documentTypeCode),
    deviceName: (raw.deviceName as string | null) ?? null,
    sectionId: String(raw.sectionId),
    chapterNo: String(raw.chapterNo),
    sectionTitle: String(raw.sectionTitle ?? ""),
    caption: typeof payload.caption === "string" ? payload.caption : "",
    diagramType: typeof payload.diagramType === "string" ? payload.diagramType : null,
    status,
    updatedAt: updated,
    payload,
  };
}

async function loadRows(projectId: string): Promise<DiagramRow[]> {
  const { rows } = await pool.query(
    `${DIAGRAM_SELECT} AND pd.project_id = $1 AND pd.status <> 'TAILORED_OUT'
     ORDER BY pd.created_at, pd.document_type_code, chapter_sort_key(ds.chapter_no), sbb.order_index`,
    [projectId]
  );
  return rows.map(toRow).filter((r): r is DiagramRow => r !== null);
}

const strip = ({ payload: _payload, ...rest }: DiagramRow): ProjectDiagram => rest;

/** 프로젝트의 도식 목록(문서 → 장절 → 절 안 순서). 제외(테일러링)한 문서와 아직 그리지 않은 빈 도식은 뺀다. */
export async function listProjectDiagrams(projectId: string): Promise<ProjectDiagram[]> {
  return (await loadRows(projectId)).map(strip);
}

/** 도식 블록 하나(어느 절에 들어 있는지 포함). 도식이 아니거나 그린 것이 없으면 404. */
export async function loadDiagramBlock(blockId: string): Promise<DiagramRow> {
  const { rows } = await pool.query(`${DIAGRAM_SELECT} AND cb.id = $1 ORDER BY chapter_sort_key(ds.chapter_no) LIMIT 1`, [blockId]);
  const row = rows[0] ? toRow(rows[0]) : null;
  if (!row) throw notFound("내보낼 도식이 없습니다.");
  return row;
}

function requireRenderer() {
  if (!CHROME_PATH) throw new HttpError(503, "이 서버에 Chrome(또는 Edge)이 없어 도식 이미지를 만들 수 없습니다.");
}

/** 화면·PDF와 같은 SVG: 저장된 것(없으면 지금 렌더링). PNG의 원본이다. */
async function screenSvg(payload: Record<string, unknown>): Promise<string> {
  if (typeof payload.svg === "string" && payload.svg) return payload.svg;
  requireRenderer();
  return (await renderMermaid(String(payload.mermaidSource ?? ""))).svg;
}

/** 내려받는 SVG 파일: 열었을 때 원래 크기로 보이도록 폭·높이를 viewBox 크기로 고정한다. 글자를 HTML(foreignObject)로 넣은 옛 그림은 SVG 글자로 다시 그린다. */
export async function diagramSvg(payload: Record<string, unknown>): Promise<string> {
  const source = typeof payload.mermaidSource === "string" ? payload.mermaidSource.trim() : "";
  const stored = typeof payload.svg === "string" ? payload.svg : "";
  if (source && CHROME_PATH && /<foreignObject/i.test(stored)) {
    try {
      return standaloneSvg((await renderMermaid(source)).svg);
    } catch {
      // 다시 그리지 못하면(예: 렌더러 버전이 바뀌어 옛 코드가 깨짐) 저장된 그림을 쓴다.
    }
  }
  return standaloneSvg(await screenSvg(payload));
}

export function standaloneSvg(svg: string): string {
  const vb = svg.match(/viewBox="([\d.\s-]+)"/)?.[1]?.trim().split(/\s+/).map(Number);
  let out = svg;
  if (vb && vb[2] > 0 && vb[3] > 0) {
    out = out.replace(/<svg\b([^>]*)>/, (_m, attrs: string) => {
      const cleaned = attrs
        .replace(/\swidth="[^"]*"/, "")
        .replace(/\sheight="[^"]*"/, "")
        .replace(/max-width:\s*[\d.]+px;?/, "");
      return `<svg${cleaned} width="${Math.ceil(vb[2])}" height="${Math.ceil(vb[3])}">`;
    });
  }
  // data: 가 아닌 외부 참조(예: Mermaid 이미지 노드의 http 주소)는 지운다. 다른 프로그램에서 열 때 외부로 접속하지 않게 한다.
  out = out.replace(/\s(?:xlink:)?href\s*=\s*"(?!data:|#)[^"]*"/gi, "");
  if (!/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(out)) out = out.replace(/<svg\b/, '<svg xmlns="http://www.w3.org/2000/svg"');
  return `<?xml version="1.0" encoding="UTF-8"?>\n${out}`;
}

export async function diagramPng(payload: Record<string, unknown>): Promise<Buffer> {
  requireRenderer();
  return (await svgToPrintPng(await screenSvg(payload), { dpi: EXPORT_DPI })).png;
}

/** 파일 이름에 쓸 수 없는 글자(Windows 기준)를 바꾸고 길이를 줄인다. */
export function safeName(s: string, max = 60): string {
  const cleaned = s
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "");
  // 코드 포인트 단위로 자른다(서로게이트 쌍을 반으로 자르면 encodeURIComponent가 실패한다). 자른 뒤 끝의 점·공백도 다시 지운다.
  const cut = Array.from(cleaned).slice(0, max).join("").replace(/[. ]+$/, "");
  return cut || "도식";
}

export function documentLabel(d: { documentTypeCode: string; deviceName: string | null }): string {
  return d.deviceName ? `${d.documentTypeCode} (${d.deviceName})` : d.documentTypeCode;
}

/** 내려받을 파일 이름의 몸통: "장절_캡션"(캡션이 없으면 절 제목). */
export function diagramBaseName(d: ProjectDiagram): string {
  return safeName(`${d.chapterNo}_${d.caption || d.sectionTitle}`);
}

const STATUS_LABEL: Record<DiagramStatus, string> = {
  AUTO: "자동 생성",
  AI_UNREVIEWED: "AI 초안(확인 필요)",
  SAMPLE: "양식 예시",
  EDITED: "작성함",
};

function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>, isAborted: () => boolean = () => false): Promise<R[]> {
  const out: R[] = Array.from({ length: items.length });
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length && !isAborted()) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    })
  );
  return out;
}

export interface DiagramZip {
  filename: string;
  data: Buffer;
  count: number;
  failed: number;
}

/**
 * 프로젝트 도식을 zip으로 묶는다: <프로젝트>_도식_<날짜>/<문서>/<장절_캡션>.svg·.png + 목록.txt.
 * 양식 예시 그대로인 도식은 includeSamples일 때만 넣는다. 그리지 못한 도식은 목록에 이유를 적고 건너뛴다.
 */
export async function buildDiagramZip(
  projectId: string,
  projectName: string,
  opts: { documentId?: string; includeSamples?: boolean; now?: Date; isAborted?: () => boolean } = {}
): Promise<DiagramZip> {
  let rows = await loadRows(projectId);
  if (opts.documentId) rows = rows.filter((r) => r.documentId === opts.documentId);
  if (!opts.includeSamples) rows = rows.filter((r) => r.status !== "SAMPLE");
  if (rows.length === 0) throw new HttpError(422, "내보낼 도식이 없습니다.");
  if (rows.length > MAX_EXPORT_DIAGRAMS) {
    throw new HttpError(422, `도식이 ${rows.length}개로 한 번에 내보낼 수 있는 ${MAX_EXPORT_DIAGRAMS}개를 넘습니다. 문서를 골라 나눠 받으세요.`);
  }
  requireRenderer();

  const now = opts.now ?? new Date();
  const root = `${safeName(projectName, 40)}_도식_${stamp(now)}`;
  const zip = new JSZip();
  const used = new Set<string>();
  const lines: string[] = [
    `프로젝트: ${projectName}`,
    `내보낸 시각: ${now.toISOString()} (각 도식의 최신 저장본 기준)`,
    `PNG: ${EXPORT_DPI}dpi, 한글 본문 폭(155mm) 이내`,
    "",
    "파일\t문서\t장절\t절 제목\t캡션\t상태\t저장 시각",
  ];

  const results = await mapLimit(rows, 3, async (r) => {
    try {
      const svg = await diagramSvg(r.payload);
      const png = await diagramPng(r.payload);
      return { r, svg, png, error: null as string | null };
    } catch (err) {
      // 사용자에게는 코드 문법 오류(4xx)만 그대로 알리고, 그 밖의 서버 오류 원문은 로그에만 남긴다.
      const known = err instanceof HttpError && err.status < 500;
      if (!known) log.error("[diagram-export] 도식 그리기 실패", { blockId: r.blockId, ...errField(err) });
      return { r, svg: null, png: null, error: known ? err.message : "서버 오류" };
    }
  }, opts.isAborted);
  if (opts.isAborted?.()) throw new HttpError(499, "내보내기를 취소했습니다.");

  let failed = 0;
  for (const { r, svg, png, error } of results) {
    const folder = safeName(documentLabel(r), 40);
    let base = `${folder}/${diagramBaseName(r)}`;
    for (let n = 2; used.has(base); n++) base = `${folder}/${diagramBaseName(r)}_${n}`;
    used.add(base);
    const cols = [documentLabel(r), r.chapterNo, r.sectionTitle, r.caption || "(캡션 없음)", STATUS_LABEL[r.status], r.updatedAt];
    if (!svg || !png) {
      failed++;
      lines.push([`(그리지 못함: ${(error ?? "").split("\n")[0]})`, ...cols].join("\t"));
      continue;
    }
    zip.file(`${root}/${base}.svg`, svg);
    zip.file(`${root}/${base}.png`, png);
    lines.push([`${base}.svg|png`, ...cols].join("\t"));
  }
  zip.file(`${root}/목록.txt`, "﻿" + lines.join("\r\n") + "\r\n");
  const data = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  return { filename: `${root}.zip`, data, count: rows.length - failed, failed };
}
