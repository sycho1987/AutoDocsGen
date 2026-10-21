import { Request, Router } from "express";
import { heavyLimiter } from "../loginRateLimit";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { renderVersionPdf } from "../services/pdfExport";
import { renderVersionSlides, SLIDE_THEMES, SlideTheme } from "../services/slides";
import { buildDocx } from "../services/docExport/docx";
import { buildHwpx } from "../services/docExport/hwpx";
import { loadExportDoc } from "../services/docExport/model";
import { cleanupExports, EXPORT_DIR } from "../services/uploads";
import { DocRef } from "../render/data";

export const exportRouter = Router();

// 내보내기 대상은 확정 버전(/document-versions/:versionId/…) 또는 문서의 작성 중인 현재 내용(/documents/:documentId/…)이다.
// 작성 중인 내용은 확정·검토·승인 없이도 미리보기·내보내기를 할 수 있다(읽기 권한).
const BASES = ["/document-versions/:versionId", "/documents/:documentId"] as const;
const refOf = (req: Request): DocRef => (req.params.versionId ? req.params.versionId : { documentId: req.params.documentId });
const targetIdOf = (req: Request): string => req.params.versionId ?? req.params.documentId;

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
    const job: StoredJob = { id: jobId, documentVersionId: targetIdOf(req), draft: !req.params.versionId, status: "RENDERING", downloadUrl: null, userId: req.user!.id };
    jobs.set(jobId, job);
    res.status(202).json(publicJob(job));
    cleanupExports();

    try {
      const pdf = await renderVersionPdf(refOf(req));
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
      console.error(err);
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

// 발표자료(.pptx)로 내려받는다. 텍스트는 요점으로 줄이고 표·도식은 그대로 옮긴다(services/slides.ts).
for (const base of BASES) {
  exportRouter.get(`${base}/slides`, heavyLimiter, async (req, res) => {
    const requested = String(req.query.theme ?? "midnight");
    const theme = SLIDE_THEMES.find((t) => t.id === requested)?.id as SlideTheme | undefined;
    if (!theme) return res.status(422).json({ title: "Unprocessable Entity", status: 422, detail: `theme은 ${SLIDE_THEMES.map((t) => t.id).join(", ")} 중 하나여야 합니다.` });
    try {
      const result = await renderVersionSlides(refOf(req), theme);
      if (!result) return res.status(404).json({ title: "Not Found", status: 404 });
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.presentationml.presentation");
      res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(result.filename)}`);
      res.setHeader("X-Slide-Count", String(result.slideCount));
      res.send(result.pptx);
    } catch (err) {
      console.error(err);
      res.status(500).json({ title: "Internal Server Error", status: 500, detail: err instanceof Error ? err.message : String(err) });
    }
  });
}

// 확정 버전(또는 작성 중인 내용)을 Word(.docx) 또는 한글(.hwpx)로 내려받는다. 같은 문서 모델(services/docExport/model.ts)을 두 형식으로 그린다.
// 쪽 나눔·목차 쪽번호는 Word/한글이 다시 조판하므로 PDF와 다를 수 있다.
const OFFICE_FORMATS = {
  docx: { build: buildDocx, mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
  hwpx: { build: buildHwpx, mime: "application/hwp+zip" },
} as const;

for (const [ext, format] of Object.entries(OFFICE_FORMATS)) {
  for (const base of BASES) {
    exportRouter.get(`${base}/${ext}`, heavyLimiter, async (req, res) => {
      try {
        const doc = await loadExportDoc(refOf(req));
        if (!doc) return res.status(404).json({ title: "Not Found", status: 404 });
        const file = await format.build(doc);
        res.setHeader("Content-Type", format.mime);
        res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(`${doc.filenameBase}.${ext}`)}`);
        res.send(file);
      } catch (err) {
        console.error(err);
        res.status(500).json({ title: "Internal Server Error", status: 500 });
      }
    });
  }
}
