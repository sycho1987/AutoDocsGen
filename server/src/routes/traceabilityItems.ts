import { Router } from "express";
import { z } from "zod";
import { idSchema } from "../schemas";
import { deviceInProject, requirementInProject } from "../services/ownership";
import { pool } from "../db";
import { asyncHandler, conflict, notFound, parseBody, unprocessable, withTransaction } from "../http";
import { FUNCTION_CODE_LIST, Kind, nextId, renameItem, TABLES } from "../services/identifiers";

// 요구사항·설계·시험 식별자: 목록·등록·수정(식별자 변경 포함)·삭제. 추적 연결과 매트릭스는 traceability.ts.
// 식별자(id)를 생략하고 등록하면 프로젝트의 식별자 규칙(services/identifiers.ts)대로 다음 번호를 붙인다.
// 각 항목은 담당 CSCI(deviceId)·CSC/CSU(softwareUnitId)를 선택적으로 가진다(지정하지 않으면 체계 수준).
export const traceabilityItemsRouter = Router({ caseSensitive: true });

const CATEGORY = z.enum(FUNCTION_CODE_LIST);
const DESIGN_TYPES = ["STRUCTURE", "INTERFACE", "DATABASE"] as const;
const ASSIGN = { deviceId: z.string().min(1).optional(), softwareUnitId: z.string().uuid().optional() };
const ASSIGN_UPDATE = { deviceId: z.string().nullable().optional(), softwareUnitId: z.string().uuid().nullable().optional() };

const RequirementCreate = z.object({ id: idSchema.optional(), category: CATEGORY, description: z.string().optional(), parentRequirementId: z.string().optional(), ...ASSIGN });
const DesignItemCreate = z.object({ id: idSchema.optional(), type: z.enum(DESIGN_TYPES), category: CATEGORY.optional(), description: z.string().optional(), ...ASSIGN });
const TestCaseCreate = z.object({ id: idSchema.optional(), category: CATEGORY.optional(), description: z.string().optional(), ...ASSIGN });

// 수정: 식별자(바꾸면 연결도 따라감)·종류·이름·담당 구성. description/parentRequirementId/담당 구성은 null로 비울 수 있다.
const RequirementUpdate = z.object({ id: idSchema.optional(), category: CATEGORY.optional(), description: z.string().nullable().optional(), parentRequirementId: z.string().nullable().optional(), ...ASSIGN_UPDATE });
const DesignItemUpdate = z.object({ id: idSchema.optional(), type: z.enum(DESIGN_TYPES).optional(), category: CATEGORY.nullable().optional(), description: z.string().nullable().optional(), ...ASSIGN_UPDATE });
const TestCaseUpdate = z.object({ id: idSchema.optional(), category: CATEGORY.nullable().optional(), description: z.string().nullable().optional(), ...ASSIGN_UPDATE });

const ASSIGN_COLUMNS = `device_id AS "deviceId", software_unit_id AS "softwareUnitId"`;
const REQ_COLUMNS = `id, project_id AS "projectId", category, description, parent_requirement_id AS "parentRequirementId", ${ASSIGN_COLUMNS}`;
const DESIGN_COLUMNS = `id, project_id AS "projectId", type, category, description, ${ASSIGN_COLUMNS}`;
const TEST_COLUMNS = `id, project_id AS "projectId", category, description, ${ASSIGN_COLUMNS}`;

/** 담당 CSCI·CSC/CSU가 이 프로젝트의 것이고 서로 맞는지 확인하고 (CSCI, 구성 단위)를 돌려준다. CSC/CSU만 주면 그 CSCI가 담당 CSCI가 된다. */
async function resolveAssignment(projectId: string, deviceId: string | null | undefined, unitId: string | null | undefined): Promise<{ deviceId: string | null; unitId: string | null }> {
  let device = deviceId || null;
  const unit = unitId || null;
  if (device) {
    if (!(await deviceInProject(device, projectId))) throw unprocessable("담당 CSCI가 이 프로젝트의 것이 아닙니다.");
  }
  if (unit) {
    const u = (await pool.query(`SELECT su.device_id AS "deviceId" FROM software_units su JOIN devices d ON d.id = su.device_id WHERE su.id = $1 AND d.project_id = $2`, [unit, projectId])).rows[0] as { deviceId: string } | undefined;
    if (!u) throw unprocessable("담당 CSC/CSU가 이 프로젝트의 것이 아닙니다.");
    if (device && device !== u.deviceId) throw unprocessable("담당 CSC/CSU가 선택한 CSCI에 속하지 않습니다.");
    device = u.deviceId;
  }
  return { deviceId: device, unitId: unit };
}

async function idFor(kind: Kind, projectId: string, given: string | undefined, category: string | undefined, a: { deviceId: string | null; unitId: string | null }): Promise<string> {
  return given ?? (await nextId(pool, projectId, kind, { category, deviceId: a.deviceId, unitId: a.unitId }));
}

traceabilityItemsRouter.get("/projects/:projectId/requirements", asyncHandler(async (req, res) => {
  res.json((await pool.query(`SELECT ${REQ_COLUMNS} FROM requirement_items WHERE project_id = $1 ORDER BY id`, [req.params.projectId])).rows);
}));

traceabilityItemsRouter.post("/projects/:projectId/requirements", asyncHandler(async (req, res) => {
  const body = parseBody(RequirementCreate, req.body);
  if (body.parentRequirementId) {
    if (!(await requirementInProject(body.parentRequirementId, req.params.projectId))) throw unprocessable("상위 요구사항이 이 프로젝트의 것이 아닙니다.");
  }
  const a = await resolveAssignment(req.params.projectId, body.deviceId, body.softwareUnitId);
  const id = await idFor("requirement", req.params.projectId, body.id, body.category, a);
  const { rows } = await pool.query(
    `INSERT INTO requirement_items (id, project_id, category, description, parent_requirement_id, device_id, software_unit_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING ${REQ_COLUMNS}`,
    [id, req.params.projectId, body.category, body.description ?? null, body.parentRequirementId ?? null, a.deviceId, a.unitId]
  );
  res.status(201).json(rows[0]);
}));

traceabilityItemsRouter.get("/projects/:projectId/design-items", asyncHandler(async (req, res) => {
  res.json((await pool.query(`SELECT ${DESIGN_COLUMNS} FROM design_items WHERE project_id = $1 ORDER BY id`, [req.params.projectId])).rows);
}));

traceabilityItemsRouter.post("/projects/:projectId/design-items", asyncHandler(async (req, res) => {
  const body = parseBody(DesignItemCreate, req.body);
  const a = await resolveAssignment(req.params.projectId, body.deviceId, body.softwareUnitId);
  const id = await idFor("design", req.params.projectId, body.id, body.category, a);
  const { rows } = await pool.query(
    `INSERT INTO design_items (id, project_id, type, description, category, device_id, software_unit_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING ${DESIGN_COLUMNS}`,
    [id, req.params.projectId, body.type, body.description ?? null, body.category ?? null, a.deviceId, a.unitId]
  );
  res.status(201).json(rows[0]);
}));

traceabilityItemsRouter.get("/projects/:projectId/test-cases", asyncHandler(async (req, res) => {
  res.json((await pool.query(`SELECT ${TEST_COLUMNS} FROM test_cases WHERE project_id = $1 ORDER BY id`, [req.params.projectId])).rows);
}));

traceabilityItemsRouter.post("/projects/:projectId/test-cases", asyncHandler(async (req, res) => {
  const body = parseBody(TestCaseCreate, req.body);
  const a = await resolveAssignment(req.params.projectId, body.deviceId, body.softwareUnitId);
  const id = await idFor("test", req.params.projectId, body.id, body.category, a);
  const { rows } = await pool.query(
    `INSERT INTO test_cases (id, project_id, description, category, device_id, software_unit_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${TEST_COLUMNS}`,
    [id, req.params.projectId, body.description ?? null, body.category ?? null, a.deviceId, a.unitId]
  );
  res.status(201).json(rows[0]);
}));

async function countLinks(column: "requirement_id" | "design_id" | "test_id", id: string): Promise<number> {
  const { rows } = await pool.query(`SELECT count(*) AS n FROM traceability_links WHERE ${column} = $1`, [id]);
  return Number(rows[0].n);
}

interface Entity {
  table: "requirement_items" | "design_items" | "test_cases";
  linkColumn: "requirement_id" | "design_id" | "test_id";
  label: string;
  /** 삭제 시 연결에 생기는 일 */
  effect: string;
}

const ENTITIES: Record<"requirement" | "design" | "test", Entity> = {
  requirement: { table: "requirement_items", linkColumn: "requirement_id", label: "요구사항", effect: "그 요구사항의 추적 연결이 함께 삭제됩니다" },
  design: { table: "design_items", linkColumn: "design_id", label: "설계 식별자", effect: "추적 연결에서 이 설계 식별자가 비워집니다" },
  test: { table: "test_cases", linkColumn: "test_id", label: "시험 식별자", effect: "추적 연결에서 이 시험 식별자가 비워집니다" },
};

async function deleteEntity(kind: keyof typeof ENTITIES, projectId: string, id: string, confirmed: boolean): Promise<void> {
  const e = ENTITIES[kind];
  const found = await pool.query(`SELECT id FROM ${e.table} WHERE id = $1 AND project_id = $2`, [id, projectId]);
  if (!found.rows[0]) throw notFound(`${e.label}를 찾을 수 없습니다.`);
  const n = await countLinks(e.linkColumn, id);
  if (n > 0 && !confirmed) throw conflict(`${e.label} '${id}'에 추적 연결 ${n}건이 있습니다. 삭제하면 ${e.effect}.`);
  await pool.query(`DELETE FROM ${e.table} WHERE id = $1 AND project_id = $2`, [id, projectId]);
}

/** 수정 공통: 담당 구성(deviceId·softwareUnitId)을 바꾸고 식별자를 바꾸면 연결·하위 요구사항이 따라간다. */
async function updateItem(kind: Kind, projectId: string, id: string, body: Record<string, any>, columns: string, fields: Record<string, string>) {
  const table = TABLES[kind];
  return withTransaction(async (client) => {
    const cur = (await client.query(`SELECT * FROM ${table} WHERE id = $1 AND project_id = $2`, [id, projectId])).rows[0];
    if (!cur) throw notFound(`${kind === "requirement" ? "요구사항" : kind === "design" ? "설계 식별자" : "시험 식별자"}를 찾을 수 없습니다.`);
    if (kind === "requirement") {
      const parent = body.parentRequirementId === undefined ? cur.parent_requirement_id : body.parentRequirementId || null;
      if (parent === id || (body.id && parent === body.id)) throw unprocessable("상위 요구사항이 자기 자신일 수 없습니다.");
      if (parent) {
        const p = (await client.query(`SELECT project_id AS p FROM requirement_items WHERE id = $1`, [parent])).rows[0];
        if (!p || p.p !== projectId) throw unprocessable("상위 요구사항이 이 프로젝트의 것이 아닙니다.");
      }
    }
    const sets: string[] = [];
    const values: unknown[] = [];
    const set = (col: string, v: unknown) => {
      values.push(v);
      sets.push(`${col} = $${values.length}`);
    };
    for (const [key, col] of Object.entries(fields)) if (body[key] !== undefined) set(col, key === "description" ? body[key] || null : body[key] ?? null);
    if (body.deviceId !== undefined || body.softwareUnitId !== undefined) {
      const a = await resolveAssignment(projectId, body.deviceId === undefined ? cur.device_id : body.deviceId, body.softwareUnitId === undefined ? cur.software_unit_id : body.softwareUnitId);
      // 구성 단위만 바꾸고 CSCI는 그대로 두었는데 서로 다르면(다른 CSCI의 단위) resolveAssignment가 거절한다. CSCI를 비우면 구성 단위도 비운다.
      set("device_id", a.deviceId);
      set("software_unit_id", body.deviceId === null && body.softwareUnitId === undefined ? null : a.unitId);
    }
    if (sets.length) {
      values.push(id);
      await client.query(`UPDATE ${table} SET ${sets.join(", ")} WHERE id = $${values.length}`, values);
    }
    const newId = body.id && body.id !== id ? body.id : id;
    if (newId !== id) await renameItem(client, kind, projectId, id, newId);
    return (await client.query(`SELECT ${columns} FROM ${table} WHERE id = $1`, [newId])).rows[0];
  });
}

traceabilityItemsRouter.patch("/projects/:projectId/requirements/:id", asyncHandler(async (req, res) => {
  const body = parseBody(RequirementUpdate, req.body);
  res.json(await updateItem("requirement", req.params.projectId, req.params.id, body, REQ_COLUMNS, { category: "category", description: "description", parentRequirementId: "parent_requirement_id" }));
}));

traceabilityItemsRouter.delete("/projects/:projectId/requirements/:id", asyncHandler(async (req, res) => {
  await deleteEntity("requirement", req.params.projectId, req.params.id, req.query.confirm === "true");
  res.status(204).send();
}));

traceabilityItemsRouter.patch("/projects/:projectId/design-items/:id", asyncHandler(async (req, res) => {
  const body = parseBody(DesignItemUpdate, req.body);
  res.json(await updateItem("design", req.params.projectId, req.params.id, body, DESIGN_COLUMNS, { type: "type", category: "category", description: "description" }));
}));

traceabilityItemsRouter.delete("/projects/:projectId/design-items/:id", asyncHandler(async (req, res) => {
  await deleteEntity("design", req.params.projectId, req.params.id, req.query.confirm === "true");
  res.status(204).send();
}));

traceabilityItemsRouter.patch("/projects/:projectId/test-cases/:id", asyncHandler(async (req, res) => {
  const body = parseBody(TestCaseUpdate, req.body);
  res.json(await updateItem("test", req.params.projectId, req.params.id, body, TEST_COLUMNS, { category: "category", description: "description" }));
}));

traceabilityItemsRouter.delete("/projects/:projectId/test-cases/:id", asyncHandler(async (req, res) => {
  await deleteEntity("test", req.params.projectId, req.params.id, req.query.confirm === "true");
  res.status(204).send();
}));
