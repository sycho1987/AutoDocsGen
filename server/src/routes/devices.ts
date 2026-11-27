import { Router } from "express";
import { z } from "zod";
import { idSchema, isSafeId } from "../schemas";
import { pool } from "../db";
import { readDataRows } from "../services/excel";
import { sheetUpload, withSpreadsheet } from "../services/uploads";
import { refreshStructureBlocks } from "../services/generators";
import { CODE_PATTERN } from "../services/identifiers";
import { cscInDevice, deviceInProject } from "../services/ownership";
import { createUnit } from "../services/units";
import { asyncHandler, conflict, conflictOnUnique, isUniqueViolation, notFound, parseBody, unprocessable, updateSet, withTransaction } from "../http";

// CSCI(장비) 등록·수정·삭제·가져오기, CSC/CSU(소프트웨어 구성) 관리, 장비 분류. 외부 라이브러리·산출 파일·카탈로그는 artifacts.ts.
export const devicesRouter = Router({ caseSensitive: true });
// ---------------- Devices ----------------

const DeviceCreate = z.object({
  id: idSchema,
  name: z.string().min(1).max(200),
  drawingNo: z.string().max(200).optional(),
  partNo: z.string().max(200).optional(),
  purpose: z.string().max(500).optional(), // 용도(SPS 디바이스 목록)
  // 식별자에 쓰는 CSCI 약어(예: SRV). 영문 대문자·숫자 1~10자. 없으면 장비 식별자의 첫 마디를 쓴다.
  idCode: z.string().regex(CODE_PATTERN, "영문 대문자·숫자 1~10자").optional(),
  // 하드웨어 패밀리 트리의 상위 장비(같은 프로젝트의 장비 id). 없으면 최상위.
  parentDeviceId: z.string().min(1).optional(),
});

const DeviceUpdate = z.object({
  // 식별자(id) 변경. 이 장비를 가리키는 모든 데이터(CSC/CSU, 전용 문서, 하위 장비, 추적 연결 등)가 새 식별자로 옮겨진다.
  id: idSchema.optional(),
  name: z.string().min(1).max(200).optional(),
  // 도면번호·SW탑재 부품번호·용도(SPS 디바이스 목록, 별첨1-17)
  drawingNo: z.string().max(200).nullable().optional(),
  partNo: z.string().max(200).nullable().optional(),
  purpose: z.string().max(500).nullable().optional(),
  idCode: z.string().regex(CODE_PATTERN, "영문 대문자·숫자 1~10자").nullable().optional(),
  parentDeviceId: z.string().min(1).nullable().optional(),
});

const DEVICE_COLUMNS = `id, project_id AS "projectId", name, drawing_no AS "drawingNo", part_no AS "partNo", purpose, id_code AS "idCode", parent_device_id AS "parentDeviceId"`;

/** 같은 프로젝트의 다른 CSCI가 이미 쓰는 약어면 409(식별자의 장비명이 겹치지 않게). */
async function assertCodeFree(projectId: string, code: string, exceptDeviceId?: string): Promise<void> {
  const row = (await pool.query(`SELECT id, name FROM devices WHERE project_id = $1 AND id_code = $2 AND id <> $3`, [projectId, code, exceptDeviceId ?? ""])).rows[0];
  if (row) throw conflict(`CSCI 약어 '${code}'은(는) '${row.name}'이(가) 이미 쓰고 있습니다.`);
}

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

devicesRouter.get("/projects/:projectId/devices", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${DEVICE_COLUMNS} FROM devices WHERE project_id = $1 ORDER BY id`,
    [req.params.projectId]
  );
  res.json(rows);
}));

devicesRouter.post("/projects/:projectId/devices", asyncHandler(async (req, res) => {
  const d = parseBody(DeviceCreate, req.body);
  if (d.parentDeviceId) await assertValidParent(req.params.projectId, d.id, d.parentDeviceId);
  if (d.idCode) await assertCodeFree(req.params.projectId, d.idCode);
  const { rows } = await pool.query(
    `INSERT INTO devices (id, project_id, name, drawing_no, part_no, purpose, id_code, parent_device_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     RETURNING ${DEVICE_COLUMNS}`,
    [d.id, req.params.projectId, d.name, d.drawingNo ?? null, d.partNo ?? null, d.purpose ?? null, d.idCode ?? null, d.parentDeviceId ?? null]
  ).catch(conflictOnUnique(`식별자 '${d.id}'은(는) 이미 사용 중입니다.`));
  await refreshStructureBlocks(req.params.projectId);
  res.status(201).json(rows[0]);
}));

// device_id로 장비를 가리키는 테이블들(식별자 변경 시 함께 옮긴다). 새 테이블이 장비를 참조하면 여기에 추가한다.
const DEVICE_REFERENCES = ["project_documents", "software_units", "external_libraries", "external_library_devices", "artifact_files", "classification_identifiers", "traceability_links", "requirement_items", "design_items", "test_cases"];

devicesRouter.patch("/projects/:projectId/devices/:deviceId", asyncHandler(async (req, res) => {
  const { projectId, deviceId } = req.params;
  const d = parseBody(DeviceUpdate, req.body);
  if ([d.id, d.name, d.parentDeviceId, d.idCode, d.drawingNo, d.partNo, d.purpose].every((v) => v === undefined)) throw unprocessable("수정할 필드가 없습니다.");
  if (!(await deviceInProject(deviceId, projectId))) throw notFound();
  const newId = d.id && d.id !== deviceId ? d.id : undefined;
  if (newId && (await pool.query(`SELECT 1 FROM devices WHERE id = $1`, [newId])).rows[0]) throw conflict(`식별자 '${newId}'은(는) 이미 사용 중입니다.`);
  // 상위 장비 검사는 식별자 변경 전의 id 기준(자기 자신·자손 금지). 상위가 곧 바뀔 id 자신이면 거절된다.
  if (d.parentDeviceId) await assertValidParent(projectId, deviceId, d.parentDeviceId);
  if (d.idCode) await assertCodeFree(projectId, d.idCode, deviceId);

  const rows = await withTransaction(async (client) => {
    let currentId = deviceId;
    if (newId) {
      // 기본키(id)를 바꾸려면 새 행을 만든 뒤 참조를 옮기고 옛 행을 지운다(참조 제약을 지키기 위한 순서).
      await client.query(
        `INSERT INTO devices (id, project_id, name, drawing_no, part_no, purpose, id_code, parent_device_id, created_at)
         SELECT $1, project_id, name, drawing_no, part_no, purpose, id_code, parent_device_id, created_at FROM devices WHERE id = $2`,
        [newId, deviceId]
      );
      for (const table of DEVICE_REFERENCES) await client.query(`UPDATE ${table} SET device_id = $1 WHERE device_id = $2`, [newId, deviceId]);
      await client.query(`UPDATE devices SET parent_device_id = $1 WHERE parent_device_id = $2`, [newId, deviceId]);
      await client.query(`DELETE FROM devices WHERE id = $1`, [deviceId]);
      currentId = newId;
    }
    const u = updateSet({ id_code: d.idCode, name: d.name, parent_device_id: d.parentDeviceId, drawing_no: d.drawingNo, part_no: d.partNo, purpose: d.purpose });
    if (!u.empty) await client.query(`UPDATE devices SET ${u.sql} WHERE id = ${u.next()}`, [...u.values, currentId]);
    return (await client.query(`SELECT ${DEVICE_COLUMNS} FROM devices WHERE id = $1`, [currentId])).rows;
  }).catch(conflictOnUnique("같은 식별자의 장비나 문서가 이미 있습니다."));
  await refreshStructureBlocks(projectId);
  res.json(rows[0]);
}));

// CSCI/장비 삭제. 딸린 데이터가 있으면(CSC/CSU, 이 CSCI 전용 문서, 하위 장비, 산출 파일 목록, 외부 라이브러리 적용) 먼저 영향을 알려 주고(409),
// ?confirm=true로 다시 요청해야 지운다. 전용 문서(버전·서명 포함)와 CSC/CSU는 함께 삭제되고,
// 하위 장비는 최상위로 올라오며, 추적 연결은 장비 지정만 풀린다.
devicesRouter.delete("/projects/:projectId/devices/:deviceId", asyncHandler(async (req, res) => {
  const { projectId, deviceId } = req.params;
  const device = (await pool.query(`SELECT id, name FROM devices WHERE id = $1 AND project_id = $2`, [deviceId, projectId])).rows[0];
  if (!device) throw notFound();
  const count = async (sql: string) => Number((await pool.query(sql, [deviceId])).rows[0].n);
  const units = await count(`SELECT COUNT(*) AS n FROM software_units WHERE device_id = $1`);
  const docs = await count(`SELECT COUNT(*) AS n FROM project_documents WHERE device_id = $1`);
  const children = await count(`SELECT COUNT(*) AS n FROM devices WHERE parent_device_id = $1`);
  const files = await count(`SELECT COUNT(*) AS n FROM artifact_files WHERE device_id = $1`);
  const libraries = await count(`SELECT COUNT(*) AS n FROM external_library_devices WHERE device_id = $1`);
  if ((units || docs || children || files || libraries) && req.query.confirm !== "true") {
    const parts = [
      units && `CSC/CSU ${units}개`,
      docs && `이 CSCI 전용 문서 ${docs}개(작성 내용·버전 포함)`,
      children && `하위 장비 ${children}개(최상위로 이동)`,
      files && `산출 파일 목록 ${files}줄`,
      libraries && `외부 라이브러리 적용 ${libraries}건(라이브러리는 남음)`,
    ].filter(Boolean);
    throw conflict(`'${device.name}'을(를) 삭제하면 ${parts.join(", ")}가 함께 처리됩니다. 확인 후 다시 요청하세요(?confirm=true).`);
  }
  await withTransaction(async (client) => {
    await client.query(`DELETE FROM devices WHERE id = $1 AND project_id = $2`, [deviceId, projectId]);
  });
  await refreshStructureBlocks(projectId);
  res.status(204).send();
}));

// 별첨1-15 "디바이스목록" 양식: 식별자 | 디바이스명 | 용도 | 도면번호 | SW탑재부품번호
devicesRouter.post("/projects/:projectId/devices/import", sheetUpload.single("file"), asyncHandler(async (req, res) => {
  const rows = await withSpreadsheet(req.file, readDataRows);
  let importedCount = 0;
  const skippedRows: { row: number; reason: string }[] = [];
  for (const row of rows) {
    const [id, name, purpose, drawingNo, partNo] = row.cells;
    if (!id || !name) {
      skippedRows.push({ row: row.number, reason: "식별자 또는 디바이스명 누락" });
      continue;
    }
    if (!isSafeId(id)) {
      skippedRows.push({ row: row.number, reason: "식별자에 쓸 수 없는 글자(/ \\ ? # %)" });
      continue;
    }
    // 화면·API 입력과 같은 글자 수 상한
    if (id.length > 100 || name.length > 200 || (purpose ?? "").length > 500 || (drawingNo ?? "").length > 200 || (partNo ?? "").length > 200) {
      skippedRows.push({ row: row.number, reason: "글자 수 초과(식별자 100·디바이스명 200·용도 500·도면번호·부품번호 200자)" });
      continue;
    }
    // 장비 식별자는 서버 전체에서 유일하다. 다른 프로젝트가 쓰는 식별자면 그 장비를 덮어쓰지 않고 건너뛴다.
    const owner = (await pool.query(`SELECT project_id AS p FROM devices WHERE id = $1`, [id])).rows[0] as { p: string } | undefined;
    if (owner && owner.p !== req.params.projectId) {
      skippedRows.push({ row: row.number, reason: "이미 사용 중인 식별자" });
      continue;
    }
    if (owner) {
      await pool.query(`UPDATE devices SET name = $1, drawing_no = $2, part_no = $3, purpose = $4 WHERE id = $5 AND project_id = $6`, [name, drawingNo || null, partNo || null, purpose || null, id, req.params.projectId]);
    } else {
      const inserted = await pool
        .query(`INSERT INTO devices (id, project_id, name, drawing_no, part_no, purpose) VALUES ($1,$2,$3,$4,$5,$6)`, [id, req.params.projectId, name, drawingNo || null, partNo || null, purpose || null])
        .then(() => true, (err) => (isUniqueViolation(err) ? false : Promise.reject(err)));
      if (!inserted) {
        skippedRows.push({ row: row.number, reason: "이미 사용 중인 식별자" });
        continue;
      }
    }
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
  // 비우면(공백뿐이어도) 규칙대로 자동 부여. 직접 적으면 식별자 규칙(idSchema)을 따른다 — 요구사항을 할당할 때 이 값이 설계 항목의 식별자가 된다.
  designIdentifier: z.union([z.string().regex(/^\s*$/), idSchema]).optional(), // 공백뿐이면 비움(자동 부여·해제)
  parentUnitId: z.string().uuid().optional(),
});

const SoftwareUnitUpdate = z.object({
  name: z.string().min(1).optional(),
  designIdentifier: z.union([z.string().regex(/^\s*$/), idSchema]).optional(), // 공백뿐이면 비움(자동 부여·해제)
  orderIndex: z.number().int().optional(),
});

const UNIT_COLUMNS = `id, device_id AS "deviceId", parent_unit_id AS "parentUnitId", level,
  name, design_identifier AS "designIdentifier", order_index AS "orderIndex"`;

devicesRouter.get("/projects/:projectId/devices/:deviceId/units", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${UNIT_COLUMNS} FROM software_units WHERE device_id = $1 ORDER BY level, order_index, name`,
    [req.params.deviceId]
  );
  res.json(rows);
}));

devicesRouter.post("/projects/:projectId/devices/:deviceId/units", asyncHandler(async (req, res) => {
  const { level, name, designIdentifier, parentUnitId } = parseBody(SoftwareUnitCreate, req.body);
  if (level === "CSU" && !parentUnitId) {
    throw unprocessable("CSU는 상위 CSC(parentUnitId)가 필요합니다.");
  }
  if (level === "CSC" && parentUnitId) {
    throw unprocessable("CSC는 상위 항목을 가질 수 없습니다.");
  }
  if (parentUnitId) {
    // 상위 CSC는 같은 CSCI의 CSC여야 한다(다른 프로젝트·다른 CSCI의 단위를 상위로 걸지 못하게).
    if (!(await cscInDevice(parentUnitId, req.params.deviceId))) throw unprocessable("상위 CSC가 이 CSCI의 것이 아닙니다.");
  }
  const created = await createUnit(pool, req.params.projectId, req.params.deviceId, { level, name, parentUnitId, designIdentifier });
  await refreshStructureBlocks(req.params.projectId);
  res.status(201).json(created);
}));

devicesRouter.patch("/units/:unitId", asyncHandler(async (req, res) => {
  const { name, designIdentifier, orderIndex } = parseBody(SoftwareUnitUpdate, req.body);
  if (name === undefined && designIdentifier === undefined && orderIndex === undefined) {
    throw unprocessable("수정할 필드가 없습니다.");
  }
  // 설계식별자를 비우면 "없음"으로 저장한다.
  const u = updateSet({ name, design_identifier: designIdentifier === undefined ? undefined : designIdentifier.trim() || null, order_index: orderIndex });
  const { rows } = await pool.query(`UPDATE software_units SET ${u.sql} WHERE id = ${u.next()} RETURNING ${UNIT_COLUMNS}`, [...u.values, req.params.unitId]);
  if (!rows[0]) throw notFound();
  await refreshStructureBlocks(await projectOfUnit(req.params.unitId));
  res.json(rows[0]);
}));

devicesRouter.delete("/units/:unitId", asyncHandler(async (req, res) => {
  const projectId = await projectOfUnit(req.params.unitId); // 삭제하면 찾을 수 없으므로 먼저 조회한다
  // CSC를 지우면 그 아래 CSU도 함께 지워지므로, 하위 항목이 있으면 영향을 알리고 확인(?confirm=true)을 받는다.
  const children = Number((await pool.query(`SELECT COUNT(*) AS n FROM software_units WHERE parent_unit_id = $1`, [req.params.unitId])).rows[0].n);
  if (children > 0 && req.query.confirm !== "true") {
    throw conflict(`이 CSC를 삭제하면 하위 CSU ${children}개도 함께 삭제됩니다(요구사항 추적 연결은 유지되고 CSC/CSU 지정만 풀립니다). 확인 후 다시 요청하세요(?confirm=true).`);
  }
  // 이 단위(와 하위 CSU)의 구조 설계 항목 중 추적 연결이 없는 것은 함께 지운다(연결이 있으면 남기고 구성 지정만 풀린다).
  const unitIds = [req.params.unitId, ...(await pool.query(`SELECT id FROM software_units WHERE parent_unit_id = $1`, [req.params.unitId])).rows.map((r: { id: string }) => r.id)];
  const designIds: string[] = [];
  for (const uid of unitIds) {
    for (const r of (await pool.query(`SELECT id FROM design_items WHERE software_unit_id = $1`, [uid])).rows as { id: string }[]) {
      const n = Number((await pool.query(`SELECT COUNT(*) AS n FROM traceability_links WHERE design_id = $1`, [r.id])).rows[0].n);
      if (n === 0) designIds.push(r.id);
    }
  }
  const { rowCount } = await pool.query(`DELETE FROM software_units WHERE id = $1`, [req.params.unitId]);
  if (!rowCount) throw notFound();
  for (const id of designIds) await pool.query(`DELETE FROM design_items WHERE id = $1`, [id]);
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

devicesRouter.put("/devices/:deviceId/classification", asyncHandler(async (req, res) => {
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
