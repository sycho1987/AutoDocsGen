import { Router } from "express";
import { pool } from "../db";
import { asyncHandler, HttpError, notFound, unprocessable } from "../http";
import { createHeavyLimiter, heavyLimiter } from "../loginRateLimit";
import { audit } from "../services/audit";
import { buildDiagramZip, diagramBaseName, diagramPng, diagramSvg, documentLabel, listProjectDiagrams, loadDiagramBlock, safeName } from "../services/diagramExport";

// 도식 이미지 내보내기(최신 저장본 기준). 접근 규칙은 access.ts:
//  - /projects/:id/diagrams(…/export): 프로젝트 읽기 권한(READ)
//  - /blocks/:id/diagram-image: 블록이 속한 프로젝트의 읽기 권한(READ)
export const diagramExportRouter = Router();

// PNG 한 장은 일괄 zip보다 가볍지만 Chrome을 쓰므로 별도 한도를 둔다(사용자별 5분 120회).
const imageLimiter = createHeavyLimiter({ max: 120 });

// RFC 5987: encodeURIComponent가 남기는 ' ( ) * 도 인코딩해야 캡션에 따옴표가 있어도 이름이 깨지지 않는다.
const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
// 일괄 내보내기는 사용자마다 한 번에 하나만(같은 사람이 여러 건을 동시에 걸어 렌더링을 독점하지 못하게).
const zipping = new Set<string>();

const attachment = (filename: string) =>
  `attachment; filename*=UTF-8''${encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;

diagramExportRouter.get("/projects/:projectId/diagrams", asyncHandler(async (req, res) => {
  res.json(await listProjectDiagrams(req.params.projectId));
}));

diagramExportRouter.get("/projects/:projectId/diagrams/export", heavyLimiter, asyncHandler(async (req, res) => {
  const projectId = req.params.projectId;
  const project = (await pool.query(`SELECT name FROM projects WHERE id = $1`, [projectId])).rows[0] as { name: string } | undefined;
  if (!project) throw notFound();
  const documentId = typeof req.query.documentId === "string" && req.query.documentId ? req.query.documentId : undefined;
  if (documentId && !isUuid(documentId)) throw notFound();
  if (documentId) {
    // 다른 프로젝트의 문서 id를 끼워 넣지 못하게 한다.
    const doc = (await pool.query(`SELECT 1 FROM project_documents WHERE id = $1 AND project_id = $2`, [documentId, projectId])).rows[0];
    if (!doc) throw notFound();
  }
  const includeSamples = req.query.includeSamples === "1" || req.query.includeSamples === "true";
  const who = req.user?.id ?? req.ip ?? "unknown";
  if (zipping.has(who)) throw new HttpError(429, "이미 만들고 있는 도식 내보내기가 있습니다. 끝난 뒤에 다시 시도해 주세요.");
  zipping.add(who);
  // 내려받기를 취소하거나 연결이 끊기면 남은 도식은 그리지 않는다.
  let aborted = false;
  res.on("close", () => {
    if (!res.writableEnded) aborted = true;
  });
  let zip;
  try {
    zip = await buildDiagramZip(projectId, project.name, { documentId, includeSamples, isAborted: () => aborted });
  } finally {
    zipping.delete(who);
  }
  void audit(
    { id: req.user?.id, role: req.user?.role },
    "DIAGRAMS_EXPORTED",
    { targetType: "project", targetId: projectId, projectId, detail: { count: zip.count, failed: zip.failed, documentId, includeSamples } },
    req.ip
  );
  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Content-Disposition", attachment(zip.filename));
  res.send(zip.data);
}));

diagramExportRouter.get("/blocks/:blockId/diagram-image", imageLimiter, asyncHandler(async (req, res) => {
  const format = req.query.format ?? "png";
  if (format !== "svg" && format !== "png") throw unprocessable("format은 svg 또는 png입니다.");
  const d = await loadDiagramBlock(req.params.blockId);
  const filename = `${safeName(documentLabel(d), 40)}_${diagramBaseName(d)}.${format}`;
  res.setHeader("Content-Disposition", attachment(filename));
  res.setHeader("Cache-Control", "private, no-store");
  if (format === "svg") {
    // 서버가 그린 SVG지만, 혹시 브라우저로 바로 열려도 스크립트가 돌지 않게 막는다.
    res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.type("image/svg+xml; charset=utf-8").send(await diagramSvg(d.payload));
  } else {
    res.type("image/png").send(await diagramPng(d.payload));
  }
}));
