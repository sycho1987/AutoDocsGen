import { NextFunction, Request, Response } from "express";

// IP별 로그인 시도 횟수 제한(계정 잠금과는 별개). 한 IP에서 짧은 시간에 너무 많이 시도하면 429로 막아
// 여러 계정을 돌아가며 비밀번호를 대입하는 공격을 늦춘다. 서버 한 대를 전제로 한 메모리 기반이다(재시작하면 초기화).
// 프록시 뒤에서 쓸 때는 app.set("trust proxy", ...)를 설정해야 req.ip가 실제 접속자 주소가 된다.
export function createLoginLimiter(options: { max?: number; windowMs?: number } = {}) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  const middleware = (req: Request, res: Response, next: NextFunction) => {
    const max = options.max ?? Number(process.env.LOGIN_RATE_MAX ?? 30);
    const windowMs = options.windowMs ?? 5 * 60_000;
    const now = Date.now();
    const key = req.ip ?? "unknown";
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
      // 오래된 항목 정리(메모리가 계속 늘지 않게)
      if (hits.size > 5000) for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
    }
    entry.count += 1;
    if (entry.count > max) {
      const retry = Math.ceil((entry.resetAt - now) / 1000);
      res.setHeader("Retry-After", String(retry));
      return res.status(429).json({ title: "Too Many Requests", status: 429, detail: `로그인 시도가 너무 많습니다. ${Math.ceil(retry / 60)}분 뒤에 다시 시도해 주세요.` });
    }
    next();
  };
  return Object.assign(middleware, { reset: () => hits.clear() });
}

export const loginLimiter = createLoginLimiter();
