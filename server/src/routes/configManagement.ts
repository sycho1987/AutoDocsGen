import { Request, Router } from "express";
import { z } from "zod";
import { pool } from "../db";
import { BASELINE_TYPES, getBaseline, listBaselines, upsertBaseline } from "../services/baselines";
import { documentInProject } from "../services/ownership";
import { asyncHandler, HttpError, notFound, parseBody, unprocessable, withTransaction } from "../http";

/**
 * 요청자·분석자·위원처럼 "누가 했는가"를 남기는 값은 로그인한 사용자로 기록한다.
 * 본문에 다른 사람의 id를 넣어 남의 이름으로 등록하는 것은 전체 관리자(대리 등록)만 할 수 있다.
 */
async function actingUser(req: Request, given: string | undefined): Promise<string> {
  const me = req.user!.id;
  if (!given || given === me) return me;
  if (req.user!.role !== "ADMIN") throw new HttpError(403, "다른 사람의 이름으로 등록할 수 없습니다(본인 계정으로 등록하세요).");
  const user = (await pool.query(`SELECT 1 AS x FROM users WHERE id = $1`, [given])).rows[0];
  if (!user) throw unprocessable("지정한 사용자를 찾을 수 없습니다.");
  return given;
}
export const configManagementRouter = Router({ caseSensitive: true });

const CONTROL_CLASSES = ["CLASS1_TECHNICAL", "CLASS2_TECHNICAL", "SPEC_RELAXATION", "EXEMPTION"] as const;
const PRIORITIES = ["URGENT", "NORMAL"] as const;
const BOARD_DECISIONS = ["APPROVED", "CONDITIONAL", "REJECTED"] as const;

// ---------------- Baselines ----------------

configManagementRouter.get("/projects/:projectId/baselines", asyncHandler(async (req, res) => {
  res.json(await listBaselines(req.params.projectId));
}));

const BaselineCreate = z.object({
  baselineType: z.enum(BASELINE_TYPES),
  approvingBody: z.string().optional(),
  documentVersionIds: z.array(z.string().uuid()).min(1),
});

configManagementRouter.post("/projects/:projectId/baselines", asyncHandler(async (req, res) => {
  res.status(201).json(await upsertBaseline(req.params.projectId, parseBody(BaselineCreate, req.body)));
}));

configManagementRouter.get("/baselines/:baselineId", asyncHandler(async (req, res) => {
  const baseline = await getBaseline(req.params.baselineId);
  if (!baseline) throw notFound();
  res.json(baseline);
}));

// ---------------- Change Requests ----------------

async function nextCrNo(): Promise<string> {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "").replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2$3");
  const { rows } = await pool.query(`SELECT count(*)::int AS n FROM configuration_change_requests WHERE cr_no LIKE $1`, [
    `CR-${datePart}-%`,
  ]);
  const seq = String(rows[0].n + 1).padStart(3, "0");
  return `CR-${datePart}-${seq}`;
}

const CR_COLUMNS = `cr_no AS "crNo", project_id AS "projectId", category, request_date AS "requestDate",
  requesting_org_id AS "requestingOrgId", requester_id AS "requesterId", control_class AS "controlClass",
  priority, title, purpose, reason, status`;

configManagementRouter.get("/projects/:projectId/change-requests", asyncHandler(async (req, res) => {
  const status = req.query.status as string | undefined;
  const params: any[] = [req.params.projectId];
  let sql = `SELECT ${CR_COLUMNS} FROM configuration_change_requests WHERE project_id = $1`;
  if (status) {
    params.push(status);
    sql += ` AND status = $${params.length}`;
  }
  sql += ` ORDER BY request_date DESC`;
  const { rows } = await pool.query(sql, params);
  res.json(rows);
}));

const CrCreate = z.object({
  category: z.string().optional(),
  requestingOrgId: z.string().uuid().optional(),
  requesterId: z.string().uuid().optional(),
  controlClass: z.enum(CONTROL_CLASSES),
  priority: z.enum(PRIORITIES),
  title: z.string().min(1),
  purpose: z.string().optional(),
  reason: z.string().optional(),
});

configManagementRouter.post("/projects/:projectId/change-requests", asyncHandler(async (req, res) => {
  const d = parseBody(CrCreate, req.body);
  const crNo = await nextCrNo();
  const { rows } = await pool.query(
    `INSERT INTO configuration_change_requests
       (cr_no, project_id, category, requesting_org_id, requester_id, control_class, priority, title, purpose, reason)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     RETURNING ${CR_COLUMNS}`,
    [crNo, req.params.projectId, d.category ?? null, d.requestingOrgId ?? null, await actingUser(req, d.requesterId), d.controlClass, d.priority, d.title, d.purpose ?? null, d.reason ?? null]
  );
  res.status(201).json(rows[0]);
}));

configManagementRouter.get("/change-requests/:crNo", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(`SELECT ${CR_COLUMNS} FROM configuration_change_requests WHERE cr_no = $1`, [
    req.params.crNo,
  ]);
  if (!rows[0]) throw notFound();
  res.json(rows[0]);
}));

// ---------------- Change detail items (별지2) ----------------

const DetailItemCreate = z.object({
  targetDocumentId: z.string().uuid(),
  sectionRef: z.string().optional(),
  beforeContent: z.string().optional(),
  afterContent: z.string().optional(),
});

configManagementRouter.get("/change-requests/:crNo/detail-items", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, cr_no AS "crNo", target_document_id AS "targetDocumentId", section_ref AS "sectionRef",
            before_content AS "beforeContent", after_content AS "afterContent"
     FROM change_detail_items WHERE cr_no = $1`,
    [req.params.crNo]
  );
  res.json(rows);
}));

configManagementRouter.post("/change-requests/:crNo/detail-items", asyncHandler(async (req, res) => {
  const d = parseBody(DetailItemCreate, req.body);
  // 대상 문서는 이 변경요청과 같은 프로젝트의 문서여야 한다.
  if (!(await documentInProject(d.targetDocumentId, req.access?.projectId))) throw unprocessable("대상 문서가 이 프로젝트의 것이 아닙니다.");
  const { rows } = await pool.query(
    `INSERT INTO change_detail_items (cr_no, target_document_id, section_ref, before_content, after_content)
     VALUES ($1,$2,$3,$4,$5)
     RETURNING id, cr_no AS "crNo", target_document_id AS "targetDocumentId", section_ref AS "sectionRef",
               before_content AS "beforeContent", after_content AS "afterContent"`,
    [req.params.crNo, d.targetDocumentId, d.sectionRef ?? null, d.beforeContent ?? null, d.afterContent ?? null]
  );
  res.status(201).json(rows[0]);
}));

// ---------------- Impact analysis (별지1 하단/별지3) ----------------

const ImpactAnalysisUpsert = z.object({
  analystId: z.string().uuid().optional(),
  performanceImpact: z.string().optional(),
  costImpact: z.string().optional(),
  scheduleImpact: z.string().optional(),
  logisticsImpact: z.string().optional(),
  otherImpact: z.string().optional(),
  overallOpinion: z.string().optional(),
  conclusion: z.string().optional(),
});

configManagementRouter.put("/change-requests/:crNo/impact-analysis", asyncHandler(async (req, res) => {
  const d = parseBody(ImpactAnalysisUpsert, req.body);
  const analystId = await actingUser(req, d.analystId);
  const existing = await pool.query(`SELECT id FROM change_impact_analyses WHERE cr_no = $1`, [req.params.crNo]);
  const columns = `id, cr_no AS "crNo", analyst_id AS "analystId", performance_impact AS "performanceImpact",
    cost_impact AS "costImpact", schedule_impact AS "scheduleImpact", logistics_impact AS "logisticsImpact",
    other_impact AS "otherImpact", overall_opinion AS "overallOpinion", conclusion`;
  let result;
  if (existing.rows[0]) {
    result = await pool.query(
      `UPDATE change_impact_analyses SET analyst_id=$1, performance_impact=$2, cost_impact=$3,
         schedule_impact=$4, logistics_impact=$5, other_impact=$6, overall_opinion=$7, conclusion=$8
       WHERE cr_no = $9 RETURNING ${columns}`,
      [analystId, d.performanceImpact ?? null, d.costImpact ?? null, d.scheduleImpact ?? null, d.logisticsImpact ?? null, d.otherImpact ?? null, d.overallOpinion ?? null, d.conclusion ?? null, req.params.crNo]
    );
  } else {
    result = await pool.query(
      `INSERT INTO change_impact_analyses
         (cr_no, analyst_id, performance_impact, cost_impact, schedule_impact, logistics_impact, other_impact, overall_opinion, conclusion)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING ${columns}`,
      [req.params.crNo, analystId, d.performanceImpact ?? null, d.costImpact ?? null, d.scheduleImpact ?? null, d.logisticsImpact ?? null, d.otherImpact ?? null, d.overallOpinion ?? null, d.conclusion ?? null]
    );
  }
  res.json(result.rows[0]);
}));

// ---------------- Control board decisions (별지4·5) ----------------

const DecisionCreate = z.object({
  meetingDate: z.string().optional(),
  decision: z.enum(BOARD_DECISIONS),
  decisionNote: z.string().optional(),
});

configManagementRouter.get("/change-requests/:crNo/decisions", asyncHandler(async (req, res) => {
  const decisions = await pool.query(
    `SELECT id, cr_no AS "crNo", meeting_date AS "meetingDate", decision, decision_note AS "decisionNote"
     FROM control_board_decisions WHERE cr_no = $1 ORDER BY meeting_date DESC`,
    [req.params.crNo]
  );
  const result = [];
  for (const dec of decisions.rows) {
    const opinions = await pool.query(
      `SELECT id, decision_id AS "decisionId", member_id AS "memberId", opinion, signed
       FROM committee_opinions WHERE decision_id = $1`,
      [dec.id]
    );
    result.push({ ...dec, opinions: opinions.rows });
  }
  res.json(result);
}));

configManagementRouter.post("/change-requests/:crNo/decisions", asyncHandler(async (req, res) => {
  const d = parseBody(DecisionCreate, req.body);
  const result = await withTransaction(async (client) => {
    const decision = await client.query(
      `INSERT INTO control_board_decisions (cr_no, meeting_date, decision, decision_note)
       VALUES ($1,$2,$3,$4)
       RETURNING id, cr_no AS "crNo", meeting_date AS "meetingDate", decision, decision_note AS "decisionNote"`,
      [req.params.crNo, d.meetingDate ?? null, d.decision, d.decisionNote ?? null]
    );

    const crStatus = d.decision === "REJECTED" ? "REJECTED" : d.decision === "CONDITIONAL" ? "CONDITIONAL" : "APPROVED";
    await client.query(`UPDATE configuration_change_requests SET status = $1, updated_at = now() WHERE cr_no = $2`, [
      crStatus,
      req.params.crNo,
    ]);

    return { ...decision.rows[0], opinions: [] };
  });
  res.status(201).json(result);
}));

const OpinionCreate = z.object({
  // 생략하면 로그인한 사용자. 다른 사람의 id는 전체 관리자만 지정할 수 있다.
  memberId: z.string().uuid().optional(),
  opinion: z.string().optional(),
  signed: z.boolean().optional(),
});

configManagementRouter.post("/decisions/:decisionId/opinions", asyncHandler(async (req, res) => {
  const d = parseBody(OpinionCreate, req.body);
  const { rows } = await pool.query(
    `INSERT INTO committee_opinions (decision_id, member_id, opinion, signed) VALUES ($1,$2,$3,$4)
     RETURNING id, decision_id AS "decisionId", member_id AS "memberId", opinion, signed`,
    [req.params.decisionId, await actingUser(req, d.memberId), d.opinion ?? null, d.signed ?? false]
  );
  res.status(201).json(rows[0]);
}));
