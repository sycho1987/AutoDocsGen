import { Router } from "express";
import crypto from "crypto";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { pool } from "../db";
import { requireAdmin } from "../auth";
import { asyncHandler, conflict, conflictOnUnique, notFound, parseBody, unprocessable } from "../http";
import { auditReq } from "../services/audit";
import { passwordSchema } from "./auth";

// 사용자 관리는 관리자 전용이다(app.ts에서 requireAuth가 먼저 적용됨).
export const usersRouter = Router();
usersRouter.use(requireAdmin);

const USER_ROLES = ["AUTHOR", "REVIEWER", "APPROVER", "COMMITTEE_MEMBER", "REQUESTER", "ADMIN"] as const;
const USER_COLUMNS = `id, org_id AS "orgId", name, email, role, affiliation, department, job_title AS "jobTitle", active, must_change_password AS "mustChangePassword", locked_until AS "lockedUntil", created_at AS "createdAt"`;
// 로그인 잠금 중인지(locked)는 잠금 시각이 아직 지나지 않았을 때만 true
const toUser = (row: Record<string, unknown>) => ({
  ...row,
  active: Boolean(row.active),
  mustChangePassword: Boolean(row.mustChangePassword),
  locked: Boolean(row.lockedUntil) && new Date(row.lockedUntil as string).getTime() > Date.now(),
});

usersRouter.get("/", asyncHandler(async (_req, res) => {
  const { rows } = await pool.query(`SELECT ${USER_COLUMNS} FROM users ORDER BY active DESC, name`);
  res.json(rows.map(toUser));
}));

// 서명란에 쓰는 프로필(소속·부서·직책/직급). 빈 문자열은 "없음"으로 저장한다.
const profileText = z.string().trim().max(100).optional();
export const ProfileFields = { affiliation: profileText, department: profileText, jobTitle: profileText };
const orNull = (v: string | undefined) => (v === undefined ? undefined : v.trim() || null);

const UserCreate = z.object({
  ...ProfileFields,
  name: z.string().trim().min(1),
  email: z.string().trim().email(),
  role: z.enum(USER_ROLES),
  password: passwordSchema,
  orgId: z.string().uuid().optional(),
});

usersRouter.post("/", asyncHandler(async (req, res) => {
  const d = parseBody(UserCreate, req.body);
  let orgId = d.orgId;
  if (!orgId) {
    const org = await pool.query(`SELECT id FROM organizations ORDER BY created_at LIMIT 1`);
    if (!org.rows[0]) {
      throw unprocessable("조직이 없어 사용자를 만들 수 없습니다. orgId를 지정하세요.");
    }
    orgId = org.rows[0].id;
  }
  const passwordHash = await bcrypt.hash(d.password, 10);
  // 관리자가 정해 준 비밀번호는 본인이 처음 로그인한 뒤 바꾸도록 안내한다.
  const { rows } = await pool.query(
    `INSERT INTO users (org_id, name, email, password_hash, role, must_change_password, affiliation, department, job_title) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     RETURNING ${USER_COLUMNS}`,
    [orgId, d.name, d.email, passwordHash, d.role, true, orNull(d.affiliation) ?? null, orNull(d.department) ?? null, orNull(d.jobTitle) ?? null]
  ).catch(conflictOnUnique("이미 등록된 이메일입니다."));
  await auditReq(req, "USER_CREATED", { targetType: "user", targetId: rows[0].id, detail: { name: d.name, email: d.email, role: d.role } });
  res.status(201).json(toUser(rows[0]));
}));

const UserUpdate = z.object({
  ...ProfileFields,
  name: z.string().trim().min(1).optional(),
  email: z.string().trim().email().optional(),
  role: z.enum(USER_ROLES).optional(),
  active: z.boolean().optional(),
  /** true면 로그인 잠금을 풀고 실패 횟수를 지운다 */
  unlock: z.boolean().optional(),
});

/** 활성 관리자가 이 사용자 한 명뿐이면 관리자 권한 상실(강등·비활성화)을 막는다. */
async function assertNotLastAdmin(userId: string): Promise<void> {
  const others = Number((await pool.query(`SELECT COUNT(*) AS n FROM users WHERE role = 'ADMIN' AND active = $1 AND id <> $2`, [true, userId])).rows[0].n);
  if (others === 0) throw conflict("마지막 활성 관리자는 강등하거나 비활성화할 수 없습니다. 다른 관리자를 먼저 지정하세요.");
}

usersRouter.patch("/:userId", asyncHandler(async (req, res) => {
  const d = parseBody(UserUpdate, req.body);
  if (Object.values(d).every((v) => v === undefined)) throw unprocessable("수정할 필드가 없습니다.");
  const current = (await pool.query(`SELECT id, name, email, role, active, affiliation, department, job_title AS "jobTitle" FROM users WHERE id = $1`, [req.params.userId])).rows[0];
  if (!current) throw notFound();
  const losesAdmin = current.role === "ADMIN" && Boolean(current.active) && ((d.role !== undefined && d.role !== "ADMIN") || d.active === false);
  if (losesAdmin) await assertNotLastAdmin(current.id);

  const sets: string[] = [];
  const values: unknown[] = [];
  const set = (column: string, value: unknown) => {
    values.push(value);
    sets.push(`${column} = $${values.length}`);
  };
  if (d.name !== undefined) set("name", d.name);
  if (d.email !== undefined) set("email", d.email);
  if (d.role !== undefined) set("role", d.role);
  if (d.active !== undefined) set("active", d.active);
  if (d.affiliation !== undefined) set("affiliation", orNull(d.affiliation));
  if (d.department !== undefined) set("department", orNull(d.department));
  if (d.jobTitle !== undefined) set("job_title", orNull(d.jobTitle));
  if (d.unlock) {
    set("failed_login_count", 0);
    set("locked_until", null);
  }
  values.push(req.params.userId);
  const { rows } = await pool
    .query(`UPDATE users SET ${sets.join(", ")} WHERE id = $${values.length} RETURNING ${USER_COLUMNS}`, values)
    .catch(conflictOnUnique("이미 등록된 이메일입니다."));
  // 무엇이 어떻게 바뀌었는지(이전 → 이후)를 남긴다.
  const changes: Record<string, unknown> = {};
  if (d.name !== undefined && d.name !== current.name) changes.name = [current.name, d.name];
  if (d.email !== undefined && d.email !== current.email) changes.email = [current.email, d.email];
  if (d.role !== undefined && d.role !== current.role) changes.role = [current.role, d.role];
  if (d.active !== undefined && d.active !== Boolean(current.active)) changes.active = [Boolean(current.active), d.active];
  for (const key of ["affiliation", "department", "jobTitle"] as const) {
    const next = orNull(d[key]);
    if (next !== undefined && next !== (current[key] ?? null)) changes[key] = [current[key] ?? null, next];
  }
  if (Object.keys(changes).length) await auditReq(req, d.active === false ? "USER_DEACTIVATED" : d.active === true && changes.active ? "USER_ACTIVATED" : "USER_UPDATED", { targetType: "user", targetId: current.id, detail: { user: current.email, changes } });
  if (d.unlock) await auditReq(req, "USER_UNLOCKED", { targetType: "user", targetId: current.id, detail: { user: current.email } });
  res.json(toUser(rows[0]));
}));

const ResetPassword = z.object({ password: passwordSchema.optional() });

// 비밀번호 초기화: 지정하지 않으면 임시 비밀번호를 만들어 한 번만 돌려준다. 사용자는 다음 로그인에서 변경하도록 안내된다.
usersRouter.post("/:userId/reset-password", asyncHandler(async (req, res) => {
  const { password } = parseBody(ResetPassword, req.body ?? {});
  const temporaryPassword = password ?? crypto.randomBytes(9).toString("base64url");
  // 토큰 버전을 올려 이전 로그인을 모두 끊고, 로그인 잠금도 푼다.
  const { rowCount } = await pool.query(
    `UPDATE users SET password_hash = $1, must_change_password = $2, token_version = token_version + 1, failed_login_count = 0, locked_until = NULL WHERE id = $3`,
    [await bcrypt.hash(temporaryPassword, 10), true, req.params.userId]
  );
  if (!rowCount) throw notFound();
  await auditReq(req, "PASSWORD_RESET", { targetType: "user", targetId: req.params.userId });
  res.json({ temporaryPassword });
}));
