import express, { NextFunction, Request, Response } from "express";
import cors from "cors";
import path from "path";
import { projectsRouter } from "./routes/projects";
import { documentTypesRouter } from "./routes/documentTypes";
import { documentsRouter } from "./routes/documents";
import { blocksRouter } from "./routes/blocks";
import { authRouter } from "./routes/auth";
import { reviewRouter } from "./routes/review";
import { traceabilityRouter } from "./routes/traceability";
import { configManagementRouter } from "./routes/configManagement";
import { artifactsRouter } from "./routes/artifacts";
import { exportRouter } from "./routes/exportRoutes";
import { usersRouter } from "./routes/users";
import { requireAuth } from "./auth";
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
app.use(express.json());
app.use("/uploads", express.static(path.join(__dirname, "..", "uploads")));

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
app.use("/api/v1", configManagementRouter);
app.use("/api/v1", artifactsRouter);
app.use("/api/v1", exportRouter);
app.use("/api/v1/users", usersRouter);
app.use("/api/v1/audit-logs", auditRouter);

// 단일 프로세스로 API+프론트를 같은 포트에서 서빙할 때(포터블 데모, run-dev.sh)만 쓴다 — 평소 개발(Vite dev server 별도 실행)에는
// WEB_DIST_DIR을 설정하지 않으므로 이 블록은 아무 영향이 없다. 웹은 상대 경로로 API를 호출하므로 어떤 호스트명으로 접속해도 된다.
if (process.env.WEB_DIST_DIR) {
  const webDistDir = path.resolve(process.env.WEB_DIST_DIR);
  app.use(express.static(webDistDir));
  app.get(/^(?!\/api\/v1|\/uploads|\/health).*/, (_req, res) => {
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
  422: "Validation failed",
};

app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  const status = err.status ?? 500;
  if (status >= 500) console.error(err);
  res.status(status).json({
    title: err.title ?? STATUS_TITLES[status] ?? "Internal Server Error",
    status,
    detail: err.message || undefined,
    errors: err.errors,
  });
});

export { app };

// 테스트에서는 app만 import해서 supertest로 호출하므로, 직접 실행할 때(node dist/app.js, ts-node-dev)만 포트를 연다.
if (require.main === module) {
  const port = Number(process.env.PORT) || 3001;
  app.listen(port, () => console.log(`AutoDocsGen API listening on :${port}`));
}
