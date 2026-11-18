import { Router } from "express";
import { z } from "zod";
import { pool } from "../db";
import { readDataRows } from "../services/excel";
import { sheetUpload, withSpreadsheet } from "../services/uploads";
import { asyncHandler, parseBody, unprocessable } from "../http";
import { deviceInProject } from "../services/ownership";

// 외부 라이브러리·산출 파일·소프트웨어 카탈로그. 장비와 CSC/CSU는 devices.ts.
export const artifactsRouter = Router({ caseSensitive: true });

const LIBRARY_TYPES = ["COMMERCIAL", "OPEN_SOURCE", "REUSE_SPEC", "REUSE_ASSET", "GOVERNMENT_FURNISHED", "OTHER"] as const;

// ---------------- External libraries ----------------

const ExternalLibraryCreate = z.object({
  deviceId: z.string().optional(),
  name: z.string().min(1),
  version: z.string().optional(),
  libraryType: z.enum(LIBRARY_TYPES),
});

artifactsRouter.get("/projects/:projectId/external-libraries", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT el.id, el.device_id AS "deviceId", el.name, el.version, el.library_type AS "libraryType"
     FROM external_libraries el JOIN devices d ON d.id = el.device_id
     WHERE d.project_id = $1 ORDER BY el.name`,
    [req.params.projectId]
  );
  res.json(rows);
}));

artifactsRouter.post("/projects/:projectId/external-libraries", asyncHandler(async (req, res) => {
  const d = parseBody(ExternalLibraryCreate, req.body);
  if (d.deviceId && !(await deviceInProject(d.deviceId, req.params.projectId))) throw unprocessable("CSCI/장비가 이 프로젝트의 것이 아닙니다.");
  const { rows } = await pool.query(
    `INSERT INTO external_libraries (device_id, name, version, library_type) VALUES ($1,$2,$3,$4)
     RETURNING id, device_id AS "deviceId", name, version, library_type AS "libraryType"`,
    [d.deviceId ?? null, d.name, d.version ?? null, d.libraryType]
  );
  res.status(201).json(rows[0]);
}));

// ---------------- Artifact files (SPS 2장) ----------------

artifactsRouter.get("/projects/:projectId/artifact-files", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT af.id, af.device_id AS "deviceId", af.filename, af.version, af.checksum, af.loc
     FROM artifact_files af JOIN devices d ON d.id = af.device_id
     WHERE d.project_id = $1 ORDER BY af.filename`,
    [req.params.projectId]
  );
  res.json(rows);
}));

// 별첨1-15 "실행파일/원시파일목록" 중 filename/version/checksum/loc만 현재 스키마에 존재한다.
// size, 생성·수정일, 기능설명, SW구분 컬럼은 아직 매핑할 데이터베이스 필드가 없어 가져오지 않는다.
artifactsRouter.post("/projects/:projectId/artifact-files/import", sheetUpload.single("file"), asyncHandler(async (req, res) => {
  const rows = await withSpreadsheet(req.file, readDataRows);
  let importedCount = 0;
  const skippedRows: { row: number; reason: string }[] = [];
  for (const row of rows) {
    const [deviceId, filename, version, checksum, locRaw] = row.cells;
    if (!deviceId || !filename) {
      skippedRows.push({ row: row.number, reason: "device_id 또는 filename 누락" });
      continue;
    }
    if (!(await deviceInProject(deviceId, req.params.projectId))) {
      skippedRows.push({ row: row.number, reason: "이 프로젝트에 없는 device_id" });
      continue;
    }
    const loc = locRaw ? parseInt(locRaw, 10) : null;
    await pool.query(
      `INSERT INTO artifact_files (device_id, filename, version, checksum, loc) VALUES ($1,$2,$3,$4,$5)`,
      [deviceId, filename, version || null, checksum || null, Number.isFinite(loc) ? loc : null]
    );
    importedCount += 1;
  }
  res.json({ importedCount, skippedRows });
}));

// ---------------- Software catalog (SCS) ----------------

artifactsRouter.get("/projects/:projectId/software-catalog", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, project_id AS "projectId", device_id AS "deviceId", external_library_id AS "externalLibraryId", notes
     FROM software_catalog_items WHERE project_id = $1`,
    [req.params.projectId]
  );
  res.json(rows);
}));
