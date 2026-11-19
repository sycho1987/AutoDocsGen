import { Router } from "express";
import { z } from "zod";
import { pool } from "../db";
import { asyncHandler, conflict, HttpError, notFound, parseBody, unprocessable, updateSet } from "../http";
import { CAPABILITIES, CAPABILITY_LABELS, can, ROLE_CAPABILITIES, ROLE_LABELS, USER_ROLES } from "../permissions";
import { auditReq } from "../services/audit";

// 프로젝트 참여자 관리. 조회는 참여자 누구나, 변경은 프로젝트 소유자 또는 전체 관리자만(access.ts의 규칙).
export const membersRouter = Router({ caseSensitive: true });

// 프로젝트 안에서 따로 줄 수 있는 역할(전체 관리자 역할은 줄 수 없다)
const PROJECT_ROLES = USER_ROLES.filter((r) => r !== "ADMIN") as [string, ...string[]];
const MEMBER_COLUMNS = `pm.user_id AS "userId", u.name, u.email, u.affiliation, u.department, u.job_title AS "jobTitle", u.role AS "defaultRole", pm.role, pm.is_owner AS "isOwner", u.active, pm.added_at AS "addedAt"`;
const toMember = (r: Record<string, unknown>) => ({ ...r, isOwner: Boolean(r.isOwner), active: Boolean(r.active) });

// 역할별 권한표(화면에서 역할을 고를 때 보여 주는 안내용)
membersRouter.get("/permissions", (_req, res) => {
  res.json({
    capabilities: CAPABILITIES.map((id) => ({ id, label: CAPABILITY_LABELS[id] })),
    roles: USER_ROLES.map((role) => ({ role, label: ROLE_LABELS[role], capabilities: ROLE_CAPABILITIES[role] })),
  });
});

// 내 권한: 화면이 버튼을 보이거나 막는 데 쓴다. 서버는 별도로 모든 요청을 검사한다.
membersRouter.get("/projects/:projectId/access", asyncHandler(async (req, res) => {
  const access = req.access!;
  res.json({ role: access.role, isOwner: access.isOwner, capabilities: CAPABILITIES.filter((c) => can(access.role, c)) });
}));

membersRouter.get("/projects/:projectId/members", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${MEMBER_COLUMNS} FROM project_members pm JOIN users u ON u.id = pm.user_id WHERE pm.project_id = $1 ORDER BY pm.is_owner DESC, u.name`,
    [req.params.projectId]
  );
  res.json(rows.map(toMember));
}));

// 참여자로 추가할 수 있는 사용자(활성이고 아직 참여자가 아닌 사람)
membersRouter.get("/projects/:projectId/member-candidates", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, name, email, role FROM users WHERE active = $1 AND id NOT IN (SELECT user_id FROM project_members WHERE project_id = $2) ORDER BY name`,
    [true, req.params.projectId]
  );
  res.json(rows);
}));

const MemberAdd = z.object({ userId: z.string().uuid(), role: z.enum(PROJECT_ROLES).nullable().optional(), isOwner: z.boolean().optional() });
const MemberUpdate = z.object({ role: z.enum(PROJECT_ROLES).nullable().optional(), isOwner: z.boolean().optional() });

/** 소유자가 한 명도 남지 않게 되는 변경을 막는다(전체 관리자는 어느 프로젝트든 관리할 수 있어도, 소유자 없는 프로젝트를 만들지 않는다). */
async function assertOwnerRemains(projectId: string, exceptUserId: string) {
  const others = Number((await pool.query(`SELECT COUNT(*) AS n FROM project_members WHERE project_id = $1 AND is_owner = $2 AND user_id <> $3`, [projectId, true, exceptUserId])).rows[0].n);
  if (others === 0) throw conflict("프로젝트에는 소유자가 한 명 이상 있어야 합니다. 다른 소유자를 먼저 지정하세요.");
}

membersRouter.post("/projects/:projectId/members", asyncHandler(async (req, res) => {
  const d = parseBody(MemberAdd, req.body);
  const { projectId } = req.params;
  const user = (await pool.query(`SELECT id, name, active FROM users WHERE id = $1`, [d.userId])).rows[0];
  if (!user) throw notFound("사용자를 찾을 수 없습니다.");
  if (!Boolean(user.active)) throw unprocessable("비활성화된 사용자는 참여자로 추가할 수 없습니다.");
  const exists = (await pool.query(`SELECT 1 FROM project_members WHERE project_id = $1 AND user_id = $2`, [projectId, d.userId])).rows[0];
  if (exists) throw conflict("이미 참여자입니다.");
  await pool.query(`INSERT INTO project_members (project_id, user_id, role, is_owner) VALUES ($1,$2,$3,$4)`, [projectId, d.userId, d.role ?? null, d.isOwner ?? false]);
  await auditReq(req, "MEMBER_ADDED", { targetType: "user", targetId: d.userId, projectId, detail: { name: user.name, role: d.role ?? null, isOwner: d.isOwner ?? false } });
  res.status(201).json({ userId: d.userId });
}));

membersRouter.patch("/projects/:projectId/members/:userId", asyncHandler(async (req, res) => {
  const d = parseBody(MemberUpdate, req.body);
  if (d.role === undefined && d.isOwner === undefined) throw unprocessable("수정할 필드가 없습니다.");
  const { projectId, userId } = req.params;
  // 작성·승인 분리: 소유자가 자기 자신의 프로젝트 역할(예: 승인자)을 직접 정하지 못한다. 다른 소유자나 전체 관리자가 바꾼다.
  if (d.role !== undefined && userId === req.user!.id && req.user!.role !== "ADMIN") throw new HttpError(403, "본인의 프로젝트 역할은 직접 바꿀 수 없습니다. 다른 소유자나 관리자에게 요청하세요.");
  const current = (await pool.query(`SELECT is_owner AS "isOwner" FROM project_members WHERE project_id = $1 AND user_id = $2`, [projectId, userId])).rows[0];
  if (!current) throw notFound();
  if (d.isOwner === false && Boolean(current.isOwner)) await assertOwnerRemains(projectId, userId);
  const u = updateSet({ role: d.role, is_owner: d.isOwner });
  await pool.query(`UPDATE project_members SET ${u.sql} WHERE project_id = ${u.next()} AND user_id = ${u.next()}`, [...u.values, projectId, userId]);
  await auditReq(req, "MEMBER_UPDATED", { targetType: "user", targetId: userId, projectId, detail: d });
  res.status(204).send();
}));

membersRouter.delete("/projects/:projectId/members/:userId", asyncHandler(async (req, res) => {
  const { projectId, userId } = req.params;
  const current = (await pool.query(`SELECT is_owner AS "isOwner" FROM project_members WHERE project_id = $1 AND user_id = $2`, [projectId, userId])).rows[0];
  if (!current) throw notFound();
  if (Boolean(current.isOwner)) await assertOwnerRemains(projectId, userId);
  await pool.query(`DELETE FROM project_members WHERE project_id = $1 AND user_id = $2`, [projectId, userId]);
  await auditReq(req, "MEMBER_REMOVED", { targetType: "user", targetId: userId, projectId });
  res.status(204).send();
}));
