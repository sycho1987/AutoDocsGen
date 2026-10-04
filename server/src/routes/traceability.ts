import { Router } from "express";
import { z } from "zod";
import { pool } from "../db";
import { asyncHandler, notFound, parseBody, unprocessable } from "../http";

export const traceabilityRouter = Router();

const REQUIREMENT_CATEGORIES = ["SFR", "IEIR", "IDR", "SSR", "ECRR", "SQR", "ETR"] as const;
const DESIGN_TYPES = ["STRUCTURE", "INTERFACE", "DATABASE"] as const;
const TEST_STATUSES = ["NOT_STARTED", "PASS", "FAIL", "BLOCKED"] as const;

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
  status: z.enum(TEST_STATUSES).optional(),
  description: z.string().optional(),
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
    `SELECT id, project_id AS "projectId", status, description
     FROM test_cases WHERE project_id = $1 ORDER BY id`,
    [req.params.projectId]
  );
  res.json(rows);
}));

traceabilityRouter.post("/projects/:projectId/test-cases", asyncHandler(async (req, res) => {
  const body = parseBody(TestCaseCreate, req.body);
  const { rows } = await pool.query(
    `INSERT INTO test_cases (id, project_id, status, description) VALUES ($1,$2,$3,$4)
     RETURNING id, project_id AS "projectId", status, description`,
    [body.id, req.params.projectId, body.status ?? "NOT_STARTED", body.description ?? null]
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
    ? (await pool.query(`SELECT id, project_id AS "projectId", status, description FROM test_cases WHERE id = ANY($1)`, [testIds])).rows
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
