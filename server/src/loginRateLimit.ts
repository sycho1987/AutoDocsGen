import { NextFunction, Request, Response } from "express";

// 요청 횟수 제한(메모리 기반, 서버 한 대 전제, 재시작하면 초기화).
//  - 로그인: IP별(계정 잠금과는 별개). 여러 계정을 돌아가며 비밀번호를 대입하는 공격을 늦춘다.
//  - 비용이 큰 작업(내보내기, AI 도식 초안): 사용자별. 한 사용자가 서버 자원을 독점하는 것(OWASP API4)을 막는다.
// 프록시 뒤에서 쓸 때는 TRUST_PROXY 환경 변수로 app.set("trust proxy", …)를 설정해야 req.ip가 실제 접속자 주소가 된다.
export function createRateLimiter(options: {
  max: () => number;
  windowMs: number;
  key: (req: Request) => string;
  message: (retryMinutes: number) => string;
}) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  const middleware = (req: Request, res: Response, next: NextFunction) => {
    const max = options.max();
    const now = Date.now();
    const key = options.key(req);
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + options.windowMs };
      hits.set(key, entry);
      // 오래된 항목 정리(메모리가 계속 늘지 않게)
      if (hits.size > 5000) for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
    }
    entry.count += 1;
    if (entry.count > max) {
      const retry = Math.ceil((entry.resetAt - now) / 1000);
      res.setHeader("Retry-After", String(retry));
      return res.status(429).json({ title: "Too Many Requests", status: 429, detail: options.message(Math.max(Math.ceil(retry / 60), 1)) });
    }
    next();
  };
  return Object.assign(middleware, { reset: () => hits.clear() });
}

export function createLoginLimiter(options: { max?: number; windowMs?: number } = {}) {
  return createRateLimiter({
    max: () => options.max ?? Number(process.env.LOGIN_RATE_MAX ?? 30),
    windowMs: options.windowMs ?? 5 * 60_000,
    key: (req) => req.ip ?? "unknown",
    message: (min) => `로그인 시도가 너무 많습니다. ${min}분 뒤에 다시 시도해 주세요.`,
  });
}

export const loginLimiter = createLoginLimiter();

/** 내보내기·AI 도식 초안처럼 비용이 큰 요청의 사용자별 제한(기본 5분에 30회, HEAVY_RATE_MAX로 조정). */
export function createHeavyLimiter(options: { max?: number; windowMs?: number } = {}) {
  return createRateLimiter({
    max: () => options.max ?? Number(process.env.HEAVY_RATE_MAX ?? 30),
    windowMs: options.windowMs ?? 5 * 60_000,
    key: (req) => req.user?.id ?? req.ip ?? "unknown",
    message: (min) => `요청이 너무 많습니다. ${min}분 뒤에 다시 시도해 주세요.`,
  });
}

export const heavyLimiter = createHeavyLimiter();
