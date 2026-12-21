import express, { NextFunction, Request, Response } from "express";
import cors from "cors";
import path from "path";
import { authRouter } from "./routes/auth";
import { API_ROUTERS } from "./routes";
import { requireAuth } from "./auth";
import { securityHeaders } from "./securityHeaders";
import { authorize } from "./access";
import { auditTrail } from "./services/auditTrail";
import { invalidateOnWrite } from "./services/checksCache";
import { pool } from "./db";
import { checkMigrations } from "./migrations";
import { closeDiagramRenderer } from "./services/diagramRender";
import { log, errField, requestId } from "./logger";

const app = express();
// 경로의 대소문자를 구분한다. 접근 통제(access.ts RULES)와 감사 기록(auditTrail)은 경로를 대소문자 그대로 분류하므로,
// 라우터가 /projects/:id/Package 같은 변형을 받아 주면 전용 규칙(소유자 전용 등)을 지나쳐 일반 규칙으로 통과한다.
// 라우터마다 Router({ caseSensitive: true })로 만들고(test/access.test.ts가 검사), 앱 자체의 라우터도 같은 설정을 쓴다.
app.set("case sensitive routing", true);
app.use(requestId);
app.use(
  cors({
    origin: (process.env.CORS_ORIGIN ?? "http://localhost:5173").split(","),
    credentials: true,
  })
);
app.disable("x-powered-by");
// 리버스 프록시(HTTPS 종단) 뒤에서 쓸 때 TRUST_PROXY를 지정한다(예: 1, true, loopback). 지정하면 req.ip·req.secure가 실제 접속 정보를 따른다.
if (process.env.TRUST_PROXY) {
  const v = process.env.TRUST_PROXY;
  app.set("trust proxy", /^\d+$/.test(v) ? Number(v) : v === "true" ? true : v === "false" ? false : v);
}
app.use(securityHeaders);
app.use(express.json());
// 본문이 없는 요청(GET·DELETE 등)도 라우트가 req.body를 빈 객체로 읽게 한다(Express 5는 undefined로 둔다).
app.use((req, _res, next) => {
  req.body ??= {};
  next();
});
// NUL 문자(\u0000)는 PostgreSQL 글자 칸에 저장할 수 없어(오류 → 500) 주소·본문 어디에 있든 요청 오류로 막는다.
// SQLite는 그대로 저장하므로 두 DB의 동작을 같게 하려고 DB에 닿기 전에 거른다.
const hasNul = (v: unknown): boolean =>
  typeof v === "string" ? v.includes("\u0000") : v !== null && typeof v === "object" ? Object.entries(v).some(([k, x]) => k.includes("\u0000") || hasNul(x)) : false;
app.use((req, res, next) => {
  if (/%00/i.test(req.originalUrl) || hasNul(req.body)) {
    res.status(422).json({ title: "Validation failed", status: 422, detail: "주소나 입력값에 쓸 수 없는 문자(NUL)가 있습니다." });
    return;
  }
  next();
});

// 서버가 뜨고 DB에 닿는지. 성공 응답(200, { status: "ok" })은 Windows 런처·설치 확인·e2e가 기다리므로 모양을 바꾸지 않는다.
// 실패하면 503만 알리고 원문 오류는 로그에만 남긴다.
const HEALTH_DB_TIMEOUT_MS = 3000;
app.get("/health", async (_req, res) => {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      pool.query("SELECT 1"),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("DB 응답 시간 초과")), HEALTH_DB_TIMEOUT_MS); }),
    ]);
    res.json({ status: "ok" });
  } catch (err) {
    log.error("[health] DB 확인 실패", errField(err));
    res.status(503).json({ status: "unavailable" });
  } finally {
    clearTimeout(timer);
  }
});

// /auth/login은 공개, /auth/me는 자체적으로 requireAuth를 적용한다.
app.use("/api/v1/auth", authRouter);

// 그 외 모든 /api/v1 경로는 인증 필요.
app.use("/api/v1", requireAuth);
// 프로젝트 접근 통제와 역할별 권한(access.ts). 아래의 모든 라우트가 이 검사를 거친다.
app.use("/api/v1", authorize);
app.use("/api/v1", auditTrail);
app.use("/api/v1", invalidateOnWrite); // 개요 점검 요약 캐시(services/checksCache.ts)

for (const { prefix, router } of API_ROUTERS) app.use(`/api/v1${prefix}`, router);

// 단일 프로세스로 API+프론트를 같은 포트에서 서빙할 때(Windows 설치판, run-dev.sh)만 쓴다 — 평소 개발(Vite dev server 별도 실행)에는
// WEB_DIST_DIR을 설정하지 않으므로 이 블록은 아무 영향이 없다. 웹은 상대 경로로 API를 호출하므로 어떤 호스트명으로 접속해도 된다.
if (process.env.WEB_DIST_DIR) {
  const webDistDir = path.resolve(process.env.WEB_DIST_DIR);
  app.use(express.static(webDistDir));
  app.get(/^(?!\/api\/v1|\/health).*/, (_req, res) => {
    res.sendFile(path.join(webDistDir, "index.html"));
  });
}

app.use((req, res) => {
  res.status(404).json({ title: "Not Found", status: 404, detail: `${req.method} ${req.path}` });
});

const STATUS_TITLES: Record<number, string> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  409: "Conflict",
  413: "Payload Too Large",
  429: "Too Many Requests",
  422: "Validation failed",
};

// 업로드 크기·형식 오류(multer)는 서버 오류가 아니라 요청 오류로 돌려준다.
const UPLOAD_ERRORS: Record<string, [number, string]> = {
  LIMIT_FILE_SIZE: [413, "파일이 너무 큽니다."],
  LIMIT_FILE_COUNT: [422, "파일은 하나만 올릴 수 있습니다."],
  LIMIT_FIELD_COUNT: [422, "입력 항목이 너무 많습니다."],
  LIMIT_PART_COUNT: [422, "입력 항목이 너무 많습니다."],
  LIMIT_FIELD_VALUE: [413, "입력한 글이 너무 깁니다."],
  LIMIT_FIELD_KEY: [422, "올바르지 않은 입력 항목입니다."],
  LIMIT_UNEXPECTED_FILE: [422, "올바르지 않은 파일 항목입니다."],
};

app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
  const upload = typeof err?.code === "string" ? UPLOAD_ERRORS[err.code] : undefined;
  if (upload) {
    err = Object.assign(new Error(upload[1]), { status: upload[0] });
  }
  const status = err.status ?? 500;
  if (status >= 500) log.error("요청 처리 중 오류", { method: req.method, path: req.path, status, ...errField(err) });
  res.status(status).json({
    title: err.title ?? STATUS_TITLES[status] ?? "Internal Server Error",
    status,
    // 서버 내부 오류의 원문(SQL·경로 등)은 사용자에게 보내지 않고 로그에만 남긴다.
    detail: status >= 500 ? "서버에서 오류가 발생했습니다. 잠시 뒤에 다시 시도하거나 관리자에게 문의하세요." : err.message || undefined,
    errors: status >= 500 ? undefined : err.errors,
  });
});

export { app };

// 테스트에서는 app만 import해서 supertest로 호출하므로, 직접 실행할 때(node dist/app.js, tsx watch)만 포트를 연다.
if (require.main === module) {
  // 처리하지 못한 Promise 거부는 기록하고 계속 동작한다(요청 하나의 실수로 서버 전체가 내려가지 않게).
  // 잡히지 않은 예외는 프로세스 상태를 믿을 수 없으므로 기록하고 끝낸다 — 서비스 관리자가 다시 띄운다(docs/manual/operations.md).
  process.on("unhandledRejection", (reason) => log.error("처리되지 않은 Promise 거부", errField(reason)));
  process.on("uncaughtException", (err) => {
    log.error("잡히지 않은 예외로 서버를 끝냅니다", errField(err));
    process.exit(1);
  });

  const port = Number(process.env.PORT) || 3001;
  // HOST를 지정하면 그 주소에서만 받는다(예: 127.0.0.1 — 이 컴퓨터에서만). 지정하지 않으면 모든 네트워크 인터페이스.
  const host = process.env.HOST;
  const onReady = () => log.info(`AutoDocsGen API listening on ${host ?? ""}:${port}`, { host: host ?? null, port });
  // PostgreSQL은 마이그레이션이 모두 적용됐는지 확인하고, 아니면 띄우지 않는다(적용은 npm run migrate, SQLite는 열 때 스스로 맞춘다).
  const ready = process.env.DB_DRIVER === "sqlite" ? Promise.resolve(null) : checkMigrations(pool);
  ready
    .then((problem) => {
      if (problem) {
        log.error(`서버를 시작하지 않습니다: ${problem}`);
        process.exit(1);
      }
      if (host) app.listen(port, host, onReady);
      else app.listen(port, onReady);
    })
    .catch((err) => {
      log.error("마이그레이션 상태를 확인하지 못해 서버를 시작하지 않습니다(DB 연결·schema_migrations 권한·db/migrations 폴더를 확인하세요)", errField(err));
      process.exit(1);
    });
  // 종료 신호(SIGTERM·SIGINT)를 받으면 렌더링용 Chrome을 닫고 끝낸다. puppeteer가 Chrome을 띄울 때 자기 SIGTERM 처리기를 달아
  // Node의 기본 종료가 막히므로 직접 처리한다(Windows 설치판 런처·서비스 중지). 5초 안에 못 닫으면 그냥 끝낸다.
  const shutdown = (signal: string) => {
    log.info(`AutoDocsGen API: ${signal} — 종료합니다.`);
    setTimeout(() => process.exit(0), 5000).unref();
    void closeDiagramRenderer().finally(() => process.exit(0));
  };
  process.once("SIGTERM", () => shutdown("SIGTERM"));
  process.once("SIGINT", () => shutdown("SIGINT"));
}
