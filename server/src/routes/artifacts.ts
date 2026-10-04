import { Router } from "express";
import { z } from "zod";
import multer from "multer";
import path from "path";
import { pool } from "../db";
import { readDataRows } from "../services/excel";
import { refreshStructureBlocks } from "../services/generators";
import { asyncHandler, conflict, conflictOnUnique, notFound, parseBody, unprocessable, withTransaction } from "../http";

export const artifactsRouter = Router();

const UPLOAD_DIR = path.join(__dirname, "..", "..", "uploads");
const upload = multer({ dest: UPLOAD_DIR, limits: { fileSize: 10 * 1024 * 1024 } });

const LIBRARY_TYPES = ["COMMERCIAL", "OPEN_SOURCE", "REUSE_SPEC", "REUSE_ASSET", "GOVERNMENT_FURNISHED", "OTHER"] as const;

// ---------------- Devices ----------------

const DeviceCreate = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  drawingNo: z.string().optional(),
  partNo: z.string().optional(),
  // 하드웨어 패밀리 트리의 상위 장비(같은 프로젝트의 장비 id). 없으면 최상위.
  parentDeviceId: z.string().min(1).optional(),
});

const DeviceUpdate = z.object({
  // 식별자(id) 변경. 이 장비를 가리키는 모든 데이터(CSC/CSU, 전용 문서, 하위 장비, 추적 연결 등)가 새 식별자로 옮겨진다.
  id: z.string().trim().min(1).optional(),
  name: z.string().min(1).optional(),
  parentDeviceId: z.string().min(1).nullable().optional(),
});

const DEVICE_COLUMNS = `id, project_id AS "projectId", name, drawing_no AS "drawingNo", part_no AS "partNo", parent_device_id AS "parentDeviceId"`;

/** 상위 장비가 같은 프로젝트에 있는지, 순환(자기 자신·자손을 상위로 지정)이 생기지 않는지 확인한다. */
async function assertValidParent(projectId: string, deviceId: string, parentId: string): Promise<void> {
  if (parentId === deviceId) throw unprocessable("장비 자신을 상위 장비로 지정할 수 없습니다.");
  const rows = (await pool.query(`SELECT id, parent_device_id AS "parentId" FROM devices WHERE project_id = $1`, [projectId])).rows as { id: string; parentId: string | null }[];
  const byId = new Map(rows.map((r) => [r.id, r.parentId]));
  if (!byId.has(parentId)) throw unprocessable("상위 장비는 같은 프로젝트에 등록된 장비여야 합니다.");
  for (let cur: string | null | undefined = parentId, guard = 0; cur && guard < 1000; cur = byId.get(cur), guard++) {
    if (cur === deviceId) throw unprocessable("자신의 하위 장비를 상위 장비로 지정할 수 없습니다(순환).");
  }
}

artifactsRouter.get("/projects/:projectId/devices", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${DEVICE_COLUMNS} FROM devices WHERE project_id = $1 ORDER BY id`,
    [req.params.projectId]
  );
  res.json(rows);
}));

artifactsRouter.post("/projects/:projectId/devices", asyncHandler(async (req, res) => {
  const d = parseBody(DeviceCreate, req.body);
  if (d.parentDeviceId) await assertValidParent(req.params.projectId, d.id, d.parentDeviceId);
  const { rows } = await pool.query(
    `INSERT INTO devices (id, project_id, name, drawing_no, part_no, parent_device_id) VALUES ($1,$2,$3,$4,$5,$6)
     RETURNING ${DEVICE_COLUMNS}`,
    [d.id, req.params.projectId, d.name, d.drawingNo ?? null, d.partNo ?? null, d.parentDeviceId ?? null]
  );
  await refreshStructureBlocks(req.params.projectId);
  res.status(201).json(rows[0]);
}));

// device_id로 장비를 가리키는 테이블들(식별자 변경 시 함께 옮긴다). 새 테이블이 장비를 참조하면 여기에 추가한다.
const DEVICE_REFERENCES = ["project_documents", "software_units", "external_libraries", "artifact_files", "classification_identifiers", "software_catalog_items", "traceability_links"];

artifactsRouter.patch("/projects/:projectId/devices/:deviceId", asyncHandler(async (req, res) => {
  const { projectId, deviceId } = req.params;
  const d = parseBody(DeviceUpdate, req.body);
  if (d.id === undefined && d.name === undefined && d.parentDeviceId === undefined) throw unprocessable("수정할 필드가 없습니다.");
  const exists = (await pool.query(`SELECT 1 FROM devices WHERE id = $1 AND project_id = $2`, [deviceId, projectId])).rows[0];
  if (!exists) throw notFound();
  const newId = d.id && d.id !== deviceId ? d.id : undefined;
  if (newId && (await pool.query(`SELECT 1 FROM devices WHERE id = $1`, [newId])).rows[0]) throw conflict(`식별자 '${newId}'은(는) 이미 사용 중입니다.`);
  // 상위 장비 검사는 식별자 변경 전의 id 기준(자기 자신·자손 금지). 상위가 곧 바뀔 id 자신이면 거절된다.
  if (d.parentDeviceId) await assertValidParent(projectId, deviceId, d.parentDeviceId);

  const rows = await withTransaction(async (client) => {
    let currentId = deviceId;
    if (newId) {
      // 기본키(id)를 바꾸려면 새 행을 만든 뒤 참조를 옮기고 옛 행을 지운다(참조 제약을 지키기 위한 순서).
      await client.query(
        `INSERT INTO devices (id, project_id, name, drawing_no, part_no, parent_device_id, created_at)
         SELECT $1, project_id, name, drawing_no, part_no, parent_device_id, created_at FROM devices WHERE id = $2`,
        [newId, deviceId]
      );
      for (const table of DEVICE_REFERENCES) await client.query(`UPDATE ${table} SET device_id = $1 WHERE device_id = $2`, [newId, deviceId]);
      await client.query(`UPDATE devices SET parent_device_id = $1 WHERE parent_device_id = $2`, [newId, deviceId]);
      await client.query(`DELETE FROM devices WHERE id = $1`, [deviceId]);
      currentId = newId;
    }
    const sets: string[] = [];
    const values: unknown[] = [];
    if (d.name !== undefined) {
      values.push(d.name);
      sets.push(`name = $${values.length}`);
    }
    if (d.parentDeviceId !== undefined) {
      values.push(d.parentDeviceId);
      sets.push(`parent_device_id = $${values.length}`);
    }
    if (sets.length) {
      values.push(currentId);
      await client.query(`UPDATE devices SET ${sets.join(", ")} WHERE id = $${values.length}`, values);
    }
    return (await client.query(`SELECT ${DEVICE_COLUMNS} FROM devices WHERE id = $1`, [currentId])).rows;
  }).catch(conflictOnUnique("같은 식별자의 장비나 문서가 이미 있습니다."));
  await refreshStructureBlocks(projectId);
  res.json(rows[0]);
}));

// CSCI/장비 삭제. 딸린 데이터가 있으면(CSC/CSU, 이 CSCI 전용 문서, 하위 장비) 먼저 영향을 알려 주고(409),
// ?confirm=true로 다시 요청해야 지운다. 전용 문서(버전·서명 포함)와 CSC/CSU는 함께 삭제되고,
// 하위 장비는 최상위로 올라오며, 추적 연결은 장비 지정만 풀린다.
artifactsRouter.delete("/projects/:projectId/devices/:deviceId", asyncHandler(async (req, res) => {
  const { projectId, deviceId } = req.params;
  const device = (await pool.query(`SELECT id, name FROM devices WHERE id = $1 AND project_id = $2`, [deviceId, projectId])).rows[0];
  if (!device) throw notFound();
  const count = async (sql: string) => Number((await pool.query(sql, [deviceId])).rows[0].n);
  const units = await count(`SELECT COUNT(*) AS n FROM software_units WHERE device_id = $1`);
  const docs = await count(`SELECT COUNT(*) AS n FROM project_documents WHERE device_id = $1`);
  const children = await count(`SELECT COUNT(*) AS n FROM devices WHERE parent_device_id = $1`);
  if ((units || docs || children) && req.query.confirm !== "true") {
    const parts = [units && `CSC/CSU ${units}개`, docs && `이 CSCI 전용 문서 ${docs}개(작성 내용·버전 포함)`, children && `하위 장비 ${children}개(최상위로 이동)`].filter(Boolean);
    throw conflict(`'${device.name}'을(를) 삭제하면 ${parts.join(", ")}가 함께 처리됩니다. 확인 후 다시 요청하세요(?confirm=true).`);
  }
  await withTransaction(async (client) => {
    await client.query(`UPDATE software_catalog_items SET device_id = NULL WHERE device_id = $1`, [deviceId]);
    await client.query(`DELETE FROM devices WHERE id = $1 AND project_id = $2`, [deviceId, projectId]);
  });
  await refreshStructureBlocks(projectId);
  res.status(204).send();
}));

// 별첨1-15 "디바이스목록" 양식: 식별자 | 디바이스명 | 용도 | 도면번호 | SW탑재부품번호
// 현재 devices 테이블에는 "용도" 컬럼이 없어 그 열은 가져오지 않는다(스키마 확장 필요 시 후속 작업).
artifactsRouter.post("/projects/:projectId/devices/import", upload.single("file"), asyncHandler(async (req, res) => {
  if (!req.file) throw unprocessable("file is required");
  const rows = await readDataRows(req.file.path);
  let importedCount = 0;
  const skippedRows: { row: number; reason: string }[] = [];
  for (const row of rows) {
    const [id, name, , drawingNo, partNo] = row.cells;
    if (!id || !name) {
      skippedRows.push({ row: row.number, reason: "식별자 또는 디바이스명 누락" });
      continue;
    }
    await pool.query(
      `INSERT INTO devices (id, project_id, name, drawing_no, part_no) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, drawing_no = EXCLUDED.drawing_no, part_no = EXCLUDED.part_no`,
      [id, req.params.projectId, name, drawingNo || null, partNo || null]
    );
    importedCount += 1;
  }
  if (importedCount > 0) await refreshStructureBlocks(req.params.projectId);
  res.json({ importedCount, skippedRows });
}));

// ---------------- Software units (CSC/CSU) ----------------

async function projectOfUnit(unitId: string): Promise<string> {
  const { rows } = await pool.query(
    `SELECT d.project_id AS "projectId" FROM software_units su JOIN devices d ON d.id = su.device_id WHERE su.id = $1`,
    [unitId]
  );
  if (!rows[0]) throw notFound();
  return rows[0].projectId;
}

const SOFTWARE_UNIT_LEVELS = ["CSC", "CSU"] as const;

const SoftwareUnitCreate = z.object({
  level: z.enum(SOFTWARE_UNIT_LEVELS),
  name: z.string().min(1),
  designIdentifier: z.string().optional(),
  parentUnitId: z.string().uuid().optional(),
});

const SoftwareUnitUpdate = z.object({
  name: z.string().min(1).optional(),
  designIdentifier: z.string().optional(),
  orderIndex: z.number().int().optional(),
});

const UNIT_COLUMNS = `id, device_id AS "deviceId", parent_unit_id AS "parentUnitId", level,
  name, design_identifier AS "designIdentifier", order_index AS "orderIndex"`;

artifactsRouter.get("/projects/:projectId/devices/:deviceId/units", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${UNIT_COLUMNS} FROM software_units WHERE device_id = $1 ORDER BY level, order_index, name`,
    [req.params.deviceId]
  );
  res.json(rows);
}));

artifactsRouter.post("/projects/:projectId/devices/:deviceId/units", asyncHandler(async (req, res) => {
  const { level, name, designIdentifier, parentUnitId } = parseBody(SoftwareUnitCreate, req.body);
  if (level === "CSU" && !parentUnitId) {
    throw unprocessable("CSU는 상위 CSC(parentUnitId)가 필요합니다.");
  }
  if (level === "CSC" && parentUnitId) {
    throw unprocessable("CSC는 상위 항목을 가질 수 없습니다.");
  }
  const { rows } = await pool.query(
    `INSERT INTO software_units (device_id, parent_unit_id, level, name, design_identifier)
     VALUES ($1,$2,$3,$4,$5) RETURNING ${UNIT_COLUMNS}`,
    [req.params.deviceId, parentUnitId ?? null, level, name, designIdentifier ?? null]
  );
  await refreshStructureBlocks(req.params.projectId);
  res.status(201).json(rows[0]);
}));

artifactsRouter.patch("/units/:unitId", asyncHandler(async (req, res) => {
  const { name, designIdentifier, orderIndex } = parseBody(SoftwareUnitUpdate, req.body);
  if (name === undefined && designIdentifier === undefined && orderIndex === undefined) {
    throw unprocessable("수정할 필드가 없습니다.");
  }
  const sets: string[] = [];
  const values: unknown[] = [];
  if (name !== undefined) {
    values.push(name);
    sets.push(`name = $${values.length}`);
  }
  if (designIdentifier !== undefined) {
    values.push(designIdentifier.trim() || null); // 비우면 설계식별자 없음
    sets.push(`design_identifier = $${values.length}`);
  }
  if (orderIndex !== undefined) {
    values.push(orderIndex);
    sets.push(`order_index = $${values.length}`);
  }
  values.push(req.params.unitId);
  const { rows } = await pool.query(
    `UPDATE software_units SET ${sets.join(", ")} WHERE id = $${values.length} RETURNING ${UNIT_COLUMNS}`,
    values
  );
  if (!rows[0]) throw notFound();
  await refreshStructureBlocks(await projectOfUnit(req.params.unitId));
  res.json(rows[0]);
}));

artifactsRouter.delete("/units/:unitId", asyncHandler(async (req, res) => {
  const projectId = await projectOfUnit(req.params.unitId); // 삭제하면 찾을 수 없으므로 먼저 조회한다
  // CSC를 지우면 그 아래 CSU도 함께 지워지므로, 하위 항목이 있으면 영향을 알리고 확인(?confirm=true)을 받는다.
  const children = Number((await pool.query(`SELECT COUNT(*) AS n FROM software_units WHERE parent_unit_id = $1`, [req.params.unitId])).rows[0].n);
  if (children > 0 && req.query.confirm !== "true") {
    throw conflict(`이 CSC를 삭제하면 하위 CSU ${children}개도 함께 삭제됩니다(요구사항 추적 연결은 유지되고 CSC/CSU 지정만 풀립니다). 확인 후 다시 요청하세요(?confirm=true).`);
  }
  const { rowCount } = await pool.query(`DELETE FROM software_units WHERE id = $1`, [req.params.unitId]);
  if (!rowCount) throw notFound();
  await refreshStructureBlocks(projectId);
  res.status(204).send();
}));

// ---------------- Classification identifiers ----------------

const ClassificationUpsert = z.object({
  region1: z.string().optional(),
  region2: z.string().optional(),
  region3: z.string().optional(),
  region4: z.string().optional(),
});

artifactsRouter.put("/devices/:deviceId/classification", asyncHandler(async (req, res) => {
  const d = parseBody(ClassificationUpsert, req.body);
  const existing = await pool.query(`SELECT id FROM classification_identifiers WHERE device_id = $1`, [
    req.params.deviceId,
  ]);
  const columns = `id, device_id AS "deviceId", region1, region2, region3, region4`;
  let result;
  if (existing.rows[0]) {
    result = await pool.query(
      `UPDATE classification_identifiers SET region1=$1, region2=$2, region3=$3, region4=$4
       WHERE device_id = $5 RETURNING ${columns}`,
      [d.region1 ?? null, d.region2 ?? null, d.region3 ?? null, d.region4 ?? null, req.params.deviceId]
    );
  } else {
    result = await pool.query(
      `INSERT INTO classification_identifiers (device_id, region1, region2, region3, region4)
       VALUES ($1,$2,$3,$4,$5) RETURNING ${columns}`,
      [req.params.deviceId, d.region1 ?? null, d.region2 ?? null, d.region3 ?? null, d.region4 ?? null]
    );
  }
  res.json(result.rows[0]);
}));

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
artifactsRouter.post("/projects/:projectId/artifact-files/import", upload.single("file"), asyncHandler(async (req, res) => {
  if (!req.file) throw unprocessable("file is required");
  const rows = await readDataRows(req.file.path);
  let importedCount = 0;
  const skippedRows: { row: number; reason: string }[] = [];
  for (const row of rows) {
    const [deviceId, filename, version, checksum, locRaw] = row.cells;
    if (!deviceId || !filename) {
      skippedRows.push({ row: row.number, reason: "device_id 또는 filename 누락" });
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
