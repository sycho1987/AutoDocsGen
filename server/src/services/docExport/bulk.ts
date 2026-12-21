import JSZip from "jszip";
import { pool } from "../../db";
import { buildDocx } from "./docx";
import { buildHwpx } from "./hwpx";
import { loadExportDoc } from "./model";
import { log, errField } from "../../logger";

export type OfficeFormat = "hwpx" | "docx";
const BUILD = { hwpx: buildHwpx, docx: buildDocx } as const;

export interface DocumentsZip {
  data: Buffer;
  filename: string;
  count: number;
  /** 만들지 못한 문서(문서 종류 코드) */
  failed: string[];
}

/** 프로젝트의 작성 대상 문서(제외 문서 빼고)를 작성 중인 내용으로 한글 또는 Word로 만들어 zip 하나로 묶는다. */
export async function buildDocumentsZip(projectId: string, projectName: string, format: OfficeFormat, isAborted: () => boolean = () => false): Promise<DocumentsZip> {
  const docs = (
    await pool.query(
      `SELECT pd.id, pd.document_type_code AS code FROM project_documents pd LEFT JOIN devices d ON d.id = pd.device_id
       WHERE pd.project_id = $1 AND pd.status <> 'TAILORED_OUT' ORDER BY pd.document_type_code, d.name NULLS FIRST, pd.id`,
      [projectId]
    )
  ).rows as { id: string; code: string }[];
  const zip = new JSZip();
  const used = new Set<string>();
  const failed: string[] = [];
  let count = 0;
  for (const d of docs) {
    if (isAborted()) break;
    try {
      const doc = await loadExportDoc({ documentId: d.id });
      if (!doc) continue;
      let name = `${doc.filenameBase}.${format}`;
      for (let i = 2; used.has(name); i++) name = `${doc.filenameBase}_${i}.${format}`;
      used.add(name);
      zip.file(name, await BUILD[format](doc));
      count++;
    } catch (err) {
      log.error(`[documents-export] ${d.code}(${d.id}) 실패`, errField(err));
      failed.push(d.code);
    }
  }
  if (failed.length) zip.file("만들지_못한_문서.txt", `다음 문서는 만들지 못했습니다. 문서마다 따로 내려받아 보세요.\r\n${failed.join("\r\n")}\r\n`);
  const label = format === "hwpx" ? "한글" : "Word";
  const safe = projectName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 60) || "project";
  return { data: await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }), filename: `${safe}_문서_${label}.zip`, count, failed };
}
