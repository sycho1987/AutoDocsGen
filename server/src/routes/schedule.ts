import { Router } from "express";
import { z } from "zod";
import { pool } from "../db";
import { asyncHandler, notFound, parseBody, unprocessable } from "../http";
import { auditReq } from "../services/audit";
import { refreshScheduleBlocks } from "../services/generators";
import { loadSchedule } from "../services/scheduleDiagrams";

// 프로젝트 일정: 작업(기간)과 주요 마일스톤 회의(이름·날짜). 바뀌면 SDP 6장의 간트·일정 표를 갱신한다.
// 접근 통제는 access.ts의 /projects/:id/... 규칙(조회 READ, 변경 EDIT)을 따른다.
export const scheduleRouter = Router({ caseSensitive: true });

const DateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "날짜는 YYYY-MM-DD 형식이어야 합니다.").refine((s) => {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}, "존재하지 않는 날짜입니다.");
const Name = z.string().trim().min(1, "이름을 입력하세요.").max(100);
const Group = z.string().trim().max(60).nullable().optional();

const ItemCreate = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("TASK"), name: Name, groupName: Group, startDate: DateStr, endDate: DateStr }),
  z.object({ kind: z.literal("MILESTONE"), name: Name, startDate: DateStr }),
]);
const ItemUpdate = z.object({ name: Name.optional(), groupName: Group, startDate: DateStr.optional(), endDate: DateStr.optional() });

scheduleRouter.get("/projects/:projectId/schedule", asyncHandler(async (req, res) => {
  res.json({ items: await loadSchedule(pool, req.params.projectId) });
}));

scheduleRouter.post("/projects/:projectId/schedule", asyncHandler(async (req, res) => {
  const d = parseBody(ItemCreate, req.body);
  const { projectId } = req.params;
  if (d.kind === "TASK" && d.endDate < d.startDate) throw unprocessable("종료일은 시작일보다 빠를 수 없습니다.");
  const order = Number((await pool.query(`SELECT COALESCE(MAX(sort_order) + 1, 0) AS n FROM project_schedule_items WHERE project_id = $1`, [projectId])).rows[0].n);
  const item = (
    await pool.query(
      `INSERT INTO project_schedule_items (project_id, kind, group_name, name, start_date, end_date, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, kind, group_name AS "groupName", name, start_date AS "startDate", end_date AS "endDate", sort_order AS "sortOrder"`,
      [projectId, d.kind, d.kind === "TASK" ? d.groupName?.trim() || null : null, d.name, d.startDate, d.kind === "TASK" ? d.endDate : null, order]
    )
  ).rows[0];
  await auditReq(req, "SCHEDULE_CHANGED", { targetType: "schedule", targetId: item.id, projectId, detail: { action: "add", kind: d.kind, name: d.name } });
  await refreshScheduleBlocks(projectId);
  res.status(201).json(item);
}));

scheduleRouter.patch("/projects/:projectId/schedule/:itemId", asyncHandler(async (req, res) => {
  const d = parseBody(ItemUpdate, req.body);
  const { projectId, itemId } = req.params;
  const cur = (await pool.query(`SELECT kind, group_name AS "groupName", start_date AS "startDate", end_date AS "endDate" FROM project_schedule_items WHERE id = $1 AND project_id = $2`, [itemId, projectId])).rows[0];
  if (!cur) throw notFound("일정 항목을 찾을 수 없습니다.");
  const start = d.startDate ?? cur.startDate;
  const end = cur.kind === "TASK" ? (d.endDate ?? cur.endDate) : null;
  if (cur.kind === "TASK" && end < start) throw unprocessable("종료일은 시작일보다 빠를 수 없습니다.");
  const group = cur.kind === "TASK" && d.groupName !== undefined ? d.groupName?.trim() || null : cur.groupName;
  const item = (
    await pool.query(
      `UPDATE project_schedule_items SET name = COALESCE($1, name), group_name = $2, start_date = $3, end_date = $4
       WHERE id = $5 AND project_id = $6 RETURNING id, kind, group_name AS "groupName", name, start_date AS "startDate", end_date AS "endDate", sort_order AS "sortOrder"`,
      [d.name ?? null, group, start, end, itemId, projectId]
    )
  ).rows[0];
  await auditReq(req, "SCHEDULE_CHANGED", { targetType: "schedule", targetId: itemId, projectId, detail: { action: "update", name: item.name } });
  await refreshScheduleBlocks(projectId);
  res.json(item);
}));

scheduleRouter.delete("/projects/:projectId/schedule/:itemId", asyncHandler(async (req, res) => {
  const { projectId, itemId } = req.params;
  const row = (await pool.query(`DELETE FROM project_schedule_items WHERE id = $1 AND project_id = $2 RETURNING name`, [itemId, projectId])).rows[0];
  if (!row) throw notFound("일정 항목을 찾을 수 없습니다.");
  await auditReq(req, "SCHEDULE_CHANGED", { targetType: "schedule", targetId: itemId, projectId, detail: { action: "delete", name: row.name } });
  await refreshScheduleBlocks(projectId);
  res.status(204).end();
}));
