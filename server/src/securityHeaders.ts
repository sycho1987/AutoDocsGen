import { NextFunction, Request, Response } from "express";

// 모든 응답에 붙이는 보안 헤더.
//  - nosniff: 브라우저가 내용을 보고 형식을 멋대로 바꿔 해석하지 못하게 한다.
//  - 프레임 삽입 금지·Referrer 미전송·불필요한 브라우저 기능(카메라 등) 차단.
//  - 화면(HTML)에는 CSP를 붙여 외부 스크립트·외부 연결을 막는다. 이 시스템은 외부 CDN을 쓰지 않으므로 'self'만 허용한다.
//    스타일은 화면에 넣는 도식 SVG의 <style>과 문서 미리보기(srcdoc, 이 CSP를 물려받는다)의 <style> 때문에 'unsafe-inline'을 허용한다(스크립트는 허용하지 않는다).
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src 'self' about: blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

export function securityHeaders(req: Request, res: Response, next: NextFunction) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  // HTTPS로 들어온 요청에만 HSTS를 붙인다(HTTP 개발 환경에 영향이 없고, 프록시 뒤에서는 TRUST_PROXY가 필요하다).
  if (req.secure) res.setHeader("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
  if (!req.path.startsWith("/api/")) res.setHeader("Content-Security-Policy", CSP);
  // API 응답(문서 내용·참여자 정보 등)은 브라우저·중간 프록시가 저장하지 않게 한다. 이미지처럼 따로 정하는 라우트는 이 값을 덮어쓴다.
  else res.setHeader("Cache-Control", "no-store");
  next();
}
