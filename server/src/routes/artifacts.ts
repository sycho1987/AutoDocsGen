import { Router } from "express";
import { z } from "zod";
import { pool } from "../db";
import { readTable } from "../services/excel";
import { sheetUpload, withSpreadsheet } from "../services/uploads";
import { asyncHandler, attachment, conflictOnUnique, notFound, parseBody, unprocessable, updateSet, withTransaction } from "../http";
import { deviceInProject } from "../services/ownership";
import { refreshSoftwareBlocks } from "../services/generators";
import {
  buildFilesWorkbook, buildInstalledSoftwareWorkbook, FILE_COLUMNS_SQL, FILE_DB, FILE_KINDS, FileKind, LIBRARY_COLUMNS_SQL, LIBRARY_TYPES, listFiles, listLibraries,
  INT_MAX, nextLibraryCode, ORIGINS, parseFileTable, SW_KINDS,
} from "../services/installedSoftware";

// 탑재 SW 목록: 외부 라이브러리(여러 디바이스에 적용)와 디바이스(CSCI)별 산출 파일 목록, 별첨1-17 체계 탑재 SW 목록 엑셀.
// 규칙·표 정의는 services/installedSoftware.ts. 바뀌면 SPS·SCS의 자동 생성 표를 갱신한다. 장비와 CSC/CSU는 devices.ts.
export const artifactsRouter = Router({ caseSensitive: true });

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const text = (max = 500) => z.string().trim().max(max).nullable().optional();
const int = z.number().int().min(0).max(1e12).nullable().optional(); // BIGINT 칸(파일 크기)
const int32 = z.number().int().min(0).max(INT_MAX).nullable().optional(); // INT 칸(순번·라인수)

const projectOfLibrary = async (libraryId: string) => (await pool.query(`SELECT project_id AS p FROM external_libraries WHERE id = $1`, [libraryId])).rows[0]?.p as string | undefined;
const projectOfFile = async (fileId: string) =>
  (await pool.query(`SELECT d.project_id AS p FROM artifact_files af JOIN devices d ON d.id = af.device_id WHERE af.id = $1`, [fileId])).rows[0]?.p as string | undefined;

/** 적용 디바이스가 모두 이 프로젝트의 것인지 확인한다(다른 프로젝트의 장비를 끼워 넣지 못하게). */
async function assertDevices(projectId: string, deviceIds: string[]) {
  for (const id of deviceIds) if (!(await deviceInProject(id, projectId))) throw unprocessable(`디바이스 ${id}은(는) 이 프로젝트의 것이 아닙니다.`);
}

// ---------------- 외부 라이브러리 ----------------

const LibraryFields = {
  code: text(50),
  name: z.string().trim().min(1).max(300),
  version: text(100),
  libraryType: z.enum(LIBRARY_TYPES),
  manufacturer: text(),
  origin: z.enum(ORIGINS).nullable().optional(),
  swKind: z.enum(SW_KINDS).nullable().optional(),
  language: text(100),
  loc: int32,
  supplier: text(),
  supplyForm: text(),
  license: text(),
  notes: text(2000),
  deviceIds: z.array(z.string().min(1).max(100)).max(200).optional(),
};
const LibraryCreate = z.object(LibraryFields);
const LibraryUpdate = z.object({ ...LibraryFields, name: LibraryFields.name.optional(), libraryType: LibraryFields.libraryType.optional() });

const libraryRow = async (id: string) => {
  const row = (await pool.query(`SELECT ${LIBRARY_COLUMNS_SQL}, el.project_id AS "projectId" FROM external_libraries el WHERE el.id = $1`, [id])).rows[0];
  return (await listLibraries(pool, row.projectId)).find((l) => l.id === id);
};

async function setDevices(client: { query: typeof pool.query }, libraryId: string, deviceIds: string[]) {
  await client.query(`DELETE FROM external_library_devices WHERE library_id = $1`, [libraryId]);
  for (const d of [...new Set(deviceIds)]) await client.query(`INSERT INTO external_library_devices (library_id, device_id) VALUES ($1,$2)`, [libraryId, d]);
}

artifactsRouter.get("/projects/:projectId/external-libraries", asyncHandler(async (req, res) => {
  res.json(await listLibraries(pool, req.params.projectId));
}));

artifactsRouter.post("/projects/:projectId/external-libraries", asyncHandler(async (req, res) => {
  const d = parseBody(LibraryCreate, req.body);
  const { projectId } = req.params;
  await assertDevices(projectId, d.deviceIds ?? []);
  const id = await withTransaction(async (client) => {
    const code = d.code || (await nextLibraryCode(client, projectId));
    const row = (
      await client.query(
        `INSERT INTO external_libraries (project_id, code, name, version, library_type, manufacturer, origin, sw_kind, language, loc, supplier, supply_form, license, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
        [projectId, code, d.name, d.version ?? null, d.libraryType, d.manufacturer ?? null, d.origin ?? null, d.swKind ?? null, d.language ?? null, d.loc ?? null, d.supplier ?? null, d.supplyForm ?? null, d.license ?? null, d.notes ?? null]
      )
    ).rows[0];
    await setDevices(client, row.id, d.deviceIds ?? []);
    return row.id as string;
  }).catch(conflictOnUnique("같은 식별자의 외부 라이브러리가 이미 있습니다."));
  await refreshSoftwareBlocks(projectId);
  res.status(201).json(await libraryRow(id));
}));

artifactsRouter.patch("/external-libraries/:libraryId", asyncHandler(async (req, res) => {
  const d = parseBody(LibraryUpdate, req.body);
  const projectId = await projectOfLibrary(req.params.libraryId);
  if (!projectId) throw notFound();
  if (d.deviceIds) await assertDevices(projectId, d.deviceIds);
  await withTransaction(async (client) => {
    const u = updateSet({
      code: d.code === "" ? null : d.code, // 빈 식별자는 "없음"(만들 때 빈 값은 자동 번호)
      name: d.name, version: d.version, library_type: d.libraryType, manufacturer: d.manufacturer, origin: d.origin, sw_kind: d.swKind,
      language: d.language, loc: d.loc, supplier: d.supplier, supply_form: d.supplyForm, license: d.license, notes: d.notes,
    });
    if (!u.empty) await client.query(`UPDATE external_libraries SET ${u.sql} WHERE id = ${u.next()}`, [...u.values, req.params.libraryId]);
    if (d.deviceIds) await setDevices(client, req.params.libraryId, d.deviceIds);
  }).catch(conflictOnUnique("같은 식별자의 외부 라이브러리가 이미 있습니다."));
  await refreshSoftwareBlocks(projectId);
  res.json(await libraryRow(req.params.libraryId));
}));

artifactsRouter.delete("/external-libraries/:libraryId", asyncHandler(async (req, res) => {
  const projectId = await projectOfLibrary(req.params.libraryId);
  if (!projectId) throw notFound();
  await pool.query(`DELETE FROM external_libraries WHERE id = $1`, [req.params.libraryId]);
  await refreshSoftwareBlocks(projectId);
  res.status(204).end();
}));

// ---------------- 산출 파일 목록(SPS 2.1~2.3) ----------------

const FileQuery = z.object({ deviceId: z.string().min(1).max(100).optional(), kind: z.enum(FILE_KINDS).optional() });
const FileFields = {
  deviceId: z.string().min(1).max(100),
  kind: z.enum(FILE_KINDS),
  seq: int32,
  filename: z.string().trim().min(1).max(500),
  version: text(100),
  sizeBytes: int,
  checksum: text(200),
  fileDate: text(50),
  loc: int32,
  swPartNo: text(200),
  description: text(2000),
  swCategory: text(100),
  notes: text(2000),
};
const FileCreate = z.object(FileFields);
const FileUpdate = z.object({ ...FileFields, deviceId: FileFields.deviceId.optional(), kind: FileFields.kind.optional(), filename: FileFields.filename.optional() });

const fileRow = async (id: string) => (await pool.query(`SELECT ${FILE_COLUMNS_SQL} FROM artifact_files af WHERE af.id = $1`, [id])).rows[0];
const dbValues = (d: Record<string, unknown>) => Object.fromEntries(Object.entries(FILE_DB).map(([field, col]) => [col, d[field]]));

artifactsRouter.get("/projects/:projectId/artifact-files", asyncHandler(async (req, res) => {
  const q = parseBody(FileQuery, req.query);
  res.json(await listFiles(pool, req.params.projectId, q));
}));

artifactsRouter.post("/projects/:projectId/artifact-files", asyncHandler(async (req, res) => {
  const d = parseBody(FileCreate, req.body);
  const { projectId } = req.params;
  await assertDevices(projectId, [d.deviceId]);
  const seq = d.seq ?? Number((await pool.query(`SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM artifact_files WHERE device_id = $1 AND kind = $2`, [d.deviceId, d.kind])).rows[0].n);
  const cols = { ...dbValues(d), seq, device_id: d.deviceId, kind: d.kind };
  const names = Object.keys(cols);
  const id = (await pool.query(`INSERT INTO artifact_files (${names.join(", ")}) VALUES (${names.map((_, i) => `$${i + 1}`).join(",")}) RETURNING id`, names.map((n) => (cols as Record<string, unknown>)[n] ?? null))).rows[0].id;
  await refreshSoftwareBlocks(projectId);
  res.status(201).json(await fileRow(id));
}));

artifactsRouter.patch("/artifact-files/:fileId", asyncHandler(async (req, res) => {
  const d = parseBody(FileUpdate, req.body);
  const projectId = await projectOfFile(req.params.fileId);
  if (!projectId) throw notFound();
  if (d.deviceId) await assertDevices(projectId, [d.deviceId]);
  const u = updateSet({ ...dbValues(d), device_id: d.deviceId, kind: d.kind });
  if (u.empty) throw unprocessable("수정할 필드가 없습니다.");
  await pool.query(`UPDATE artifact_files SET ${u.sql} WHERE id = ${u.next()}`, [...u.values, req.params.fileId]);
  await refreshSoftwareBlocks(projectId);
  res.json(await fileRow(req.params.fileId));
}));

artifactsRouter.delete("/artifact-files/:fileId", asyncHandler(async (req, res) => {
  const projectId = await projectOfFile(req.params.fileId);
  if (!projectId) throw notFound();
  await pool.query(`DELETE FROM artifact_files WHERE id = $1`, [req.params.fileId]);
  await refreshSoftwareBlocks(projectId);
  res.status(204).end();
}));

const DeviceKind = z.object({ deviceId: z.string().min(1).max(100), kind: z.enum(FILE_KINDS) });

// 디바이스·종류의 파일 목록을 SPS 표와 같은 열의 엑셀로 내려받는다(목록이 비면 빈 양식).
artifactsRouter.get("/projects/:projectId/artifact-files/export", asyncHandler(async (req, res) => {
  const { deviceId, kind } = parseBody(DeviceKind, req.query);
  await assertDevices(req.params.projectId, [deviceId]);
  const wb = await buildFilesWorkbook(await listFiles(pool, req.params.projectId, { deviceId, kind }), kind);
  res.setHeader("Content-Type", XLSX);
  res.setHeader("Content-Disposition", attachment(`${deviceId}_${kind.toLowerCase()}_files.xlsx`.replace(/[\\/:*?"<>|\s]+/g, "_")));
  await wb.xlsx.write(res);
  res.end();
}));

// 엑셀을 올리면 그 디바이스·종류의 파일 목록을 통째로 바꾼다(머리글 이름으로 열을 찾는다). 건너뛴 행과 이유를 돌려준다.
artifactsRouter.post("/projects/:projectId/artifact-files/import", sheetUpload.single("file"), asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  // 검사는 withSpreadsheet 안에서 한다(거절해도 올라온 임시 파일을 지우도록).
  const { deviceId, kind, table } = await withSpreadsheet(req.file, async (filePath) => {
    const dk = parseBody(DeviceKind, req.body);
    await assertDevices(projectId, [dk.deviceId]);
    return { ...dk, table: await readTable(filePath) };
  });
  if (!table) throw unprocessable("시트가 없습니다.");
  let parsed: ReturnType<typeof parseFileTable>;
  try {
    parsed = parseFileTable(kind as FileKind, table);
  } catch (err) {
    throw unprocessable(err instanceof Error ? err.message : "엑셀을 읽지 못했습니다.");
  }
  if (parsed.rows.length > 20000) throw unprocessable("한 번에 2만 행까지 올릴 수 있습니다.");
  await withTransaction(async (client) => {
    await client.query(`DELETE FROM artifact_files WHERE device_id = $1 AND kind = $2`, [deviceId, kind]);
    for (const [i, r] of parsed.rows.entries()) {
      const cols = { ...dbValues(r as unknown as Record<string, unknown>), seq: r.seq ?? i + 1, device_id: deviceId, kind };
      const names = Object.keys(cols);
      await client.query(`INSERT INTO artifact_files (${names.join(", ")}) VALUES (${names.map((_, k) => `$${k + 1}`).join(",")})`, names.map((n) => (cols as Record<string, unknown>)[n] ?? null));
    }
  });
  await refreshSoftwareBlocks(projectId);
  res.json({ importedCount: parsed.rows.length, skippedRows: parsed.skipped });
}));

// ---------------- 별첨1-17 체계 탑재 SW 목록 ----------------

artifactsRouter.get("/projects/:projectId/installed-software.xlsx", asyncHandler(async (req, res) => {
  const wb = await buildInstalledSoftwareWorkbook(pool, req.params.projectId);
  res.setHeader("Content-Type", XLSX);
  res.setHeader("Content-Disposition", attachment("체계_탑재_SW_목록.xlsx"));
  await wb.xlsx.write(res);
  res.end();
}));
