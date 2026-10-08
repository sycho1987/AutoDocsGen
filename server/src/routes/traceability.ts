import { Router } from "express";
import { z } from "zod";
import { pool } from "../db";
import { asyncHandler, conflict, conflictOnUnique, notFound, parseBody, unprocessable, withTransaction } from "../http";

export const traceabilityRouter = Router();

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
const LinkUpdate = z.object({
  requirementId: z.string().min(1).optional(),
  designId: z.string().nullable().optional(),
  testId: z.string().nullable().optional(),
  deviceId: z.string().nullable().optional(),
  softwareUnitId: z.string().uuid().nullable().optional(),
});
const LinkCreate = z.object({
  requirementId: z.string().min(1),
  designId: z.string().optional(),
  testId: z.string().optional(),
  deviceId: z.string().optional(),
  softwareUnitId: z.string().uuid().optional(),
  sourceFileId: z.string().uuid().optional(),
});

traceabilityRouter.get("/projects/:projectId/requirements", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, project_id AS "projectId", category, description, parent_requirement_id AS "parentRequirementId"
     FROM requirement_items WHERE project_id = $1 ORDER BY id`,
    [req.params.projectId]
  );
  res.json(rows);
}));

traceabilityRouter.post("/projects/:projectId/requirements", asyncHandler(async (req, res) => {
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

traceabilityRouter.get("/projects/:projectId/design-items", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, project_id AS "projectId", type, description
     FROM design_items WHERE project_id = $1 ORDER BY id`,
    [req.params.projectId]
  );
  res.json(rows);
}));

traceabilityRouter.post("/projects/:projectId/design-items", asyncHandler(async (req, res) => {
  const body = parseBody(DesignItemCreate, req.body);
  const { rows } = await pool.query(
    `INSERT INTO design_items (id, project_id, type, description) VALUES ($1,$2,$3,$4)
     RETURNING id, project_id AS "projectId", type, description`,
    [body.id, req.params.projectId, body.type, body.description ?? null]
  );
  res.status(201).json(rows[0]);
}));

traceabilityRouter.get("/projects/:projectId/test-cases", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, project_id AS "projectId", description
     FROM test_cases WHERE project_id = $1 ORDER BY id`,
    [req.params.projectId]
  );
  res.json(rows);
}));

traceabilityRouter.post("/projects/:projectId/test-cases", asyncHandler(async (req, res) => {
  const body = parseBody(TestCaseCreate, req.body);
  const { rows } = await pool.query(
    `INSERT INTO test_cases (id, project_id, description) VALUES ($1,$2,$3)
     RETURNING id, project_id AS "projectId", description`,
    [body.id, req.params.projectId, body.description ?? null]
  );
  res.status(201).json(rows[0]);
}));

traceabilityRouter.get("/projects/:projectId/traceability-matrix", asyncHandler(async (req, res) => {
  const categoryFilter = req.query.category as string | undefined;
  const coverageFilter = req.query.coverage as string | undefined;

  const reqParams: any[] = [req.params.projectId];
  let reqSql = `SELECT id, project_id AS "projectId", category, description, parent_requirement_id AS "parentRequirementId" FROM requirement_items WHERE project_id = $1`;
  if (categoryFilter) {
    reqParams.push(categoryFilter);
    reqSql += ` AND category = $${reqParams.length}`;
  }
  const requirements = await pool.query(reqSql, reqParams);
  const reqIds = requirements.rows.map((r) => r.id);

  let links: any[] = [];
  if (reqIds.length > 0) {
    const linksResult = await pool.query(
      `SELECT id, requirement_id AS "requirementId", design_id AS "designId", test_id AS "testId"
       FROM traceability_links WHERE requirement_id = ANY($1)`,
      [reqIds]
    );
    links = linksResult.rows;
  }
  const designIds = [...new Set(links.map((l) => l.designId).filter(Boolean))];
  const testIds = [...new Set(links.map((l) => l.testId).filter(Boolean))];

  const designs = designIds.length
    ? (await pool.query(`SELECT id, project_id AS "projectId", type, description FROM design_items WHERE id = ANY($1)`, [designIds])).rows
    : [];
  const tests = testIds.length
    ? (await pool.query(`SELECT id, project_id AS "projectId", description FROM test_cases WHERE id = ANY($1)`, [testIds])).rows
    : [];
  const designById = new Map(designs.map((d) => [d.id, d]));
  const testById = new Map(tests.map((t) => [t.id, t]));

  let rows = requirements.rows.map((requirement) => {
    const myLinks = links.filter((l) => l.requirementId === requirement.id);
    const rowDesigns = [...new Set(myLinks.map((l) => l.designId).filter(Boolean))].map((id) => designById.get(id));
    const rowTests = [...new Set(myLinks.map((l) => l.testId).filter(Boolean))].map((id) => testById.get(id));
    return {
      requirement,
      designs: rowDesigns,
      tests: rowTests,
      hasCoverageGap: rowDesigns.length === 0 && rowTests.length === 0,
    };
  });

  if (coverageFilter === "gap") {
    rows = rows.filter((r) => r.hasCoverageGap);
  }
  res.json(rows);
}));

traceabilityRouter.post("/traceability-links", asyncHandler(async (req, res) => {
  const body = parseBody(LinkCreate, req.body);
  let { requirementId, designId, testId, deviceId, softwareUnitId, sourceFileId } = body;
  // 연결하려는 설계·시험·장비·CSC/CSU가 요구사항과 같은 프로젝트의 것인지 확인한다(다른 프로젝트의 자료를 끌어오는 것을 막는다).
  const projectId = req.access?.projectId;
  const sameProject = async (sql: string, id: string | undefined, what: string) => {
    if (!id) return;
    const row = (await pool.query(sql, [id])).rows[0] as { p: string } | undefined;
    if (!row || row.p !== projectId) throw unprocessable(`${what}이(가) 이 프로젝트의 것이 아닙니다.`);
  };
  await sameProject(`SELECT project_id AS p FROM design_items WHERE id = $1`, designId, "설계 식별자");
  await sameProject(`SELECT project_id AS p FROM test_cases WHERE id = $1`, testId, "시험 식별자");
  await sameProject(`SELECT project_id AS p FROM devices WHERE id = $1`, deviceId, "CSCI/장비");
  await sameProject(`SELECT d.project_id AS p FROM software_units su JOIN devices d ON d.id = su.device_id WHERE su.id = $1`, softwareUnitId, "CSC/CSU");
  await sameProject(`SELECT d.project_id AS p FROM artifact_files af JOIN devices d ON d.id = af.device_id WHERE af.id = $1`, sourceFileId, "소스 파일");
  if (softwareUnitId) {
    const unit = await pool.query(`SELECT device_id AS "deviceId" FROM software_units WHERE id = $1`, [softwareUnitId]);
    if (!unit.rows[0]) {
      throw notFound("존재하지 않는 CSC/CSU입니다.");
    }
    if (deviceId && deviceId !== unit.rows[0].deviceId) {
      throw unprocessable("deviceId가 softwareUnitId의 소속 CSCI와 다릅니다.");
    }
    deviceId = deviceId ?? unit.rows[0].deviceId;
  }
  const { rows } = await pool.query(
    `INSERT INTO traceability_links (requirement_id, design_id, test_id, device_id, software_unit_id, source_file_id)
     VALUES ($1,$2,$3,$4,$5,$6)
     RETURNING id, requirement_id AS "requirementId", design_id AS "designId", test_id AS "testId",
               device_id AS "deviceId", software_unit_id AS "softwareUnitId", source_file_id AS "sourceFileId"`,
    [requirementId, designId ?? null, testId ?? null, deviceId ?? null, softwareUnitId ?? null, sourceFileId ?? null]
  );
  res.status(201).json(rows[0]);
}));

traceabilityRouter.delete("/traceability-links/:linkId", asyncHandler(async (req, res) => {
  await pool.query(`DELETE FROM traceability_links WHERE id = $1`, [req.params.linkId]);
  res.status(204).send();
}));

// ───────────── 요구사항·설계·시험 식별자: 수정(식별자 변경 포함)·삭제, 추적 연결 목록·수정 ─────────────
// 식별자(기본키)를 바꾸면 그 식별자를 가리키는 연결도 새 식별자로 옮긴다. 삭제는 연결이 딸려 있으면 영향을 알리고(409) 확인(?confirm=true) 뒤에 한다.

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

traceabilityRouter.patch("/projects/:projectId/requirements/:id", asyncHandler(async (req, res) => {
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

traceabilityRouter.delete("/projects/:projectId/requirements/:id", asyncHandler(async (req, res) => {
  await deleteEntity("requirement", req.params.projectId, req.params.id, req.query.confirm === "true");
  res.status(204).send();
}));

traceabilityRouter.patch("/projects/:projectId/design-items/:id", asyncHandler(async (req, res) => {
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

traceabilityRouter.delete("/projects/:projectId/design-items/:id", asyncHandler(async (req, res) => {
  await deleteEntity("design", req.params.projectId, req.params.id, req.query.confirm === "true");
  res.status(204).send();
}));

traceabilityRouter.patch("/projects/:projectId/test-cases/:id", asyncHandler(async (req, res) => {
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

traceabilityRouter.delete("/projects/:projectId/test-cases/:id", asyncHandler(async (req, res) => {
  await deleteEntity("test", req.params.projectId, req.params.id, req.query.confirm === "true");
  res.status(204).send();
}));

traceabilityRouter.get("/projects/:projectId/traceability-links", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT tl.id, tl.requirement_id AS "requirementId", tl.design_id AS "designId", tl.test_id AS "testId",
            tl.device_id AS "deviceId", tl.software_unit_id AS "softwareUnitId",
            d.name AS "deviceName", su.name AS "softwareUnitName", su.level AS "softwareUnitLevel"
     FROM traceability_links tl
     JOIN requirement_items r ON r.id = tl.requirement_id
     LEFT JOIN devices d ON d.id = tl.device_id
     LEFT JOIN software_units su ON su.id = tl.software_unit_id
     WHERE r.project_id = $1
     ORDER BY tl.requirement_id, tl.design_id, tl.test_id`,
    [req.params.projectId]
  );
  res.json(rows);
}));

traceabilityRouter.patch("/traceability-links/:linkId", asyncHandler(async (req, res) => {
  const body = parseBody(LinkUpdate, req.body);
  const cur = (await pool.query(
    `SELECT tl.requirement_id AS "requirementId", tl.design_id AS "designId", tl.test_id AS "testId", tl.device_id AS "deviceId", tl.software_unit_id AS "softwareUnitId", r.project_id AS "projectId"
     FROM traceability_links tl JOIN requirement_items r ON r.id = tl.requirement_id WHERE tl.id = $1`,
    [req.params.linkId]
  )).rows[0];
  if (!cur) throw notFound("추적 연결을 찾을 수 없습니다.");
  const pick = <K extends "designId" | "testId" | "deviceId" | "softwareUnitId">(k: K): string | null => (body[k] === undefined ? cur[k] : body[k] || null);
  const next = { requirementId: body.requirementId ?? cur.requirementId, designId: pick("designId"), testId: pick("testId"), deviceId: pick("deviceId"), softwareUnitId: pick("softwareUnitId") };
  const sameProject = async (sql: string, id: string | null, what: string) => {
    if (!id) return;
    const row = (await pool.query(sql, [id])).rows[0] as { p: string } | undefined;
    if (!row || row.p !== cur.projectId) throw unprocessable(`${what}이(가) 이 프로젝트의 것이 아닙니다.`);
  };
  await sameProject(`SELECT project_id AS p FROM requirement_items WHERE id = $1`, next.requirementId, "요구사항");
  await sameProject(`SELECT project_id AS p FROM design_items WHERE id = $1`, next.designId, "설계 식별자");
  await sameProject(`SELECT project_id AS p FROM test_cases WHERE id = $1`, next.testId, "시험 식별자");
  await sameProject(`SELECT project_id AS p FROM devices WHERE id = $1`, next.deviceId, "CSCI/장비");
  await sameProject(`SELECT d.project_id AS p FROM software_units su JOIN devices d ON d.id = su.device_id WHERE su.id = $1`, next.softwareUnitId, "CSC/CSU");
  if (next.softwareUnitId) {
    const unit = (await pool.query(`SELECT device_id AS "deviceId" FROM software_units WHERE id = $1`, [next.softwareUnitId])).rows[0];
    if (next.deviceId && unit && next.deviceId !== unit.deviceId) throw unprocessable("deviceId가 softwareUnitId의 소속 CSCI와 다릅니다.");
    next.deviceId = next.deviceId ?? unit?.deviceId ?? null;
  }
  const { rows } = await pool
    .query(
      `UPDATE traceability_links SET requirement_id = $1, design_id = $2, test_id = $3, device_id = $4, software_unit_id = $5 WHERE id = $6
       RETURNING id, requirement_id AS "requirementId", design_id AS "designId", test_id AS "testId", device_id AS "deviceId", software_unit_id AS "softwareUnitId"`,
      [next.requirementId, next.designId, next.testId, next.deviceId, next.softwareUnitId, req.params.linkId]
    )
    .catch(conflictOnUnique("같은 내용의 추적 연결이 이미 있습니다."));
  res.json(rows[0]);
}));
