import { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";

// 운영(NODE_ENV=production)에서는 반드시 JWT_SECRET을 지정해야 한다. 기본값으로 발급한 토큰은 누구나 위조할 수 있기 때문이다.
function resolveJwtSecret(): string {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  if (process.env.NODE_ENV === "production") {
    throw new Error("JWT_SECRET 환경변수가 필요합니다(운영 환경에서는 기본값을 쓸 수 없습니다).");
  }
  console.warn("[auth] JWT_SECRET이 없어 개발용 기본 시크릿을 사용합니다. 운영 환경에서는 반드시 지정하세요.");
  return "dev-only-secret-change-me";
}

const JWT_SECRET = resolveJwtSecret();

export interface AuthUser {
  id: string;
  role: string;
}

export function signToken(user: AuthUser): string {
  return jwt.sign(user, JWT_SECRET, { expiresIn: "8h" });
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    return res.status(401).json({ title: "Unauthorized", status: 401, detail: "Bearer token required" });
  }
  try {
    const payload = jwt.verify(header.slice("Bearer ".length), JWT_SECRET) as AuthUser;
    req.user = payload;
    next();
  } catch {
    return res.status(401).json({ title: "Unauthorized", status: 401, detail: "Invalid or expired token" });
  }
}
