import express, { NextFunction, Request, Response } from "express";
import cors from "cors";
import path from "path";
import { projectsRouter } from "./routes/projects";
import { documentTypesRouter } from "./routes/documentTypes";
import { documentsRouter } from "./routes/documents";
import { blocksRouter } from "./routes/blocks";
import { authRouter } from "./routes/auth";
import { reviewRouter } from "./routes/review";
import { scheduleRouter } from "./routes/schedule";
import { traceabilityRouter } from "./routes/traceability";
import { progressRouter } from "./routes/progress";
import { configManagementRouter } from "./routes/configManagement";
import { artifactsRouter } from "./routes/artifacts";
import { exportRouter } from "./routes/exportRoutes";
import { usersRouter } from "./routes/users";
import { requireAuth } from "./auth";
import { assetsRouter } from "./routes/assets";
import { securityHeaders } from "./securityHeaders";
import { authorize } from "./access";
import { auditTrail } from "./services/auditTrail";
import { auditRouter } from "./routes/audit";
import { membersRouter } from "./routes/members";

const app = express();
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

app.get("/health", (_req, res) => res.json({ status: "ok" }));

// /auth/login은 공개, /auth/me는 자체적으로 requireAuth를 적용한다.
app.use("/api/v1/auth", authRouter);

// 그 외 모든 /api/v1 경로는 인증 필요.
app.use("/api/v1", requireAuth);
// 프로젝트 접근 통제와 역할별 권한(access.ts). 아래의 모든 라우트가 이 검사를 거친다.
app.use("/api/v1", authorize);
app.use("/api/v1", auditTrail);

app.use("/api/v1/document-types", documentTypesRouter);
app.use("/api/v1/projects", projectsRouter);
app.use("/api/v1", membersRouter);
app.use("/api/v1", documentsRouter);
app.use("/api/v1", blocksRouter);
app.use("/api/v1", reviewRouter);
app.use("/api/v1", traceabilityRouter);
app.use("/api/v1", progressRouter);
app.use("/api/v1", scheduleRouter);
app.use("/api/v1", configManagementRouter);
app.use("/api/v1", artifactsRouter);
app.use("/api/v1", exportRouter);
app.use("/api/v1", assetsRouter);
app.use("/api/v1/users", usersRouter);
app.use("/api/v1/audit-logs", auditRouter);

// 단일 프로세스로 API+프론트를 같은 포트에서 서빙할 때(포터블 데모, run-dev.sh)만 쓴다 — 평소 개발(Vite dev server 별도 실행)에는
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
  LIMIT_UNEXPECTED_FILE: [422, "올바르지 않은 파일 항목입니다."],
};

app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  const upload = typeof err?.code === "string" ? UPLOAD_ERRORS[err.code] : undefined;
  if (upload) {
    err = Object.assign(new Error(upload[1]), { status: upload[0] });
  }
  const status = err.status ?? 500;
  if (status >= 500) console.error(err);
  res.status(status).json({
    title: err.title ?? STATUS_TITLES[status] ?? "Internal Server Error",
    status,
    // 서버 내부 오류의 원문(SQL·경로 등)은 사용자에게 보내지 않고 로그에만 남긴다.
    detail: status >= 500 ? "서버에서 오류가 발생했습니다. 잠시 뒤에 다시 시도하거나 관리자에게 문의하세요." : err.message || undefined,
    errors: status >= 500 ? undefined : err.errors,
  });
});

export { app };

// 테스트에서는 app만 import해서 supertest로 호출하므로, 직접 실행할 때(node dist/app.js, ts-node-dev)만 포트를 연다.
if (require.main === module) {
  const port = Number(process.env.PORT) || 3001;
  app.listen(port, () => console.log(`AutoDocsGen API listening on :${port}`));
}
