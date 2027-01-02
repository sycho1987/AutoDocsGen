import { refreshRequirementDocs, requirementSyncFailures } from "../services/requirementDocs";
import { parseMethods } from "../services/verification";
import { loadParents } from "../services/requirementParents";
import { Router } from "express";
import { z } from "zod";
import { pool } from "../db";
import { asyncHandler, conflictOnUnique, notFound, parseBody, unprocessable } from "../http";

// 추적 연결(요구사항↔설계↔시험)과 추적성 매트릭스. 식별자 관리는 traceabilityItems.ts.
export const traceabilityRouter = Router({ caseSensitive: true });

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

traceabilityRouter.get("/projects/:projectId/traceability-matrix", asyncHandler(async (req, res) => {
  const categoryFilter = req.query.category as string | undefined;
  const coverageFilter = req.query.coverage as string | undefined;
  const deviceFilter = req.query.deviceId as string | undefined; // 담당 CSCI로 거르기(빈 값 = 전체, "none" = 체계 수준)

  const reqParams: any[] = [req.params.projectId];
  let reqSql = `SELECT r.id, r.project_id AS "projectId", r.category, r.description, r.parent_requirement_id AS "parentRequirementId",
       r.title, r.source, r.source_ref AS "sourceRef", r.verification_methods AS "verificationMethods", r.subcategory, r.design_overview AS "designOverview", r.design_decisions AS "designDecisions",
       r.device_id AS "deviceId", r.software_unit_id AS "softwareUnitId", d.name AS "deviceName", su.name AS "softwareUnitName"
     FROM requirement_items r LEFT JOIN devices d ON d.id = r.device_id LEFT JOIN software_units su ON su.id = r.software_unit_id WHERE r.project_id = $1`;
  if (categoryFilter) {
    reqParams.push(categoryFilter);
    reqSql += ` AND r.category = $${reqParams.length}`;
  }
  if (deviceFilter === "none") reqSql += ` AND r.device_id IS NULL`;
  else if (deviceFilter) {
    reqParams.push(deviceFilter);
    reqSql += ` AND r.device_id = $${reqParams.length}`;
  }
  reqSql += ` ORDER BY r.id`;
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
    ? (await pool.query(`SELECT id, project_id AS "projectId", type, category, description FROM design_items WHERE id = ANY($1) AND project_id = $2`, [designIds, req.params.projectId])).rows
    : [];
  const tests = testIds.length
    ? (await pool.query(`SELECT id, project_id AS "projectId", description FROM test_cases WHERE id = ANY($1) AND project_id = $2`, [testIds, req.params.projectId])).rows
    : [];
  const designById = new Map(designs.map((d) => [d.id, d]));
  const testById = new Map(tests.map((t) => [t.id, t]));

  // 상위 요구사항(여러 개)과, 이 요구사항을 상위로 둔 요구사항(체계 요구사항의 할당 대상)
  const parents = await loadParents(pool, req.params.projectId);
  const children = new Map<string, string[]>();
  for (const [child, list] of parents) for (const p of list) (children.get(p) ?? children.set(p, []).get(p)!).push(child);

  let rows = requirements.rows.map((r) => {
    const requirement = { ...r, verificationMethods: parseMethods(r.verificationMethods), parentRequirementIds: parents.get(r.id) ?? [], allocatedTo: (children.get(r.id) ?? []).sort() };
    const myLinks = links.filter((l) => l.requirementId === requirement.id);
    const rowDesigns = [...new Set(myLinks.map((l) => l.designId).filter(Boolean))].map((id) => designById.get(id)).filter(Boolean);
    const rowTests = [...new Set(myLinks.map((l) => l.testId).filter(Boolean))].map((id) => testById.get(id)).filter(Boolean);
    return {
      requirement,
      designs: rowDesigns,
      tests: rowTests,
      // 체계 요구사항은 SW 요구사항에 할당되면(하위 요구사항이 있으면) 추적이 이어진 것으로 본다(설계·시험은 SW 요구사항 쪽에서 잇는다).
      hasCoverageGap: rowDesigns.length === 0 && rowTests.length === 0 && requirement.allocatedTo.length === 0,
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
  if (projectId) await refreshRequirementDocs(projectId);
  res.status(201).json(rows[0]);
}));

// 요구사항 자료를 문서에 반영하지 못한 문서(서버 메모리). 다시 반영하면 지금 자료로 관련 문서를 모두 다시 맞추고 남은 실패를 돌려준다.
traceabilityRouter.get("/projects/:projectId/requirement-sync", asyncHandler(async (req, res) => {
  res.json({ failures: requirementSyncFailures(req.params.projectId) });
}));

traceabilityRouter.post("/projects/:projectId/requirement-sync", asyncHandler(async (req, res) => {
  await refreshRequirementDocs(req.params.projectId);
  res.json({ failures: requirementSyncFailures(req.params.projectId) });
}));

traceabilityRouter.delete("/traceability-links/:linkId", asyncHandler(async (req, res) => {
  await pool.query(`DELETE FROM traceability_links WHERE id = $1`, [req.params.linkId]);
  if (req.access?.projectId) await refreshRequirementDocs(req.access.projectId);
  res.status(204).send();
}));

// ───────────── 요구사항·설계·시험 식별자: 수정(식별자 변경 포함)·삭제, 추적 연결 목록·수정 ─────────────
// 식별자(기본키)를 바꾸면 그 식별자를 가리키는 연결도 새 식별자로 옮긴다. 삭제는 연결이 딸려 있으면 영향을 알리고(409) 확인(?confirm=true) 뒤에 한다.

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
  if (req.access?.projectId) await refreshRequirementDocs(req.access.projectId);
  res.json(rows[0]);
}));
