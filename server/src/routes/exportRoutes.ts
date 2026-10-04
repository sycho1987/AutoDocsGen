import { Router } from "express";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { renderVersionPdf } from "../services/pdfExport";
import { renderVersionSlides, SLIDE_THEMES, SlideTheme } from "../services/slides";

export const exportRouter = Router();

const UPLOAD_DIR = path.join(__dirname, "..", "..", "uploads");

interface ExportJob {
  id: string;
  documentVersionId: string;
  status: "QUEUED" | "RENDERING" | "DONE" | "FAILED";
  downloadUrl: string | null;
  error?: string;
}

// 잡 상태는 메모리에만 보관한다(서버 재시작 시 사라짐) — 이 시스템의 유일한 비동기 잡이라 별도 큐/저장소 없이도 충분하다.
const jobs = new Map<string, ExportJob>();

exportRouter.post("/document-versions/:versionId/exports", async (req, res) => {
  const jobId = crypto.randomUUID();
  const job: ExportJob = { id: jobId, documentVersionId: req.params.versionId, status: "RENDERING", downloadUrl: null };
  jobs.set(jobId, job);
  res.status(202).json(job);

  try {
    const pdf = await renderVersionPdf(req.params.versionId);
    if (!pdf) {
      job.status = "FAILED";
      job.error = "문서 버전을 찾을 수 없습니다.";
      return;
    }
    const filename = `export-${jobId}.pdf`;
    fs.writeFileSync(path.join(UPLOAD_DIR, filename), pdf);
    job.status = "DONE";
    job.downloadUrl = `/uploads/${filename}`;
  } catch (err) {
    job.status = "FAILED";
    job.error = err instanceof Error ? err.message : String(err);
    console.error(err);
  }
});

exportRouter.get("/exports/:jobId", (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job) return res.status(404).json({ title: "Not Found", status: 404 });
  res.json(job);
});

// 확정 버전을 발표자료(.pptx)로 내려받는다. 텍스트는 요점으로 줄이고 표·도식은 그대로 옮긴다(services/slides.ts).
exportRouter.get("/document-versions/:versionId/slides", async (req, res) => {
  const requested = String(req.query.theme ?? "midnight");
  const theme = SLIDE_THEMES.find((t) => t.id === requested)?.id as SlideTheme | undefined;
  if (!theme) return res.status(422).json({ title: "Unprocessable Entity", status: 422, detail: `theme은 ${SLIDE_THEMES.map((t) => t.id).join(", ")} 중 하나여야 합니다.` });
  try {
    const result = await renderVersionSlides(req.params.versionId, theme);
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
