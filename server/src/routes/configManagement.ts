import { Request, Router } from "express";
import { z } from "zod";
import { pool } from "../db";
import { BASELINE_TYPES, createBaseline, getBaseline, listBaselines } from "../services/configBaselines";
import { assertEditable, crStatus, nextCrNo, recordEvent, transition } from "../services/changeRequests";
import { documentInProject } from "../services/ownership";
import { asyncHandler, conflict, HttpError, notFound, parseBody, unprocessable, withTransaction } from "../http";

// 형상관리: 형상 기준선(services/configBaselines.ts)과 변경요청(services/changeRequests.ts). 화면은 프로젝트 홈 "형상" 탭.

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

// ---------------- 형상 기준선(기록: 고치거나 지우지 않는다) ----------------

configManagementRouter.get("/projects/:projectId/baselines", asyncHandler(async (req, res) => {
  res.json(await listBaselines(req.params.projectId));
}));

const BaselineCreate = z.object({
  baselineType: z.enum(BASELINE_TYPES),
  note: z.string().max(2000).optional(),
});

// 종류만 고르면 매뉴얼이 정한 문서의 최신 승인 버전을 묶는다. 같은 종류를 다시 설정하면 다음 차수.
configManagementRouter.post("/projects/:projectId/baselines", asyncHandler(async (req, res) => {
  const body = parseBody(BaselineCreate, req.body);
  res.status(201).json(await createBaseline(req.params.projectId, { ...body, userId: req.user?.id ?? null }));
}));

configManagementRouter.get("/baselines/:baselineId", asyncHandler(async (req, res) => {
  const baseline = await getBaseline(req.params.baselineId);
  if (!baseline) throw notFound();
  res.json(baseline);
}));

// ---------------- 변경요청 ----------------

const CR_COLUMNS = `cr.cr_no AS "crNo", cr.project_id AS "projectId", cr.category, cr.request_date AS "requestDate",
  cr.requesting_org_id AS "requestingOrgId", cr.requester_id AS "requesterId", u.name AS "requesterName", cr.control_class AS "controlClass",
  cr.priority, cr.title, cr.purpose, cr.reason, cr.status, cr.created_at AS "createdAt", cr.updated_at AS "updatedAt"`;
const CR_FROM = `configuration_change_requests cr LEFT JOIN users u ON u.id = cr.requester_id`;

configManagementRouter.get("/projects/:projectId/change-requests", asyncHandler(async (req, res) => {
  const status = req.query.status as string | undefined;
  const params: unknown[] = [req.params.projectId];
  let sql = `SELECT ${CR_COLUMNS} FROM ${CR_FROM} WHERE cr.project_id = $1`;
  if (status) {
    params.push(status);
    sql += ` AND cr.status = $${params.length}`;
  }
  sql += ` ORDER BY cr.created_at DESC`;
  const { rows } = await pool.query(sql, params);
  res.json(rows);
}));

const CrCreate = z.object({
  category: z.string().max(200).optional(),
  requestingOrgId: z.string().uuid().optional(),
  requesterId: z.string().uuid().optional(),
  controlClass: z.enum(CONTROL_CLASSES),
  priority: z.enum(PRIORITIES),
  title: z.string().min(1).max(500),
  purpose: z.string().max(20000).optional(),
  reason: z.string().max(20000).optional(),
});

configManagementRouter.post("/projects/:projectId/change-requests", asyncHandler(async (req, res) => {
  const d = parseBody(CrCreate, req.body);
  const requester = await actingUser(req, d.requesterId);
  const crNo = await withTransaction(async (client) => {
    const no = await nextCrNo(client);
    await client.query(
      `INSERT INTO configuration_change_requests
         (cr_no, project_id, category, requesting_org_id, requester_id, control_class, priority, title, purpose, reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [no, req.params.projectId, d.category ?? null, d.requestingOrgId ?? null, requester, d.controlClass, d.priority, d.title, d.purpose ?? null, d.reason ?? null]
    );
    await recordEvent(client, no, null, "REQUESTED", null, req.user?.id ?? null);
    return no;
  });
  res.status(201).json((await pool.query(`SELECT ${CR_COLUMNS} FROM ${CR_FROM} WHERE cr.cr_no = $1`, [crNo])).rows[0]);
}));

const DETAIL_COLUMNS = `ci.id, ci.cr_no AS "crNo", ci.target_document_id AS "targetDocumentId", pd.document_type_code AS "documentTypeCode", d.name AS "deviceName",
  ci.section_ref AS "sectionRef", ci.before_content AS "beforeContent", ci.after_content AS "afterContent"`;
const DETAIL_FROM = `change_detail_items ci JOIN project_documents pd ON pd.id = ci.target_document_id LEFT JOIN devices d ON d.id = pd.device_id`;

// 상세: 요청서 내용, 상태 이력, 변경사항 세부내역, 영향 분석, 심의 결정, 근거로 든 문서 버전.
configManagementRouter.get("/change-requests/:crNo", asyncHandler(async (req, res) => {
  const { crNo } = req.params;
  const cr = (await pool.query(`SELECT ${CR_COLUMNS} FROM ${CR_FROM} WHERE cr.cr_no = $1`, [crNo])).rows[0];
  if (!cr) throw notFound();
  const [events, details, impact, decisions, versions] = await Promise.all([
    pool.query(
      `SELECT e.from_status AS "fromStatus", e.to_status AS "toStatus", e.comment, e.created_at AS "createdAt", u.name AS "actorName"
         FROM change_request_events e LEFT JOIN users u ON u.id = e.actor_id WHERE e.cr_no = $1 ORDER BY e.created_at, e.id`,
      [crNo]
    ),
    pool.query(`SELECT ${DETAIL_COLUMNS} FROM ${DETAIL_FROM} WHERE ci.cr_no = $1 ORDER BY pd.document_type_code, ci.section_ref`, [crNo]),
    pool.query(
      `SELECT analyst_id AS "analystId", performance_impact AS "performanceImpact", cost_impact AS "costImpact", schedule_impact AS "scheduleImpact",
              logistics_impact AS "logisticsImpact", other_impact AS "otherImpact", overall_opinion AS "overallOpinion", conclusion
         FROM change_impact_analyses WHERE cr_no = $1`,
      [crNo]
    ),
    pool.query(`SELECT id, meeting_date AS "meetingDate", decision, decision_note AS "decisionNote", created_at AS "createdAt" FROM control_board_decisions WHERE cr_no = $1 ORDER BY created_at`, [crNo]),
    pool.query(
      `SELECT dv.id AS "versionId", dv.version_no AS "versionNo", pd.id AS "documentId", pd.document_type_code AS "documentTypeCode", d.name AS "deviceName"
         FROM document_version_change_requests l JOIN document_versions dv ON dv.id = l.document_version_id
         JOIN project_documents pd ON pd.id = dv.project_document_id LEFT JOIN devices d ON d.id = pd.device_id
        WHERE l.cr_no = $1 ORDER BY dv.created_at`,
      [crNo]
    ),
  ]);
  res.json({ ...cr, events: events.rows, detailItems: details.rows, impactAnalysis: impact.rows[0] ?? null, decisions: decisions.rows, versions: versions.rows });
}));

// 사전검토 시작(요청 → 사전검토), 보완 요구(사전검토 → 요청, 사유 필수).
const TransitionRequest = z.object({ toStatus: z.enum(["UNDER_REVIEW", "REQUESTED"]), comment: z.string().max(2000).optional() });

configManagementRouter.post("/change-requests/:crNo/transitions", asyncHandler(async (req, res) => {
  const body = parseBody(TransitionRequest, req.body);
  await withTransaction((client) => transition(client, req.params.crNo, body.toStatus, body.comment, req.user?.id ?? null));
  res.status(201).json({ crNo: req.params.crNo, status: body.toStatus });
}));

// ---------------- 변경사항 세부내역(부록 9 별지2) ----------------

const DetailItemCreate = z.object({
  targetDocumentId: z.string().uuid(),
  sectionRef: z.string().max(200).optional(),
  beforeContent: z.string().max(20000).optional(),
  afterContent: z.string().max(20000).optional(),
});

configManagementRouter.get("/change-requests/:crNo/detail-items", asyncHandler(async (req, res) => {
  res.json((await pool.query(`SELECT ${DETAIL_COLUMNS} FROM ${DETAIL_FROM} WHERE ci.cr_no = $1 ORDER BY pd.document_type_code, ci.section_ref`, [req.params.crNo])).rows);
}));

configManagementRouter.post("/change-requests/:crNo/detail-items", asyncHandler(async (req, res) => {
  const d = parseBody(DetailItemCreate, req.body);
  await assertEditable(pool, req.params.crNo);
  // 대상 문서는 이 변경요청과 같은 프로젝트의 문서여야 한다.
  if (!(await documentInProject(d.targetDocumentId, req.access?.projectId))) throw unprocessable("대상 문서가 이 프로젝트의 것이 아닙니다.");
  const id = (
    await pool.query(
      `INSERT INTO change_detail_items (cr_no, target_document_id, section_ref, before_content, after_content) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [req.params.crNo, d.targetDocumentId, d.sectionRef ?? null, d.beforeContent ?? null, d.afterContent ?? null]
    )
  ).rows[0].id;
  res.status(201).json((await pool.query(`SELECT ${DETAIL_COLUMNS} FROM ${DETAIL_FROM} WHERE ci.id = $1`, [id])).rows[0]);
}));

configManagementRouter.delete("/change-requests/:crNo/detail-items/:itemId", asyncHandler(async (req, res) => {
  await assertEditable(pool, req.params.crNo);
  const { rowCount } = await pool.query(`DELETE FROM change_detail_items WHERE id = $1 AND cr_no = $2`, [req.params.itemId, req.params.crNo]);
  if (!rowCount) throw notFound();
  res.status(204).end();
}));

// ---------------- 영향성 분석(부록 9 별지1 하단) ----------------

const ImpactAnalysisUpsert = z.object({
  analystId: z.string().uuid().optional(),
  performanceImpact: z.string().max(20000).optional(),
  costImpact: z.string().max(20000).optional(),
  scheduleImpact: z.string().max(20000).optional(),
  logisticsImpact: z.string().max(20000).optional(),
  otherImpact: z.string().max(20000).optional(),
  overallOpinion: z.string().max(20000).optional(),
  conclusion: z.string().max(20000).optional(),
});

configManagementRouter.put("/change-requests/:crNo/impact-analysis", asyncHandler(async (req, res) => {
  const d = parseBody(ImpactAnalysisUpsert, req.body);
  await assertEditable(pool, req.params.crNo);
  const analystId = await actingUser(req, d.analystId);
  const existing = await pool.query(`SELECT id FROM change_impact_analyses WHERE cr_no = $1`, [req.params.crNo]);
  const columns = `id, cr_no AS "crNo", analyst_id AS "analystId", performance_impact AS "performanceImpact",
    cost_impact AS "costImpact", schedule_impact AS "scheduleImpact", logistics_impact AS "logisticsImpact",
    other_impact AS "otherImpact", overall_opinion AS "overallOpinion", conclusion`;
  const values = [analystId, d.performanceImpact ?? null, d.costImpact ?? null, d.scheduleImpact ?? null, d.logisticsImpact ?? null, d.otherImpact ?? null, d.overallOpinion ?? null, d.conclusion ?? null, req.params.crNo];
  const result = existing.rows[0]
    ? await pool.query(
        `UPDATE change_impact_analyses SET analyst_id=$1, performance_impact=$2, cost_impact=$3,
           schedule_impact=$4, logistics_impact=$5, other_impact=$6, overall_opinion=$7, conclusion=$8
         WHERE cr_no = $9 RETURNING ${columns}`,
        values
      )
    : await pool.query(
        `INSERT INTO change_impact_analyses
           (analyst_id, performance_impact, cost_impact, schedule_impact, logistics_impact, other_impact, overall_opinion, conclusion, cr_no)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING ${columns}`,
        values
      );
  res.json(result.rows[0]);
}));

// ---------------- 심의 결정(부록 9 별지4·5) ----------------

const DecisionCreate = z.object({
  meetingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  decision: z.enum(BOARD_DECISIONS),
  decisionNote: z.string().max(20000).optional(),
});

configManagementRouter.get("/change-requests/:crNo/decisions", asyncHandler(async (req, res) => {
  const decisions = await pool.query(
    `SELECT id, cr_no AS "crNo", meeting_date AS "meetingDate", decision, decision_note AS "decisionNote"
     FROM control_board_decisions WHERE cr_no = $1 ORDER BY created_at`,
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

// 결정은 사전검토 중인 변경요청에만 한 번 내린다(승인·조건부 승인·기각).
configManagementRouter.post("/change-requests/:crNo/decisions", asyncHandler(async (req, res) => {
  const d = parseBody(DecisionCreate, req.body);
  const { crNo } = req.params;
  const result = await withTransaction(async (client) => {
    const from = await crStatus(client, crNo);
    if (from !== "UNDER_REVIEW") throw conflict("결정은 사전검토 중인 변경요청에만 내릴 수 있습니다.");
    const decision = await client.query(
      `INSERT INTO control_board_decisions (cr_no, meeting_date, decision, decision_note)
       VALUES ($1,$2,$3,$4)
       RETURNING id, cr_no AS "crNo", meeting_date AS "meetingDate", decision, decision_note AS "decisionNote"`,
      [crNo, d.meetingDate ?? null, d.decision, d.decisionNote ?? null]
    );
    await client.query(`UPDATE configuration_change_requests SET status = $1, updated_at = now() WHERE cr_no = $2`, [d.decision, crNo]);
    await recordEvent(client, crNo, from, d.decision, d.decisionNote?.trim() || null, req.user?.id ?? null);
    return { ...decision.rows[0], opinions: [] };
  });
  res.status(201).json(result);
}));

const OpinionCreate = z.object({
  // 생략하면 로그인한 사용자. 다른 사람의 id는 전체 관리자만 지정할 수 있다.
  memberId: z.string().uuid().optional(),
  opinion: z.string().max(20000).optional(),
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
