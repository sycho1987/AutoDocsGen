import crypto from "crypto";
import { Request, Response, Router } from "express";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { pool } from "../db";
import { signToken, requireAuth } from "../auth";
import { asyncHandler, notFound, parseBody, unprocessable, updateSet } from "../http";
import { orNull, passwordSchema, profileFields } from "../schemas";
import { createRateLimiter, loginLimiter } from "../loginRateLimit";
import { audit, auditReq } from "../services/audit";
import { createSerial } from "../services/concurrency";

export const authRouter = Router({ caseSensitive: true });

// 시드가 만드는 개발용 계정의 비밀번호. 이 값을 그대로 쓰고 있으면 변경을 안내한다.
const DEFAULT_DEV_PASSWORD = "dev1234";

// 로그인 잠금: 같은 계정에서 연속 실패가 이 횟수에 이르면 이 시간 동안 로그인할 수 없다(올바른 비밀번호도 거절).
export const MAX_FAILED_LOGINS = 5;
export const LOCK_MINUTES = 15;

const lockedResponse = (res: Response, until: number) => {
  const minutes = Math.max(1, Math.ceil((until - Date.now()) / 60000));
  return res.status(429).json({ title: "Too Many Requests", status: 429, detail: `로그인 실패가 반복되어 계정이 잠겼습니다. ${minutes}분 뒤에 다시 시도하거나 관리자에게 문의하세요.` });
};

// 없는 이메일도 있는 계정과 똑같이 "5회 실패 → 15분 잠금"으로 응답한다. 잠금 응답(429)이 있는 계정에서만 나오면
// 잠금 여부로 계정이 있는지 알아낼 수 있기 때문이다. 실제 계정과 같은 순서로 처리한다: 잠겨 있으면 해시 비교 없이 바로 429,
// 아니면 해시 비교 뒤 실패를 센다(횟수는 실제 계정처럼 시간이 지나도 남는다).
// 메모리에만 두며(재시작하면 초기화) 이메일은 해시로 줄여 저장하고 개수를 제한한다.
const unknownEmails = new Map<string, { count: number; lockedUntil: number }>();
const UNKNOWN_MAX_ENTRIES = 10000;
const unknownKey = (email: string) => crypto.createHash("sha256").update(email.toLowerCase()).digest("base64");
/** 없는 이메일이 잠겨 있으면 풀리는 시각, 아니면 null. */
function unknownEmailLockedUntil(email: string): number | null {
  const e = unknownEmails.get(unknownKey(email));
  return e && e.lockedUntil > Date.now() ? e.lockedUntil : null;
}
/** 없는 이메일의 실패를 센다(5회째에 잠근다). */
function recordUnknownEmailFailure(email: string): void {
  const key = unknownKey(email);
  const e = unknownEmails.get(key) ?? { count: 0, lockedUntil: 0 };
  e.count += 1;
  if (e.count >= MAX_FAILED_LOGINS) {
    e.count = 0;
    e.lockedUntil = Date.now() + LOCK_MINUTES * 60000;
  }
  unknownEmails.delete(key);
  unknownEmails.set(key, e);
  if (unknownEmails.size > UNKNOWN_MAX_ENTRIES) unknownEmails.delete(unknownEmails.keys().next().value as string); // 가장 오래된 것부터 버린다
}

// 비밀번호 변경은 현재 비밀번호를 확인하므로, 탈취한 토큰으로 현재 비밀번호를 대입해 보는 것을 늦춘다(사용자별 5분 10회, PASSWORD_CHANGE_RATE_MAX).
const passwordChangeLimiter = createRateLimiter({
  max: () => Number(process.env.PASSWORD_CHANGE_RATE_MAX ?? 10),
  windowMs: 5 * 60_000,
  key: (req) => req.user?.id ?? req.ip ?? "unknown",
  message: (min) => `비밀번호 변경 시도가 너무 많습니다. ${min}분 뒤에 다시 시도해 주세요.`,
});

const LoginRequest = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(1024),
});

/** 변경이 필요한 비밀번호인지: 관리자가 정해 준 비밀번호이거나 개발용 기본값 그대로일 때 */
async function mustChangePassword(user: { mustChangePassword: unknown; passwordHash: string }): Promise<boolean> {
  return Boolean(user.mustChangePassword) || (await bcrypt.compare(DEFAULT_DEV_PASSWORD, user.passwordHash));
}

// 존재하지 않는 이메일에도 같은 시간만큼 해시 비교를 해서, 응답 시간으로 계정 존재 여부를 알아내지 못하게 한다.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);

// 같은 계정의 로그인은 차례로 처리한다. 동시에 보내면 모두 잠기기 전의 상태를 읽어 잠금 횟수보다 많이 대입해 볼 수 있다.
const loginTurn = createSerial();

authRouter.post("/login", loginLimiter, asyncHandler(async (req, res) => {
  const { email, password } = parseBody(LoginRequest, req.body);
  await loginTurn(unknownKey(email), () => login(req, res, email, password));
}));

async function login(req: Request, res: Response, email: string, password: string) {
  const { rows } = await pool.query(
    `SELECT id, name, email, password_hash AS "passwordHash", role, active, must_change_password AS "mustChangePassword",
            failed_login_count AS "failedCount", locked_until AS "lockedUntil", token_version AS tv FROM users WHERE email = $1`,
    [email]
  );
  const user = rows[0];
  const unauthorized = () => res.status(401).json({ title: "Unauthorized", status: 401, detail: "Invalid email or password" });
  if (!user) {
    const unknownLock = unknownEmailLockedUntil(email);
    if (unknownLock) return lockedResponse(res, unknownLock);
    await bcrypt.compare(password, DUMMY_HASH);
    recordUnknownEmailFailure(email);
    // 이메일 칸에 비밀번호를 잘못 붙여 넣는 경우가 있어 길이를 제한해 기록한다.
    await audit(undefined, "LOGIN_FAILED", { targetType: "user", detail: { email: email.slice(0, 60), reason: "unknown-email" } }, req.ip);
    return unauthorized();
  }

  const lockedUntil = user.lockedUntil ? new Date(user.lockedUntil) : null;
  if (lockedUntil && lockedUntil.getTime() > Date.now()) {
    await audit({ id: user.id, name: user.name, role: user.role }, "LOGIN_BLOCKED", { targetType: "user", targetId: user.id, detail: { reason: "locked" } }, req.ip);
    return lockedResponse(res, lockedUntil.getTime());
  }

  if (!(await bcrypt.compare(password, user.passwordHash))) {
    const failed = Number(user.failedCount) + 1;
    const lock = failed >= MAX_FAILED_LOGINS;
    await pool.query(`UPDATE users SET failed_login_count = $1, locked_until = $2 WHERE id = $3`, [lock ? 0 : failed, lock ? new Date(Date.now() + LOCK_MINUTES * 60000).toISOString() : null, user.id]);
    await audit({ id: user.id, name: user.name, role: user.role }, lock ? "LOGIN_LOCKED" : "LOGIN_FAILED", { targetType: "user", targetId: user.id, detail: { failedCount: failed } }, req.ip);
    return unauthorized();
  }
  // 비밀번호가 맞은 뒤에만 비활성화 여부를 알려 준다(계정 존재 여부를 추측하지 못하게).
  if (!user.active) {
    return res.status(403).json({ title: "Forbidden", status: 403, detail: "비활성화된 계정입니다. 관리자에게 문의하세요." });
  }
  await pool.query(`UPDATE users SET failed_login_count = 0, locked_until = NULL WHERE id = $1`, [user.id]);
  const accessToken = signToken({ id: user.id, role: user.role, tv: Number(user.tv ?? 0) });
  await audit({ id: user.id, name: user.name, role: user.role }, "LOGIN", { targetType: "user", targetId: user.id }, req.ip);
  res.json({
    accessToken,
    user: { id: user.id, name: user.name, email: user.email, role: user.role, mustChangePassword: await mustChangePassword(user) },
  });
}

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
const ProfileUpdate = z.object({ name: z.string().trim().min(1).max(100).optional(), ...profileFields });

authRouter.patch("/me", requireAuth, asyncHandler(async (req, res) => {
  const d = parseBody(ProfileUpdate, req.body);
  const u = updateSet({ name: d.name, affiliation: orNull(d.affiliation), department: orNull(d.department), job_title: orNull(d.jobTitle) });
  if (u.empty) throw unprocessable("수정할 필드가 없습니다.");
  const { rows } = await pool.query(
    `UPDATE users SET ${u.sql} WHERE id = ${u.next()} RETURNING id, name, email, role, affiliation, department, job_title AS "jobTitle"`,
    [...u.values, req.user!.id]
  );
  await auditReq(req, "PROFILE_UPDATED", { targetType: "user", targetId: req.user!.id, detail: { fields: Object.keys(d) } });
  res.json(rows[0]);
}));

// 로그아웃: 토큰 버전을 올려 이 사용자에게 발급된 토큰을 모두 무효로 한다(브라우저에서 지우기만 하면 탈취된 토큰이 최대 8시간 유효하다).
// 토큰마다 폐기 목록을 두지 않으므로 같은 계정으로 로그인한 다른 기기·창도 함께 로그아웃된다.
authRouter.post("/logout", requireAuth, asyncHandler(async (req, res) => {
  await pool.query(`UPDATE users SET token_version = token_version + 1 WHERE id = $1`, [req.user!.id]);
  await auditReq(req, "LOGOUT", { targetType: "user", targetId: req.user!.id });
  res.status(204).end();
}));

const ChangePassword = z.object({ currentPassword: z.string().min(1), newPassword: passwordSchema });

// 본인 비밀번호 변경. 현재 비밀번호를 다시 확인한다.
authRouter.post("/change-password", requireAuth, passwordChangeLimiter, asyncHandler(async (req, res) => {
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
