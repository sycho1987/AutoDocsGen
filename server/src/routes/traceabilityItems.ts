import { Router } from "express";
import { z } from "zod";
import { pool } from "../db";
import { asyncHandler, conflict, notFound, parseBody, unprocessable, withTransaction } from "../http";

// 요구사항·설계·시험 식별자: 목록·등록·수정(식별자 변경 포함)·삭제. 추적 연결과 매트릭스는 traceability.ts.
export const traceabilityItemsRouter = Router();

const REQUIREMENT_CATEGORIES = ["SFR", "IEIR", "IDR", "SSR", "ECRR", "SQR", "ETR"] as const;

const DESIGN_TYPES = ["STRUCTURE", "INTERFACE", "DATABASE"] as const;

const RequirementCreate = z.object({
  id: z.string().min(1),
  category: z.enum(REQUIREMENT_CATEGORIES),
  description: z.string().optional(),
  parentRequirementId: z.string().optional(),
});

const DesignItemCreate = z.object({
  id: z.string().min(1),
  type: z.enum(DESIGN_TYPES),
  description: z.string().optional(),
});

const TestCaseCreate = z.object({
  id: z.string().min(1),
  description: z.string().optional(),
});

// 수정: 식별자(바꾸면 연결도 따라감)·종류·이름. description/parentRequirementId는 null로 비울 수 있다.
const RequirementUpdate = z.object({
  id: z.string().trim().min(1).optional(),
  category: z.enum(REQUIREMENT_CATEGORIES).optional(),
  description: z.string().nullable().optional(),
  parentRequirementId: z.string().nullable().optional(),
});

const DesignItemUpdate = z.object({
  id: z.string().trim().min(1).optional(),
  type: z.enum(DESIGN_TYPES).optional(),
  description: z.string().nullable().optional(),
});

const TestCaseUpdate = z.object({
  id: z.string().trim().min(1).optional(),
  description: z.string().nullable().optional(),
});

traceabilityItemsRouter.get("/projects/:projectId/requirements", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, project_id AS "projectId", category, description, parent_requirement_id AS "parentRequirementId"
     FROM requirement_items WHERE project_id = $1 ORDER BY id`,
    [req.params.projectId]
  );
  res.json(rows);
}));

traceabilityItemsRouter.post("/projects/:projectId/requirements", asyncHandler(async (req, res) => {
  const body = parseBody(RequirementCreate, req.body);
  const { rows } = await pool.query(
    `INSERT INTO requirement_items (id, project_id, category, description, parent_requirement_id) VALUES ($1,$2,$3,$4,$5)
     RETURNING id, project_id AS "projectId", category, description, parent_requirement_id AS "parentRequirementId"`,
    [
      body.id,
      req.params.projectId,
      body.category,
      body.description ?? null,
      body.parentRequirementId ?? null,
    ]
  );
  res.status(201).json(rows[0]);
}));

traceabilityItemsRouter.get("/projects/:projectId/design-items", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, project_id AS "projectId", type, description
     FROM design_items WHERE project_id = $1 ORDER BY id`,
    [req.params.projectId]
  );
  res.json(rows);
}));

traceabilityItemsRouter.post("/projects/:projectId/design-items", asyncHandler(async (req, res) => {
  const body = parseBody(DesignItemCreate, req.body);
  const { rows } = await pool.query(
    `INSERT INTO design_items (id, project_id, type, description) VALUES ($1,$2,$3,$4)
     RETURNING id, project_id AS "projectId", type, description`,
    [body.id, req.params.projectId, body.type, body.description ?? null]
  );
  res.status(201).json(rows[0]);
}));

traceabilityItemsRouter.get("/projects/:projectId/test-cases", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, project_id AS "projectId", description
     FROM test_cases WHERE project_id = $1 ORDER BY id`,
    [req.params.projectId]
  );
  res.json(rows);
}));

traceabilityItemsRouter.post("/projects/:projectId/test-cases", asyncHandler(async (req, res) => {
  const body = parseBody(TestCaseCreate, req.body);
  const { rows } = await pool.query(
    `INSERT INTO test_cases (id, project_id, description) VALUES ($1,$2,$3)
     RETURNING id, project_id AS "projectId", description`,
    [body.id, req.params.projectId, body.description ?? null]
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

traceabilityItemsRouter.patch("/projects/:projectId/requirements/:id", asyncHandler(async (req, res) => {
  const body = parseBody(RequirementUpdate, req.body);
  const { projectId, id } = req.params;
  const out = await withTransaction(async (client) => {
    const cur = (await client.query(`SELECT id, category, description, parent_requirement_id AS "parentRequirementId" FROM requirement_items WHERE id = $1 AND project_id = $2`, [id, projectId])).rows[0];
    if (!cur) throw notFound("요구사항을 찾을 수 없습니다.");
    const next = {
      id: body.id ?? cur.id,
      category: body.category ?? cur.category,
      description: body.description === undefined ? cur.description : body.description || null,
      parent: body.parentRequirementId === undefined ? cur.parentRequirementId : body.parentRequirementId || null,
    };
    if (next.parent === id || next.parent === next.id) throw unprocessable("상위 요구사항이 자기 자신일 수 없습니다.");
    if (next.parent) {
      const p = (await client.query(`SELECT project_id AS p FROM requirement_items WHERE id = $1`, [next.parent])).rows[0];
      if (!p || p.p !== projectId) throw unprocessable("상위 요구사항이 이 프로젝트의 것이 아닙니다.");
    }
    if (next.id !== id) {
      if ((await client.query(`SELECT 1 FROM requirement_items WHERE id = $1`, [next.id])).rows[0]) throw conflict(`이미 있는 식별자입니다: ${next.id}`);
      await client.query(`INSERT INTO requirement_items (id, project_id, category, description, parent_requirement_id) VALUES ($1,$2,$3,$4,NULL)`, [next.id, projectId, next.category, next.description]);
      await client.query(`UPDATE requirement_items SET parent_requirement_id = $1 WHERE parent_requirement_id = $2`, [next.id, id]);
      await client.query(`UPDATE traceability_links SET requirement_id = $1 WHERE requirement_id = $2`, [next.id, id]);
      await client.query(`DELETE FROM requirement_items WHERE id = $1`, [id]);
      await client.query(`UPDATE requirement_items SET parent_requirement_id = $1 WHERE id = $2`, [next.parent, next.id]);
    } else {
      await client.query(`UPDATE requirement_items SET category = $1, description = $2, parent_requirement_id = $3 WHERE id = $4`, [next.category, next.description, next.parent, id]);
    }
    return (await client.query(`SELECT id, project_id AS "projectId", category, description, parent_requirement_id AS "parentRequirementId" FROM requirement_items WHERE id = $1`, [next.id])).rows[0];
  });
  res.json(out);
}));

traceabilityItemsRouter.delete("/projects/:projectId/requirements/:id", asyncHandler(async (req, res) => {
  await deleteEntity("requirement", req.params.projectId, req.params.id, req.query.confirm === "true");
  res.status(204).send();
}));

traceabilityItemsRouter.patch("/projects/:projectId/design-items/:id", asyncHandler(async (req, res) => {
  const body = parseBody(DesignItemUpdate, req.body);
  const { projectId, id } = req.params;
  const out = await withTransaction(async (client) => {
    const cur = (await client.query(`SELECT id, type, description FROM design_items WHERE id = $1 AND project_id = $2`, [id, projectId])).rows[0];
    if (!cur) throw notFound("설계 식별자를 찾을 수 없습니다.");
    const next = { id: body.id ?? cur.id, type: body.type ?? cur.type, description: body.description === undefined ? cur.description : body.description || null };
    if (next.id !== id) {
      if ((await client.query(`SELECT 1 FROM design_items WHERE id = $1`, [next.id])).rows[0]) throw conflict(`이미 있는 식별자입니다: ${next.id}`);
      await client.query(`INSERT INTO design_items (id, project_id, type, description) VALUES ($1,$2,$3,$4)`, [next.id, projectId, next.type, next.description]);
      await client.query(`UPDATE traceability_links SET design_id = $1 WHERE design_id = $2`, [next.id, id]);
      await client.query(`DELETE FROM design_items WHERE id = $1`, [id]);
    } else {
      await client.query(`UPDATE design_items SET type = $1, description = $2 WHERE id = $3`, [next.type, next.description, id]);
    }
    return (await client.query(`SELECT id, project_id AS "projectId", type, description FROM design_items WHERE id = $1`, [next.id])).rows[0];
  });
  res.json(out);
}));

traceabilityItemsRouter.delete("/projects/:projectId/design-items/:id", asyncHandler(async (req, res) => {
  await deleteEntity("design", req.params.projectId, req.params.id, req.query.confirm === "true");
  res.status(204).send();
}));

traceabilityItemsRouter.patch("/projects/:projectId/test-cases/:id", asyncHandler(async (req, res) => {
  const body = parseBody(TestCaseUpdate, req.body);
  const { projectId, id } = req.params;
  const out = await withTransaction(async (client) => {
    const cur = (await client.query(`SELECT id, description FROM test_cases WHERE id = $1 AND project_id = $2`, [id, projectId])).rows[0];
    if (!cur) throw notFound("시험 식별자를 찾을 수 없습니다.");
    const next = { id: body.id ?? cur.id, description: body.description === undefined ? cur.description : body.description || null };
    if (next.id !== id) {
      if ((await client.query(`SELECT 1 FROM test_cases WHERE id = $1`, [next.id])).rows[0]) throw conflict(`이미 있는 식별자입니다: ${next.id}`);
      await client.query(`INSERT INTO test_cases (id, project_id, description) VALUES ($1,$2,$3)`, [next.id, projectId, next.description]);
      await client.query(`UPDATE traceability_links SET test_id = $1 WHERE test_id = $2`, [next.id, id]);
      await client.query(`DELETE FROM test_cases WHERE id = $1`, [id]);
    } else {
      await client.query(`UPDATE test_cases SET description = $1 WHERE id = $2`, [next.description, id]);
    }
    return (await client.query(`SELECT id, project_id AS "projectId", description FROM test_cases WHERE id = $1`, [next.id])).rows[0];
  });
  res.json(out);
}));

traceabilityItemsRouter.delete("/projects/:projectId/test-cases/:id", asyncHandler(async (req, res) => {
  await deleteEntity("test", req.params.projectId, req.params.id, req.query.confirm === "true");
  res.status(204).send();
}));
