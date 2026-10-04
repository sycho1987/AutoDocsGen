import { Router } from "express";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { pool } from "../db";
import { signToken, requireAuth } from "../auth";
import { asyncHandler, notFound, parseBody, unprocessable } from "../http";
import { audit, auditReq } from "../services/audit";

export const authRouter = Router();

/** 새로 정하는 비밀번호의 최소 조건(관리자가 만들거나 초기화하는 경우와 본인이 바꾸는 경우 모두). */
export const MIN_PASSWORD_LENGTH = 8;
export const passwordSchema = z.string().min(MIN_PASSWORD_LENGTH, `비밀번호는 ${MIN_PASSWORD_LENGTH}자 이상이어야 합니다.`).max(128);

// 시드가 만드는 개발용 계정의 비밀번호. 이 값을 그대로 쓰고 있으면 변경을 안내한다.
const DEFAULT_DEV_PASSWORD = "dev1234";

// 로그인 잠금: 같은 계정에서 연속 실패가 이 횟수에 이르면 이 시간 동안 로그인할 수 없다(올바른 비밀번호도 거절).
export const MAX_FAILED_LOGINS = 5;
export const LOCK_MINUTES = 15;

const LoginRequest = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

/** 변경이 필요한 비밀번호인지: 관리자가 정해 준 비밀번호이거나 개발용 기본값 그대로일 때 */
async function mustChangePassword(user: { mustChangePassword: unknown; passwordHash: string }): Promise<boolean> {
  return Boolean(user.mustChangePassword) || (await bcrypt.compare(DEFAULT_DEV_PASSWORD, user.passwordHash));
}

authRouter.post("/login", asyncHandler(async (req, res) => {
  const { email, password } = parseBody(LoginRequest, req.body);
  const { rows } = await pool.query(
    `SELECT id, name, email, password_hash AS "passwordHash", role, active, must_change_password AS "mustChangePassword",
            failed_login_count AS "failedCount", locked_until AS "lockedUntil", token_version AS tv FROM users WHERE email = $1`,
    [email]
  );
  const user = rows[0];
  const unauthorized = () => res.status(401).json({ title: "Unauthorized", status: 401, detail: "Invalid email or password" });
  if (!user) {
    await audit(undefined, "LOGIN_FAILED", { targetType: "user", detail: { email, reason: "unknown-email" } }, req.ip);
    return unauthorized();
  }

  const lockedUntil = user.lockedUntil ? new Date(user.lockedUntil) : null;
  if (lockedUntil && lockedUntil.getTime() > Date.now()) {
    const minutes = Math.max(1, Math.ceil((lockedUntil.getTime() - Date.now()) / 60000));
    await audit({ id: user.id, name: user.name, role: user.role }, "LOGIN_BLOCKED", { targetType: "user", targetId: user.id, detail: { reason: "locked" } }, req.ip);
    return res.status(429).json({ title: "Too Many Requests", status: 429, detail: `로그인 실패가 반복되어 계정이 잠겼습니다. ${minutes}분 뒤에 다시 시도하거나 관리자에게 문의하세요.` });
  }

  if (!(await bcrypt.compare(password, user.passwordHash))) {
    const failed = Number(user.failedCount) + 1;
    const lock = failed >= MAX_FAILED_LOGINS;
    await pool.query(`UPDATE users SET failed_login_count = $1, locked_until = $2 WHERE id = $3`, [lock ? 0 : failed, lock ? new Date(Date.now() + LOCK_MINUTES * 60000).toISOString() : null, user.id]);
    await audit({ id: user.id, name: user.name, role: user.role }, lock ? "LOGIN_LOCKED" : "LOGIN_FAILED", { targetType: "user", targetId: user.id, detail: { failedCount: failed } }, req.ip);
    return unauthorized();
  }
  // 비밀번호가 맞은 뒤에만 비활성화 여부를 알려 준다(계정 존재 여부를 추측하지 못하게).
  if (!Boolean(user.active)) {
    return res.status(403).json({ title: "Forbidden", status: 403, detail: "비활성화된 계정입니다. 관리자에게 문의하세요." });
  }
  await pool.query(`UPDATE users SET failed_login_count = 0, locked_until = NULL WHERE id = $1`, [user.id]);
  const accessToken = signToken({ id: user.id, role: user.role, tv: Number(user.tv ?? 0) });
  await audit({ id: user.id, name: user.name, role: user.role }, "LOGIN", { targetType: "user", targetId: user.id }, req.ip);
  res.json({
    accessToken,
    user: { id: user.id, name: user.name, email: user.email, role: user.role, mustChangePassword: await mustChangePassword(user) },
  });
}));

authRouter.get("/me", requireAuth, asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, org_id AS "orgId", name, email, role, affiliation, department, job_title AS "jobTitle", password_hash AS "passwordHash", must_change_password AS "mustChangePassword" FROM users WHERE id = $1`,
    [req.user!.id]
  );
  const user = rows[0];
  if (!user) throw notFound();
  const { passwordHash: _hash, mustChangePassword: _flag, ...safe } = user;
  res.json({ ...safe, mustChangePassword: await mustChangePassword(user) });
}));

// 내 정보(이름·소속·부서·직책/직급) 수정. 이메일·역할은 관리자가 바꾼다.
const profileText = z.string().trim().max(100).optional();
const ProfileUpdate = z.object({ name: z.string().trim().min(1).max(100).optional(), affiliation: profileText, department: profileText, jobTitle: profileText });

authRouter.patch("/me", requireAuth, asyncHandler(async (req, res) => {
  const d = parseBody(ProfileUpdate, req.body);
  const columns: [string, string | undefined, boolean][] = [["name", d.name, false], ["affiliation", d.affiliation, true], ["department", d.department, true], ["job_title", d.jobTitle, true]];
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const [column, value, nullable] of columns) {
    if (value === undefined) continue;
    values.push(nullable ? value.trim() || null : value);
    sets.push(`${column} = $${values.length}`);
  }
  if (!sets.length) throw unprocessable("수정할 필드가 없습니다.");
  values.push(req.user!.id);
  const { rows } = await pool.query(
    `UPDATE users SET ${sets.join(", ")} WHERE id = $${values.length} RETURNING id, name, email, role, affiliation, department, job_title AS "jobTitle"`,
    values
  );
  await auditReq(req, "PROFILE_UPDATED", { targetType: "user", targetId: req.user!.id, detail: { fields: Object.keys(d) } });
  res.json(rows[0]);
}));

const ChangePassword = z.object({ currentPassword: z.string().min(1), newPassword: passwordSchema });

// 본인 비밀번호 변경. 현재 비밀번호를 다시 확인한다.
authRouter.post("/change-password", requireAuth, asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = parseBody(ChangePassword, req.body);
  const user = (await pool.query(`SELECT password_hash AS "passwordHash" FROM users WHERE id = $1`, [req.user!.id])).rows[0];
  if (!user) throw notFound();
  if (!(await bcrypt.compare(currentPassword, user.passwordHash))) throw unprocessable("현재 비밀번호가 맞지 않습니다.");
  if (currentPassword === newPassword) throw unprocessable("새 비밀번호는 현재 비밀번호와 달라야 합니다.");
  // 토큰 버전을 올려 이전에 발급된 토큰(다른 기기·탈취된 토큰 포함)을 모두 무효로 하고, 지금 쓰는 사람에게는 새 토큰을 준다.
  await pool.query(`UPDATE users SET password_hash = $1, must_change_password = $2, token_version = token_version + 1 WHERE id = $3`, [await bcrypt.hash(newPassword, 10), false, req.user!.id]);
  await auditReq(req, "PASSWORD_CHANGED", { targetType: "user", targetId: req.user!.id });
  const row = (await pool.query(`SELECT role, token_version AS tv FROM users WHERE id = $1`, [req.user!.id])).rows[0];
  res.json({ accessToken: signToken({ id: req.user!.id, role: row.role, tv: Number(row.tv) }) });
}));
