import { Router } from "express";
import { z } from "zod";
import { pool } from "../db";
import { asyncHandler, isUuid, notFound, parseBody } from "../http";
import { heavyLimiter } from "../loginRateLimit";
import { auditReq } from "../services/audit";
import { MILESTONES } from "../services/milestoneReadiness";
import { diffSnapshots, normalizeSnapshot, takeSnapshot } from "../services/requirementBaselines";

// 요구사항 기준선(문서 버전을 묶는 형상 기준선 /projects/:id/baselines 와는 다르다): 검토회의 시점의 요구사항·시험·연결을 고정하고 지금(또는 다른 기준선)과 비교한다. 규칙은 services/requirementBaselines.ts.
// 고정은 편집 권한(EDIT, 무거운 요청 한도), 목록·비교는 읽기 권한. 기준선은 기록이므로 고치거나 지우는 API가 없다.
export const requirementBaselinesRouter = Router({ caseSensitive: true });

const MILESTONE_CODES = MILESTONES.map((m) => m.code) as [string, ...string[]];
const BaselineCreate = z.object({ milestone: z.enum(MILESTONE_CODES), name: z.string().trim().max(200).optional(), note: z.string().max(4000).optional() });

const LIST_COLUMNS = `b.id, b.milestone, b.name, b.note, b.created_at AS "createdAt", u.name AS "createdByName"`;

async function loadBaseline(projectId: string, id: string) {
  if (!isUuid(id)) throw notFound("기준선을 찾을 수 없습니다.");
  const row = (await pool.query(`SELECT b.*, u.name AS "createdByName" FROM requirement_baselines b LEFT JOIN users u ON u.id = b.created_by WHERE b.id = $1 AND b.project_id = $2`, [id, projectId])).rows[0];
  if (!row) throw notFound("기준선을 찾을 수 없습니다.");
  return row as { id: string; milestone: string; name: string; note: string | null; created_at: string; createdByName: string | null; snapshot: unknown };
}

requirementBaselinesRouter.get("/projects/:projectId/requirement-baselines", asyncHandler(async (req, res) => {
  // 목록은 스냅숏(클 수 있다)을 읽지 않고, 고정할 때 저장한 개수를 쓴다.
  const rows = (await pool.query(`SELECT ${LIST_COLUMNS}, b.requirement_count AS "requirements", b.test_count AS "tests" FROM requirement_baselines b LEFT JOIN users u ON u.id = b.created_by WHERE b.project_id = $1 ORDER BY b.created_at DESC, b.id`, [req.params.projectId])).rows;
  res.json(rows.map((r) => ({ ...r, requirements: Number(r.requirements), tests: Number(r.tests) })));
}));

requirementBaselinesRouter.post("/projects/:projectId/requirement-baselines", heavyLimiter, asyncHandler(async (req, res) => {
  const body = parseBody(BaselineCreate, req.body);
  const projectId = req.params.projectId;
  const snapshot = await takeSnapshot(pool, projectId);
  const name = body.name || `${body.milestone} 기준선`;
  const { rows } = await pool.query(
    `INSERT INTO requirement_baselines (project_id, milestone, name, note, snapshot, requirement_count, test_count, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, milestone, name, note, created_at AS "createdAt"`,
    [projectId, body.milestone, name, body.note?.trim() || null, snapshot, snapshot.requirements.length, snapshot.tests.length, req.user?.id ?? null]
  );
  await auditReq(req, "REQUIREMENT_BASELINE_CREATED", { targetType: "project", targetId: projectId, projectId, detail: { baselineId: rows[0].id, milestone: body.milestone, requirements: snapshot.requirements.length, tests: snapshot.tests.length } });
  res.status(201).json({ ...rows[0], requirements: snapshot.requirements.length, tests: snapshot.tests.length });
}));

// 기준선과 지금 자료(또는 ?to=다른 기준선)의 차이
requirementBaselinesRouter.get("/projects/:projectId/requirement-baselines/:baselineId/diff", asyncHandler(async (req, res) => {
  const base = await loadBaseline(req.params.projectId, req.params.baselineId);
  const to = typeof req.query.to === "string" && req.query.to ? await loadBaseline(req.params.projectId, req.query.to) : null;
  const after = to ? normalizeSnapshot(to.snapshot) : await takeSnapshot(pool, req.params.projectId);
  res.json({
    from: { id: base.id, milestone: base.milestone, name: base.name, createdAt: base.created_at },
    to: to ? { id: to.id, milestone: to.milestone, name: to.name, createdAt: to.created_at } : null,
    ...diffSnapshots(normalizeSnapshot(base.snapshot), after),
  });
}));
