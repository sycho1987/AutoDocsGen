import { Router } from "express";
import { z } from "zod";
import { pool } from "../db";
import { loadProjectProgress } from "../services/progress";
import { getSubstitutionTokens, seedDocumentSections } from "../services/documentSeeding";
import { asyncHandler, notFound, parseBody, unprocessable, withTransaction } from "../http";
import { auditReq } from "../services/audit";

export const projectsRouter = Router();

const ProjectCreate = z.object({
  name: z.string().min(1),
  modelNo: z.string().optional(),
  managingOrg: z.string().optional(),
  deviceAbbr: z.string().optional(),
  systemVersion: z.string().optional(),
});

const PROJECT_COLUMNS = `id, name, model_no AS "modelNo",
  manual_version AS "manualVersion", managing_org AS "managingOrg",
  device_abbr AS "deviceAbbr", system_version AS "systemVersion",
  created_at AS "createdAt", updated_at AS "updatedAt"`;

// 목록: 전체 관리자는 모든 프로젝트, 그 외에는 참여자로 등록된 프로젝트만.
projectsRouter.get("/", asyncHandler(async (req, res) => {
  const admin = req.user?.role === "ADMIN";
  const { rows } = await pool.query(
    admin
      ? `SELECT ${PROJECT_COLUMNS} FROM projects ORDER BY created_at DESC`
      : `SELECT ${PROJECT_COLUMNS} FROM projects WHERE id IN (SELECT project_id FROM project_members WHERE user_id = $1) ORDER BY created_at DESC`,
    admin ? [] : [req.user!.id]
  );
  // 목록의 진도 링: 프로젝트마다 작성 진도(%)와 작성 대상 문서·승인 문서 수를 붙인다.
  const withProgress = await Promise.all(
    rows.map(async (p: { id: string }) => {
      const pr = await loadProjectProgress(p.id);
      return { ...p, progressPercent: pr.percent, documentCount: pr.documentCount, approvedCount: pr.approvedCount };
    })
  );
  res.json(withProgress);
}));

/** 새 프로젝트를 만든 사람은 그 프로젝트의 소유자 참여자가 된다. */
async function addCreatorAsOwner(client: { query: (sql: string, params?: unknown[]) => Promise<unknown> }, projectId: string, userId: string) {
  await client.query(`INSERT INTO project_members (project_id, user_id, is_owner) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [projectId, userId, true]);
}

projectsRouter.post("/", asyncHandler(async (req, res) => {
  const { name, modelNo, managingOrg, deviceAbbr, systemVersion } = parseBody(ProjectCreate, req.body);
  const { rows } = await pool.query(
    `INSERT INTO projects (name, model_no, managing_org, device_abbr, system_version)
     VALUES ($1,$2,$3,$4,$5) RETURNING ${PROJECT_COLUMNS}`,
    [name, modelNo ?? null, managingOrg ?? null, deviceAbbr ?? null, systemVersion ?? null]
  );
  await addCreatorAsOwner(pool, rows[0].id, req.user!.id);
  await auditReq(req, "PROJECT_CREATED", { targetType: "project", targetId: rows[0].id, projectId: rows[0].id, detail: { name } });
  res.status(201).json(rows[0]);
}));

projectsRouter.get("/:projectId", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(`SELECT ${PROJECT_COLUMNS} FROM projects WHERE id = $1`, [
    req.params.projectId,
  ]);
  if (!rows[0]) throw notFound();
  res.json(rows[0]);
}));

const ProjectUpdate = z.object({
  name: z.string().min(1).optional(),
  modelNo: z.string().optional(),
  managingOrg: z.string().optional(),
  deviceAbbr: z.string().optional(),
  systemVersion: z.string().optional(),
});

projectsRouter.patch("/:projectId", asyncHandler(async (req, res) => {
  const { name, modelNo, managingOrg, deviceAbbr, systemVersion } = parseBody(ProjectUpdate, req.body);
  if (
    !name &&
    modelNo === undefined &&
    managingOrg === undefined &&
    deviceAbbr === undefined &&
    systemVersion === undefined
  ) {
    throw unprocessable("수정할 필드가 없습니다.");
  }
  const sets: string[] = [];
  const values: unknown[] = [];
  if (name) {
    values.push(name);
    sets.push(`name = $${values.length}`);
  }
  if (modelNo !== undefined) {
    values.push(modelNo);
    sets.push(`model_no = $${values.length}`);
  }
  if (managingOrg !== undefined) {
    values.push(managingOrg);
    sets.push(`managing_org = $${values.length}`);
  }
  if (deviceAbbr !== undefined) {
    values.push(deviceAbbr);
    sets.push(`device_abbr = $${values.length}`);
  }
  if (systemVersion !== undefined) {
    values.push(systemVersion);
    sets.push(`system_version = $${values.length}`);
  }
  values.push(req.params.projectId);
  const { rows } = await pool.query(
    `UPDATE projects SET ${sets.join(", ")} WHERE id = $${values.length} RETURNING ${PROJECT_COLUMNS}`,
    values
  );
  if (!rows[0]) throw notFound();
  await auditReq(req, "PROJECT_UPDATED", { targetType: "project", targetId: req.params.projectId, projectId: req.params.projectId, detail: { fields: Object.keys(req.body ?? {}) } });
  res.json(rows[0]);
}));

// 프로젝트 복제: 기본정보·산출물 선택(테일러링, 프로젝트 공통 문서만)·공유 블록(개념도·용어집)을 복제한다.
// 버전/CR/추적성/베이스라인/CSCI별 문서는 새 프로젝트에서 처음부터 새로 시작하므로 복제하지 않는다.
const ProjectClone = z.object({ name: z.string().min(1) });

projectsRouter.post("/:projectId/clone", asyncHandler(async (req, res) => {
  const body = parseBody(ProjectClone, req.body);
  const { projectId } = req.params;
  const result = await withTransaction(async (client) => {

    const source = await client.query(`SELECT ${PROJECT_COLUMNS} FROM projects WHERE id = $1`, [projectId]);
    if (!source.rows[0]) {
      throw notFound();
    }
    const src = source.rows[0];

    const created = await client.query(
      `INSERT INTO projects (name, model_no, managing_org, device_abbr, system_version)
       VALUES ($1,$2,$3,$4,$5) RETURNING ${PROJECT_COLUMNS}`,
      [body.name, src.modelNo, src.managingOrg, src.deviceAbbr, src.systemVersion]
    );
    const newProject = created.rows[0];

    const sourceDocs = await client.query(
      `SELECT document_type_code AS "documentTypeCode", status FROM project_documents
       WHERE project_id = $1 AND device_id IS NULL`,
      [projectId]
    );
    const substitutionTokens = await getSubstitutionTokens(client, newProject.id);
    for (const doc of sourceDocs.rows) {
      const inserted = await client.query(
        `INSERT INTO project_documents (project_id, document_type_code, status) VALUES ($1,$2,$3) RETURNING id`,
        [newProject.id, doc.documentTypeCode, doc.status]
      );
      if (doc.status !== "TAILORED_OUT") {
        await seedDocumentSections(client, inserted.rows[0].id, doc.documentTypeCode, substitutionTokens);
      }
    }

    const sharedBlocks = await client.query(
      `SELECT id, block_type AS "blockType" FROM content_blocks WHERE owner_project_id = $1 AND scope = 'SHARED'`,
      [projectId]
    );
    for (const block of sharedBlocks.rows) {
      const rev = await client.query(
        `SELECT payload FROM content_block_revisions WHERE block_id = $1 ORDER BY revision_no DESC LIMIT 1`,
        [block.id]
      );
      if (!rev.rows[0]) continue;
      const newBlock = await client.query(
        `INSERT INTO content_blocks (scope, block_type, owner_project_id) VALUES ('SHARED',$1,$2) RETURNING id`,
        [block.blockType, newProject.id]
      );
      await client.query(`INSERT INTO content_block_revisions (block_id, revision_no, payload) VALUES ($1,1,$2)`, [
        newBlock.rows[0].id,
        rev.rows[0].payload,
      ]);
    }

    await addCreatorAsOwner(client, newProject.id, req.user!.id);
    return newProject;
  });
  await auditReq(req, "PROJECT_CLONED", { targetType: "project", targetId: result.id, projectId: result.id, detail: { from: projectId, name: body.name } });
  res.status(201).json(result);
}));

projectsRouter.delete("/:projectId", asyncHandler(async (req, res) => {
  const name = (await pool.query(`SELECT name FROM projects WHERE id = $1`, [req.params.projectId])).rows[0]?.name;
  const { rowCount } = await pool.query(`DELETE FROM projects WHERE id = $1`, [req.params.projectId]);
  if (!rowCount) throw notFound();
  await auditReq(req, "PROJECT_DELETED", { targetType: "project", targetId: req.params.projectId, projectId: req.params.projectId, detail: { name } });
  res.status(204).send();
}));
