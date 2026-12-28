import { Router } from "express";
import { pool } from "../db";
import { requireAdmin } from "../auth";
import { asyncHandler, unprocessable } from "../http";

// 감사 로그 조회(관리자 전용). 지우거나 고치는 API는 없다.
export const auditRouter = Router({ caseSensitive: true });
auditRouter.use(requireAdmin);

const COLUMNS = `id, at, actor_id AS "actorId", actor_name AS "actorName", actor_role AS "actorRole", action,
  target_type AS "targetType", target_id AS "targetId", project_id AS "projectId", detail, ip`;

/** 날짜 형식이 올바른지 확인한다(잘못된 값은 서버 오류가 아니라 422). */
function dateParam(name: string, value: string): Date {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw unprocessable(`${name} 날짜 형식이 올바르지 않습니다(예: 2026-10-13).`);
  return d;
}

auditRouter.get("/", asyncHandler(async (req, res) => {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown) => {
    params.push(value);
    where.push(sql.replace("?", `$${params.length}`));
  };
  const q = req.query;
  if (typeof q.action === "string" && q.action) add("action = ?", q.action);
  if (typeof q.actorId === "string" && q.actorId) add("actor_id = ?", q.actorId);
  if (typeof q.projectId === "string" && q.projectId) add("project_id = ?", q.projectId);
  if (typeof q.targetType === "string" && q.targetType) add("target_type = ?", q.targetType);
  if (typeof q.from === "string" && q.from) add("at >= ?", dateParam("from", q.from).toISOString());
  if (typeof q.to === "string" && q.to) add("at <= ?", new Date(dateParam("to", q.to).getTime() + 86400000).toISOString()); // 'to' 날짜의 끝까지
  if (typeof q.q === "string" && q.q.trim()) {
    params.push(`%${q.q.trim().toLowerCase()}%`);
    where.push(`(LOWER(COALESCE(actor_name,'')) LIKE $${params.length} OR LOWER(COALESCE(target_id,'')) LIKE $${params.length} OR LOWER(action) LIKE $${params.length})`);
  }
  const limit = Math.min(Math.max(Math.trunc(Number(q.limit)) || 50, 1), 200);
  const offset = Math.min(Math.max(Math.trunc(Number(q.offset)) || 0, 0), Number.MAX_SAFE_INTEGER);
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const total = Number((await pool.query(`SELECT COUNT(*) AS n FROM audit_logs ${clause}`, params)).rows[0].n);
  const { rows } = await pool.query(`SELECT ${COLUMNS} FROM audit_logs ${clause} ORDER BY at DESC, id LIMIT ${limit} OFFSET ${offset}`, params);
  res.setHeader("X-Total-Count", String(total));
  res.json(rows);
}));

// 필터 선택지용: 지금까지 기록된 동작 종류
auditRouter.get("/actions", asyncHandler(async (_req, res) => {
  const { rows } = await pool.query(`SELECT DISTINCT action FROM audit_logs ORDER BY action`);
  res.json(rows.map((r) => r.action));
}));
