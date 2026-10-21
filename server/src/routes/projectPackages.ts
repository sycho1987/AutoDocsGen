import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { accessOf } from "../access";
import { pool } from "../db";
import { asyncHandler, HttpError, notFound, parseBody, unprocessable } from "../http";
import { heavyLimiter } from "../loginRateLimit";
import { audit, auditReq } from "../services/audit";
import { buildProjectPackage } from "../services/projectPackage/export";
import { parsePackage, relatedProjects, runImport } from "../services/projectPackage/import";
import { LIMITS } from "../services/projectPackage/spec";

// 프로젝트 이전(내보내기·가져오기·병합). 접근 규칙은 access.ts:
//  - GET  /projects/:id/package        프로젝트 소유자(또는 전체 관리자) — 감사 기록·참여자 정보까지 담긴 전체 사본이라 읽기 권한만으로는 받을 수 없다
//  - POST /project-imports/preview     프로젝트를 만들 수 있는 역할 — 아무것도 저장하지 않고 결과만 보여 준다
//  - POST /project-imports             같은 권한. 합치기(merge)는 대상 프로젝트의 소유자(또는 전체 관리자)만
export const projectPackagesRouter = Router();

const limiter = heavyLimiter; // 사용자별 5분 30회(HEAVY_RATE_MAX)
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: LIMITS.maxFileBytes, files: 1 } });

const attachment = (filename: string) =>
  `attachment; filename*=UTF-8''${encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
const safe = (s: string) => s.replace(/[\\/:*?"<>|\r\n]+/g, "_").trim().slice(0, 80) || "project";
const stamp = () => new Date().toISOString().slice(0, 10).replace(/-/g, "");

// 한 사람이 동시에 하나만(메모리를 많이 쓰는 작업)
const busy = new Set<string>();
async function exclusive<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  if (busy.has(userId)) throw unprocessable("이전 작업이 아직 끝나지 않았습니다. 끝난 뒤에 다시 시도해 주세요.");
  busy.add(userId);
  try {
    return await fn();
  } finally {
    busy.delete(userId);
  }
}

projectPackagesRouter.get("/projects/:projectId/package", limiter, asyncHandler(async (req, res) => {
  const user = req.user!;
  const who = (await pool.query(`SELECT name FROM users WHERE id = $1`, [user.id])).rows[0] as { name?: string } | undefined;
  const pkg = await exclusive(user.id, () => buildProjectPackage(req.params.projectId, { exportedBy: who?.name ?? undefined }));
  await auditReq(req, "PROJECT_PACKAGE_EXPORTED", { targetType: "project", targetId: req.params.projectId, projectId: req.params.projectId, detail: { counts: pkg.manifest.counts, bytes: pkg.buffer.length } });
  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Content-Disposition", attachment(`${safe(pkg.projectName)}_이전파일_${stamp()}.zip`));
  res.setHeader("Cache-Control", "no-store");
  res.send(pkg.buffer);
}));

const ImportFields = z.object({
  mode: z.enum(["new", "merge"]).default("new"),
  policy: z.enum(["newer", "local", "incoming"]).default("newer"),
  targetProjectId: z.string().uuid().optional(),
  newName: z.string().trim().min(1).max(200).optional(),
});

async function prepare(req: import("express").Request) {
  if (!req.file) throw unprocessable("이전 파일(zip)을 선택하세요.");
  const fields = parseBody(ImportFields, { ...req.body, targetProjectId: req.body?.targetProjectId || undefined, newName: req.body?.newName || undefined });
  const user = req.user!;
  if (fields.mode === "merge") {
    if (!fields.targetProjectId) throw unprocessable("합칠 프로젝트를 선택하세요.");
    const access = await accessOf(user.id, user.role, fields.targetProjectId);
    if (!access) throw notFound(); // 존재를 알리지 않는다
    if (!access.isOwner) throw new HttpError(403, "프로젝트 소유자(또는 관리자)만 이전 파일을 합칠 수 있습니다.");
  }
  const pkg = await parsePackage(req.file.buffer);
  return { fields, pkg, user };
}

projectPackagesRouter.post("/project-imports/preview", limiter, upload.single("package"), asyncHandler(async (req, res) => {
  const { fields, pkg, user } = await prepare(req);
  const report = await exclusive(user.id, () => runImport(pkg, { ...fields, importer: { id: user.id } }, true));
  const related = await relatedProjects(pkg.data.project.id, user);
  res.setHeader("Cache-Control", "no-store");
  res.json({ report, related, package: { projectName: report.package.projectName, exportedAt: report.package.exportedAt, exportedBy: report.package.exportedBy, counts: pkg.manifest.counts ?? {} } });
}));

projectPackagesRouter.post("/project-imports", limiter, upload.single("package"), asyncHandler(async (req, res) => {
  const { fields, pkg, user } = await prepare(req);
  const report = await exclusive(user.id, () => runImport(pkg, { ...fields, importer: { id: user.id } }, false));
  await audit({ id: user.id, role: user.role }, fields.mode === "new" ? "PROJECT_IMPORTED" : "PROJECT_MERGED", {
    targetType: "project", targetId: report.project.id, projectId: report.project.id,
    detail: { source: report.package, policy: report.policy, conflicts: report.conflicts.length, counts: Object.fromEntries(Object.entries(report.counts).map(([k, v]) => [k, v.added + v.updated])) },
  }, req.ip);
  res.status(fields.mode === "new" ? 201 : 200).json({ report });
}));
