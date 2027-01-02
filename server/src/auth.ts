import { NextFunction, Request, Response } from "express";
import crypto from "crypto";
import jwt from "jsonwebtoken";
import { pool } from "./db";
import { log } from "./logger";

// 운영(NODE_ENV=production)에서는 반드시 JWT_SECRET을 지정해야 한다(없으면 실행할 때마다 바뀐다).
export const MIN_PRODUCTION_SECRET_LENGTH = 32;

/** 비밀키를 정한다. 운영에서는 지정이 필수이고 너무 짧으면(32자 미만) 시작하지 않는다. */
export function resolveJwtSecret(env: { JWT_SECRET?: string; NODE_ENV?: string } = process.env): string {
  const production = env.NODE_ENV === "production";
  if (env.JWT_SECRET) {
    if (production && env.JWT_SECRET.length < MIN_PRODUCTION_SECRET_LENGTH) {
      throw new Error(`JWT_SECRET이 너무 짧습니다(운영 환경에서는 ${MIN_PRODUCTION_SECRET_LENGTH}자 이상).`);
    }
    return env.JWT_SECRET;
  }
  if (production) {
    throw new Error("JWT_SECRET 환경변수가 필요합니다(운영 환경).");
  }
  // 저장소에 적힌 고정값을 쓰면 누구나 토큰을 위조할 수 있다. 실행할 때마다 새로 만든다.
  log.warn("[auth] JWT_SECRET이 없어 이번 실행에만 쓰는 비밀키를 만들었습니다. 다시 시작하면 로그인이 풀리고 저장한 LLM API 키를 읽을 수 없습니다.");
  return crypto.randomBytes(32).toString("hex");
}

const JWT_SECRET = resolveJwtSecret();
// 서명 알고리즘을 HS256 하나로 고정한다(검증 때 다른 알고리즘으로 서명한 토큰을 받지 않는다).
const JWT_ALGORITHM = "HS256" as const;

/** 서버 비밀키에서 용도별 암호화 키(32바이트)를 만든다. JWT_SECRET이 바뀌면 이 키로 암호화한 값은 읽을 수 없다. */
export const deriveKey = (purpose: string): Buffer => Buffer.from(crypto.hkdfSync("sha256", JWT_SECRET, "autodocsgen", purpose, 32));

export interface AuthUser {
  id: string;
  role: string;
  /** 토큰 버전: 비밀번호를 바꾸거나 초기화하면 올라가서 이전에 발급한 토큰이 모두 무효가 된다 */
  tv?: number;
}

export function signToken(user: AuthUser): string {
  return jwt.sign(user, JWT_SECRET, { algorithm: JWT_ALGORITHM, expiresIn: "8h" });
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

// 토큰이 유효해도 계정이 비활성화되었거나 지워졌으면 거절하고, 역할은 토큰이 아니라 DB의 현재 값을 쓴다
// (관리자가 역할을 바꾸거나 계정을 비활성화하면 이미 발급된 토큰에도 바로 적용된다).
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    return res.status(401).json({ title: "Unauthorized", status: 401, detail: "Bearer token required" });
  }
  let payload: AuthUser;
  try {
    payload = jwt.verify(header.slice("Bearer ".length), JWT_SECRET, { algorithms: [JWT_ALGORITHM] }) as AuthUser;
  } catch {
    return res.status(401).json({ title: "Unauthorized", status: 401, detail: "Invalid or expired token" });
  }
  try {
    const row = (await pool.query(`SELECT id, role, active, token_version AS tv FROM users WHERE id = $1`, [payload.id])).rows[0];
    if (!row || !row.active) {
      return res.status(401).json({ title: "Unauthorized", status: 401, detail: "비활성화되었거나 존재하지 않는 계정입니다." });
    }
    if ((payload.tv ?? 0) !== Number(row.tv ?? 0)) {
      return res.status(401).json({ title: "Unauthorized", status: 401, detail: "비밀번호가 바뀌어 다시 로그인해야 합니다." });
    }
    req.user = { id: row.id, role: row.role };
    next();
  } catch (err) {
    next(err);
  }
}

/** 관리자만 통과시킨다(requireAuth 뒤에 쓴다). */
export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (req.user?.role !== "ADMIN") {
    return res.status(403).json({ title: "Forbidden", status: 403, detail: "관리자만 할 수 있습니다." });
  }
  next();
}
