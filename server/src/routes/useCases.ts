import { Router } from "express";
import { z } from "zod";
import { pool } from "../db";
import { asyncHandler, conflictOnUnique, isUuid, notFound, parseBody, unprocessable, updateSet } from "../http";
import { idSchema } from "../schemas";
import { FUNCTION_CODE_LIST, nextUseCaseCode } from "../services/identifiers";
import { deviceInProject } from "../services/ownership";
import { refreshRequirementDocs } from "../services/requirementDocs";

// Use Case: 등록(식별자·이름·기능구분·담당 CSCI)과 목록. 요구사항과의 연결은 요구사항 쪽에서 한다(PATCH requirements의 useCaseIds).
// 명세·다이어그램은 다루지 않는다. SRS의 "관련 Use Case" 칸과 부록A "Use Case 목록"에 쓰인다.
export const useCasesRouter = Router({ caseSensitive: true });

const CATEGORY = z.enum(FUNCTION_CODE_LIST);
const Create = z.object({ code: idSchema.optional(), name: z.string().max(300).optional(), category: CATEGORY.optional(), deviceId: z.string().min(1).optional() });
const Update = z.object({ code: idSchema.optional(), name: z.string().max(300).nullable().optional(), category: CATEGORY.nullable().optional(), deviceId: z.string().nullable().optional() });
const COLUMNS = `id, project_id AS "projectId", code, name, category, device_id AS "deviceId"`;
const DUPLICATE = "이 프로젝트에 같은 Use Case 식별자가 이미 있습니다.";

useCasesRouter.get("/projects/:projectId/use-cases", asyncHandler(async (req, res) => {
  const rows = (await pool.query(`SELECT ${COLUMNS} FROM use_cases WHERE project_id = $1 ORDER BY code`, [req.params.projectId])).rows;
  const links = (
    await pool.query(`SELECT ruc.use_case_id AS u, ruc.requirement_id AS r FROM requirement_use_cases ruc JOIN use_cases uc ON uc.id = ruc.use_case_id WHERE uc.project_id = $1 ORDER BY ruc.requirement_id`, [req.params.projectId])
  ).rows as { u: string; r: string }[];
  res.json(rows.map((uc) => ({ ...uc, requirementIds: links.filter((l) => l.u === uc.id).map((l) => l.r) })));
}));

// 다음 식별자 미리보기(저장하지 않는다)
useCasesRouter.get("/projects/:projectId/use-cases/next-code", asyncHandler(async (req, res) => {
  const q = parseBody(z.object({ category: CATEGORY.optional(), deviceId: z.string().optional() }), req.query);
  res.json({ code: await nextUseCaseCode(pool, req.params.projectId, { category: q.category, deviceId: q.deviceId || null }) });
}));

useCasesRouter.post("/projects/:projectId/use-cases", asyncHandler(async (req, res) => {
  const body = parseBody(Create, req.body);
  const projectId = req.params.projectId;
  if (body.deviceId && !(await deviceInProject(body.deviceId, projectId))) throw unprocessable("담당 CSCI가 이 프로젝트의 것이 아닙니다.");
  const code = body.code ?? (await nextUseCaseCode(pool, projectId, { category: body.category, deviceId: body.deviceId }));
  const { rows } = await pool
    .query(`INSERT INTO use_cases (project_id, code, name, category, device_id) VALUES ($1,$2,$3,$4,$5) RETURNING ${COLUMNS}`, [projectId, code, body.name?.trim() || null, body.category ?? null, body.deviceId ?? null])
    .catch(conflictOnUnique(DUPLICATE));
  await refreshRequirementDocs(projectId);
  res.status(201).json({ ...rows[0], requirementIds: [] });
}));

useCasesRouter.patch("/projects/:projectId/use-cases/:useCaseId", asyncHandler(async (req, res) => {
  const body = parseBody(Update, req.body);
  const { projectId, useCaseId } = req.params;
  if (!isUuid(useCaseId)) throw notFound("Use Case를 찾을 수 없습니다.");
  if (body.deviceId && !(await deviceInProject(body.deviceId, projectId))) throw unprocessable("담당 CSCI가 이 프로젝트의 것이 아닙니다.");
  const set = updateSet({ code: body.code, name: body.name === undefined ? undefined : body.name?.trim() || null, category: body.category, device_id: body.deviceId === undefined ? undefined : body.deviceId || null });
  if (!set.empty) {
    const done = await pool.query(`UPDATE use_cases SET ${set.sql} WHERE id = ${set.next()} AND project_id = ${set.next()}`, [...set.values, useCaseId, projectId]).catch(conflictOnUnique(DUPLICATE));
    if (!done.rowCount) throw notFound("Use Case를 찾을 수 없습니다.");
  }
  const row = (await pool.query(`SELECT ${COLUMNS} FROM use_cases WHERE id = $1 AND project_id = $2`, [useCaseId, projectId])).rows[0];
  if (!row) throw notFound("Use Case를 찾을 수 없습니다.");
  await refreshRequirementDocs(projectId);
  res.json(row);
}));

useCasesRouter.delete("/projects/:projectId/use-cases/:useCaseId", asyncHandler(async (req, res) => {
  const { projectId, useCaseId } = req.params;
  if (!isUuid(useCaseId)) throw notFound("Use Case를 찾을 수 없습니다.");
  const done = await pool.query(`DELETE FROM use_cases WHERE id = $1 AND project_id = $2`, [useCaseId, projectId]);
  if (!done.rowCount) throw notFound("Use Case를 찾을 수 없습니다.");
  await refreshRequirementDocs(projectId);
  res.status(204).send();
}));
