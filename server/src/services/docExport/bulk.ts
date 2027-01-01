import JSZip from "jszip";
import { pool } from "../../db";
import { buildDocx } from "./docx";
import { buildHwpx } from "./hwpx";
import { ExportDoc, loadExportDoc, NO_IMAGE } from "./model";
import { loadReportForm } from "./reportForm";
import { buildReportHwpx, REPORT_BLANKS } from "./reportHwpx";
import { checkReport } from "./reportNumbers";
import { log, errField } from "../../logger";

export type BulkFormat = "hwpx" | "docx" | "report";
export const isBulkFormat = (v: unknown): v is BulkFormat => v === "hwpx" || v === "docx" || v === "report";
const KIND = { hwpx: { ext: "hwpx", label: "한글" }, docx: { ext: "docx", label: "Word" }, report: { ext: "hwpx", label: "일반보고서" } } as const;

function builderOf(format: BulkFormat): (doc: ExportDoc) => Promise<Buffer> {
  if (format === "docx") return buildDocx;
  if (format === "hwpx") return buildHwpx;
  const form = loadReportForm();
  if (!form) throw new Error("일반보고서 서식이 없습니다.");
  return (doc) => buildReportHwpx(doc, form);
}

/** 일반보고서 묶음에 함께 넣는 안내: 채울 빈칸과 문서마다 번호를 확인할 곳 */
function reportNote(docs: { name: string; doc: ExportDoc }[]): string {
  const lines = ["한글에서 채울 빈칸", ...REPORT_BLANKS.map((b) => `- ${b}`), "", "장절번호를 확인할 곳(보고서의 번호 체계로 바꾸지 않고 그대로 둔 번호)"];
  for (const { name, doc } of docs) {
    const c = checkReport(doc);
    lines.push("", `[${name}] 자동으로 바꾼 번호 ${c.changed.length}곳, 확인할 곳 ${c.reviewTotal}곳`, ...c.review.map((r) => `- ${r.section}: "${r.found}" — ${r.context}`));
    if (c.reviewTotal > c.review.length) lines.push(`- 그 밖에 ${c.reviewTotal - c.review.length}곳`);
  }
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/** 안내를 만들 때는 글만 쓰므로 그림은 놓아준다(문서가 많으면 메모리를 오래 붙든다). */
const withoutImages = (doc: ExportDoc): ExportDoc => ({
  ...doc,
  cover: { ...doc.cover, image: null },
  chapters: doc.chapters.map((c) => ({ ...c, sections: c.sections.map((s) => ({ ...s, blocks: s.blocks.map((b) => (b.kind === "image" ? { ...b, image: NO_IMAGE } : b)) })) })),
});

export interface DocumentsZip {
  data: Buffer;
  filename: string;
  count: number;
  /** 만들지 못한 문서(문서 종류 코드) */
  failed: string[];
}

/** 프로젝트의 작성 대상 문서(제외 문서 빼고)를 작성 중인 내용으로 한글·Word·일반보고서로 만들어 zip 하나로 묶는다. */
export async function buildDocumentsZip(projectId: string, projectName: string, format: BulkFormat, isAborted: () => boolean = () => false): Promise<DocumentsZip> {
  const docs = (
    await pool.query(
      `SELECT pd.id, pd.document_type_code AS code FROM project_documents pd LEFT JOIN devices d ON d.id = pd.device_id
       WHERE pd.project_id = $1 AND pd.status <> 'TAILORED_OUT' ORDER BY pd.document_type_code, d.name NULLS FIRST, pd.id`,
      [projectId]
    )
  ).rows as { id: string; code: string }[];
  const build = builderOf(format);
  const { ext, label } = KIND[format];
  const suffix = format === "report" ? "_일반보고서" : "";
  const made: { name: string; doc: ExportDoc }[] = [];
  const zip = new JSZip();
  const used = new Set<string>();
  const failed: string[] = [];
  let count = 0;
  for (const d of docs) {
    if (isAborted()) break;
    try {
      const doc = await loadExportDoc({ documentId: d.id });
      if (!doc) continue;
      let name = `${doc.filenameBase}${suffix}.${ext}`;
      for (let i = 2; used.has(name); i++) name = `${doc.filenameBase}${suffix}_${i}.${ext}`;
      used.add(name);
      zip.file(name, await build(doc));
      if (format === "report") made.push({ name, doc: withoutImages(doc) });
      count++;
    } catch (err) {
      log.error(`[documents-export] ${d.code}(${d.id}) 실패`, errField(err));
      failed.push(d.code);
    }
  }
  if (failed.length) zip.file("만들지_못한_문서.txt", `다음 문서는 만들지 못했습니다. 문서마다 따로 내려받아 보세요.\r\n${failed.join("\r\n")}\r\n`);
  if (made.length) zip.file("확인할_곳.txt", reportNote(made));
  const safe = projectName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 60) || "project";
  return { data: await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }), filename: `${safe}_문서_${label}.zip`, count, failed };
}
