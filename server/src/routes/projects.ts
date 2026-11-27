import { Router } from "express";
import { z } from "zod";
import { pool } from "../db";
import { loadProjectProgress } from "../services/progress";
import { getSubstitutionTokens, seedDocumentSections } from "../services/documentSeeding";
import { asyncHandler, notFound, parseBody, unprocessable, updateSet, withTransaction } from "../http";
import { auditReq } from "../services/audit";
import { MILESTONES } from "../services/milestoneReadiness";
import { CONTROL_LEVELS, defaultLevelOf, parseMilestoneList, PROGRAM_TYPE_CODES } from "../services/programType";

export const projectsRouter = Router({ caseSensitive: true });

const ProjectCreate = z.object({
  name: z.string().min(1),
  modelNo: z.string().optional(),
  managingOrg: z.string().optional(),
  deviceAbbr: z.string().optional(),
  systemVersion: z.string().optional(),
  // 사업 유형과 절차 적용 수준은 만들 때만 정한다. 수준을 생략하면 유형의 기본값, 기본값과 다르면 사유가 필요하다.
  programType: z.enum(PROGRAM_TYPE_CODES).optional(),
  controlLevel: z.enum(CONTROL_LEVELS).optional(),
  controlLevelReason: z.string().max(2000).optional(),
});

/** 사업 유형·수준·사유를 정한다(만들기·복제 공통). */
function resolveControl(input: { programType?: string; controlLevel?: string; controlLevelReason?: string }, fallback?: { programType: string; controlLevel: string; controlLevelReason: string | null }) {
  const programType = input.programType ?? fallback?.programType ?? "SYSTEM_DEV";
  const controlLevel = input.controlLevel ?? (input.programType ? undefined : fallback?.controlLevel) ?? defaultLevelOf(programType);
  const reason = input.controlLevelReason?.trim() || (input.programType || input.controlLevel ? "" : fallback?.controlLevelReason ?? "");
  if (controlLevel !== defaultLevelOf(programType) && !reason) {
    throw unprocessable("사업 유형의 기본 수준과 다르게 정하려면 사유가 필요합니다.");
  }
  return { programType, controlLevel, controlLevelReason: controlLevel === defaultLevelOf(programType) ? null : reason };
}

const PROJECT_COLUMNS = `id, name, model_no AS "modelNo",
  manual_version AS "manualVersion", managing_org AS "managingOrg",
  device_abbr AS "deviceAbbr", system_version AS "systemVersion",
  program_type AS "programType", control_level AS "controlLevel", control_level_reason AS "controlLevelReason",
  skipped_milestones AS "skippedMilestones",
  created_at AS "createdAt", updated_at AS "updatedAt"`;

/** 응답용: 열지 않는 검토회의 목록을 배열로. */
const toProject = <T extends { skippedMilestones?: string | null }>(row: T) => ({ ...row, skippedMilestones: parseMilestoneList(row.skippedMilestones) });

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
      return { ...toProject(p as { id: string; skippedMilestones?: string | null }), progressPercent: pr.percent, documentCount: pr.documentCount, confirmedCount: pr.confirmedCount };
    })
  );
  res.json(withProgress);
}));

/** 새 프로젝트를 만든 사람은 그 프로젝트의 소유자 참여자가 된다. */
async function addCreatorAsOwner(client: { query: (sql: string, params?: unknown[]) => Promise<unknown> }, projectId: string, userId: string) {
  await client.query(`INSERT INTO project_members (project_id, user_id, is_owner) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [projectId, userId, true]);
}

projectsRouter.post("/", asyncHandler(async (req, res) => {
  const body = parseBody(ProjectCreate, req.body);
  const { name, modelNo, managingOrg, deviceAbbr, systemVersion } = body;
  const control = resolveControl(body);
  const { rows } = await pool.query(
    `INSERT INTO projects (name, model_no, managing_org, device_abbr, system_version, program_type, control_level, control_level_reason)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${PROJECT_COLUMNS}`,
    [name, modelNo ?? null, managingOrg ?? null, deviceAbbr ?? null, systemVersion ?? null, control.programType, control.controlLevel, control.controlLevelReason]
  );
  await addCreatorAsOwner(pool, rows[0].id, req.user!.id);
  await auditReq(req, "PROJECT_CREATED", { targetType: "project", targetId: rows[0].id, projectId: rows[0].id, detail: { name, programType: control.programType, controlLevel: control.controlLevel } });
  res.status(201).json(toProject(rows[0]));
}));

projectsRouter.get("/:projectId", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(`SELECT ${PROJECT_COLUMNS} FROM projects WHERE id = $1`, [
    req.params.projectId,
  ]);
  if (!rows[0]) throw notFound();
  res.json(toProject(rows[0]));
}));

const ProjectUpdate = z.object({
  name: z.string().min(1).optional(),
  modelNo: z.string().optional(),
  managingOrg: z.string().optional(),
  deviceAbbr: z.string().optional(),
  systemVersion: z.string().optional(),
  // 유연 프로젝트에서 열지 않는 검토회의(준비도에서 뺀다). 사업 유형·수준은 바꿀 수 없다(복제).
  skippedMilestones: z.array(z.enum(MILESTONES.map((m) => m.code) as [string, ...string[]])).optional(),
});

projectsRouter.patch("/:projectId", asyncHandler(async (req, res) => {
  const { name, modelNo, managingOrg, deviceAbbr, systemVersion, skippedMilestones } = parseBody(ProjectUpdate, req.body);
  if (skippedMilestones) {
    const level = (await pool.query(`SELECT control_level AS "level" FROM projects WHERE id = $1`, [req.params.projectId])).rows[0]?.level;
    if (!level) throw notFound();
    if (level !== "FLEXIBLE") throw unprocessable("열지 않는 검토회의는 유연 프로젝트에서만 정할 수 있습니다.");
  }
  // 이름은 비울 수 없으므로 빈 값이면 바꾸지 않는다.
  const u = updateSet({
    name: name || undefined, model_no: modelNo, managing_org: managingOrg, device_abbr: deviceAbbr, system_version: systemVersion,
    skipped_milestones: skippedMilestones ? [...new Set(skippedMilestones)].join(",") || null : undefined,
  });
  if (u.empty) throw unprocessable("수정할 필드가 없습니다.");
  const { rows } = await pool.query(`UPDATE projects SET ${u.sql} WHERE id = ${u.next()} RETURNING ${PROJECT_COLUMNS}`, [...u.values, req.params.projectId]);
  if (!rows[0]) throw notFound();
  await auditReq(req, "PROJECT_UPDATED", { targetType: "project", targetId: req.params.projectId, projectId: req.params.projectId, detail: { fields: Object.keys(req.body ?? {}) } });
  res.json(toProject(rows[0]));
}));

// 프로젝트 복제: 기본정보·산출물 선택(테일러링, 프로젝트 공통 문서만)·공유 블록(개념도·용어집)을 복제한다.
// 버전/CR/추적성/베이스라인/CSCI별 문서는 새 프로젝트에서 처음부터 새로 시작하므로 복제하지 않는다.
// 사업 유형·수준은 복제할 때 다시 고를 수 있다(생략하면 원본과 같게).
const ProjectClone = z.object({
  name: z.string().min(1),
  programType: z.enum(PROGRAM_TYPE_CODES).optional(),
  controlLevel: z.enum(CONTROL_LEVELS).optional(),
  controlLevelReason: z.string().max(2000).optional(),
});

projectsRouter.post("/:projectId/clone", asyncHandler(async (req, res) => {
  const body = parseBody(ProjectClone, req.body);
  const { projectId } = req.params;
  const result = await withTransaction(async (client) => {

    const source = await client.query(`SELECT ${PROJECT_COLUMNS} FROM projects WHERE id = $1`, [projectId]);
    if (!source.rows[0]) {
      throw notFound();
    }
    const src = source.rows[0];
    const control = resolveControl(body, src);

    const created = await client.query(
      `INSERT INTO projects (name, model_no, managing_org, device_abbr, system_version, program_type, control_level, control_level_reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${PROJECT_COLUMNS}`,
      [body.name, src.modelNo, src.managingOrg, src.deviceAbbr, src.systemVersion, control.programType, control.controlLevel, control.controlLevelReason]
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
  res.status(201).json(toProject(result));
}));

projectsRouter.delete("/:projectId", asyncHandler(async (req, res) => {
  const name = (await pool.query(`SELECT name FROM projects WHERE id = $1`, [req.params.projectId])).rows[0]?.name;
  const { rowCount } = await pool.query(`DELETE FROM projects WHERE id = $1`, [req.params.projectId]);
  if (!rowCount) throw notFound();
  await auditReq(req, "PROJECT_DELETED", { targetType: "project", targetId: req.params.projectId, projectId: req.params.projectId, detail: { name } });
  res.status(204).send();
}));
