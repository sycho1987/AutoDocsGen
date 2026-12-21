import { Router } from "express";
import { ApiRequest, asyncHandler, attachment, HttpError, notFound, unprocessable } from "../http";
import { heavyLimiter } from "../loginRateLimit";
import { createExclusive, createSlots } from "../services/concurrency";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { renderVersionPdf } from "../services/pdfExport";
import { buildDocx } from "../services/docExport/docx";
import { buildHwpx } from "../services/docExport/hwpx";
import { loadExportDoc } from "../services/docExport/model";
import { buildDocumentsZip } from "../services/docExport/bulk";
import { pool } from "../db";
import { audit } from "../services/audit";
import { cleanupExports, EXPORT_DIR } from "../services/uploads";
import { DocRef } from "../render/data";
import { log, errField } from "../logger";

export const exportRouter = Router({ caseSensitive: true });

// 내보내기 대상은 확정 버전(/document-versions/:versionId/…) 또는 문서의 작성 중인 현재 내용(/documents/:documentId/…)이다.
// 작성 중인 내용은 확정·검토·승인 없이도 미리보기·내보내기를 할 수 있다(읽기 권한).
const BASES = ["/document-versions/:versionId", "/documents/:documentId"] as const;
const refOf = (req: ApiRequest): DocRef => (req.params.versionId ? req.params.versionId : { documentId: req.params.documentId });
const targetIdOf = (req: ApiRequest): string => req.params.versionId ?? req.params.documentId;

interface ExportJob {
  id: string;
  /** 확정 버전 id, 작성 중인 내용이면 문서 id */
  documentVersionId: string;
  /** 작성 중인 현재 내용을 내보내는 작업이면 true */
  draft: boolean;
  status: "QUEUED" | "RENDERING" | "DONE" | "FAILED";
  downloadUrl: string | null;
  error?: string;
}
interface StoredJob extends ExportJob {
  /** 내보내기를 요청한 사용자 — 본인(또는 관리자)만 상태를 보고 파일을 받는다 */
  userId: string;
  createdAt: number;
}

// PDF 한 건마다 Chrome을 띄우므로 서버 전체에서 동시에 만드는 수를 제한한다(나머지는 QUEUED로 기다린다). PDF_RENDER_CONCURRENCY, 기본 2.
const PDF_CONCURRENCY = Math.max(1, Number(process.env.PDF_RENDER_CONCURRENCY) || 2);
const withPdfSlot = createSlots(PDF_CONCURRENCY);
// 파일은 24시간 뒤 지워지므로(cleanupExports) 작업 기록도 그때 함께 지운다(메모리가 계속 늘지 않게).
const JOB_TTL_MS = 24 * 60 * 60 * 1000;
function cleanupJobs() {
  const cutoff = Date.now() - JOB_TTL_MS;
  for (const [id, job] of jobs) if (job.createdAt < cutoff) jobs.delete(id);
}

// 잡 상태는 메모리에만 보관한다(서버 재시작 시 사라짐) — 이 시스템의 유일한 비동기 잡이라 별도 큐/저장소 없이도 충분하다.
const jobs = new Map<string, StoredJob>();
const publicJob = ({ userId: _userId, ...job }: StoredJob): ExportJob => job;
/** 내 잡이거나 관리자일 때만 돌려준다(남의 잡 id를 알아도 존재를 알리지 않는다). */
const jobFor = (req: { params: { jobId: string }; user?: { id: string; role: string } }): StoredJob | undefined => {
  const job = jobs.get(req.params.jobId);
  return job && (job.userId === req.user?.id || req.user?.role === "ADMIN") ? job : undefined;
};

for (const base of BASES) {
  exportRouter.post(`${base}/exports`, heavyLimiter, async (req, res) => {
    const jobId = crypto.randomUUID();
    const job: StoredJob = { id: jobId, documentVersionId: targetIdOf(req as ApiRequest), draft: !req.params.versionId, status: "QUEUED", downloadUrl: null, userId: req.user!.id, createdAt: Date.now() };
    jobs.set(jobId, job);
    res.status(202).json(publicJob(job));
    cleanupExports();
    cleanupJobs();

    try {
      const pdf = await withPdfSlot(() => {
        job.status = "RENDERING";
        return renderVersionPdf(refOf(req as ApiRequest));
      });
      if (!pdf) {
        job.status = "FAILED";
        job.error = "문서를 찾을 수 없습니다.";
        return;
      }
      // 공개 폴더가 아니라 내려받기 전용 경로(인증 필요)로만 내려준다.
      fs.writeFileSync(path.join(EXPORT_DIR, `${jobId}.pdf`), pdf, { mode: 0o640 });
      job.status = "DONE";
      job.downloadUrl = `/exports/${jobId}/file`;
    } catch (err) {
      job.status = "FAILED";
      job.error = "PDF를 만들지 못했습니다.";
      log.error("[export] PDF 생성 실패", { jobId, ...errField(err) });
    }
  });
}

exportRouter.get("/exports/:jobId", (req, res) => {
  const job = jobFor(req);
  if (!job) return res.status(404).json({ title: "Not Found", status: 404 });
  res.json(publicJob(job));
});

exportRouter.get("/exports/:jobId/file", (req, res) => {
  const job = jobFor(req);
  const file = job?.status === "DONE" ? path.join(EXPORT_DIR, `${job.id}.pdf`) : null;
  if (!job || !file || !fs.existsSync(file)) return res.status(404).json({ title: "Not Found", status: 404 });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", "attachment; filename=\"document.pdf\"; filename*=UTF-8''document.pdf");
  res.setHeader("Cache-Control", "private, no-store");
  fs.createReadStream(file).pipe(res);
});

// 확정 버전(또는 작성 중인 내용)을 Word(.docx) 또는 한글(.hwpx)로 내려받는다. 같은 문서 모델(services/docExport/model.ts)을 두 형식으로 그린다.
// 쪽 나눔·목차 쪽번호는 Word/한글이 다시 조판하므로 PDF와 다를 수 있다.
const OFFICE_FORMATS = {
  docx: { build: buildDocx, mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
  hwpx: { build: buildHwpx, mime: "application/hwp+zip" },
} as const;

for (const [ext, format] of Object.entries(OFFICE_FORMATS)) {
  for (const base of BASES) {
    exportRouter.get(`${base}/${ext}`, heavyLimiter, asyncHandler(async (req, res) => {
      const doc = await loadExportDoc(refOf(req));
      if (!doc) throw notFound();
      const file = await format.build(doc);
      res.setHeader("Content-Type", format.mime);
      res.setHeader("Content-Disposition", attachment(`${doc.filenameBase}.${ext}`));
      res.send(file);
    }));
  }
}

// 프로젝트의 작성 대상 문서를 한글 또는 Word로 모두 만들어 zip 하나로 내려받는다(작성 중인 내용 기준).
// 한도는 한 번으로 센다. 사용자마다 한 번에 하나만, 연결이 끊기면 남은 문서는 만들지 않는다.
const oneDocumentsZipPerUser = createExclusive(() => new HttpError(429, "이미 만들고 있는 문서 묶음이 있습니다. 끝난 뒤에 다시 시도해 주세요."));

exportRouter.get("/projects/:projectId/documents-export", heavyLimiter, asyncHandler(async (req, res) => {
  const format = req.query.format ?? "hwpx";
  if (format !== "hwpx" && format !== "docx") throw unprocessable("format은 hwpx 또는 docx입니다.");
  const projectId = req.params.projectId;
  const project = (await pool.query(`SELECT name FROM projects WHERE id = $1`, [projectId])).rows[0] as { name: string } | undefined;
  if (!project) throw notFound();
  let aborted = false;
  res.on("close", () => {
    if (!res.writableEnded) aborted = true;
  });
  const zip = await oneDocumentsZipPerUser(req.user!.id, () => buildDocumentsZip(projectId, project.name, format, () => aborted));
  void audit({ id: req.user?.id, role: req.user?.role }, "DOCUMENTS_EXPORTED", { targetType: "project", targetId: projectId, projectId, detail: { format, count: zip.count, failed: zip.failed } }, req.ip);
  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Content-Disposition", attachment(zip.filename));
  res.setHeader("Cache-Control", "private, no-store");
  res.send(zip.data);
}));
