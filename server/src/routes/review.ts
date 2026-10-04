import { Router } from "express";
import { z } from "zod";
import { pool } from "../db";
import { asyncHandler, HttpError, notFound, conflict, parseBody, unprocessable } from "../http";
import { runVersionChecks } from "../services/documentChecks";
import { applyTransition, latestState, REVIEW_STATES } from "../services/reviewWorkflow";

export const reviewRouter = Router();

const TransitionRequest = z.object({
  toState: z.enum(REVIEW_STATES),
  comment: z.string().optional(),
  // 점검 오류(ERROR)가 있어도 승인해야 할 때 관리자가 남기는 사유. 워크플로 코멘트에 기록된다.
  overrideReason: z.string().optional(),
});

reviewRouter.get("/document-versions/:versionId/workflow", asyncHandler(async (req, res) => {
  const state = await latestState("DOCUMENT_VERSION", req.params.versionId);
  if (!state) throw notFound();
  res.json(state);
}));

reviewRouter.post("/document-versions/:versionId/workflow", asyncHandler(async (req, res) => {
  const body = parseBody(TransitionRequest, req.body);
  let comment = body.comment;

  // 승인은 엄격한 규칙(점검 ERROR)을 모두 지켰을 때만 가능하다. 예외는 관리자가 사유를 남기는 경우뿐이다.
  if (body.toState === "APPROVED") {
    const checks = await runVersionChecks(req.params.versionId);
    if (checks.summary.errors > 0) {
      const errors = checks.findings.filter((f) => f.severity === "ERROR");
      const reason = body.overrideReason?.trim();
      if (!reason) {
        throw new HttpError(409, `점검 오류 ${errors.length}건이 있어 승인할 수 없습니다. 오류를 해결하거나 관리자가 예외 사유를 남겨야 합니다.`, undefined, errors);
      }
      if (req.user?.role !== "ADMIN") {
        throw new HttpError(403, "점검 오류가 있는 문서의 예외 승인은 관리자만 할 수 있습니다.");
      }
      comment = [comment, `[점검 오류 ${errors.length}건 예외 승인] ${reason}`].filter(Boolean).join("\n");
    }
  }

  const result = await applyTransition("DOCUMENT_VERSION", req.params.versionId, body.toState, comment, req.user?.id);
  res.status(201).json(result);
}));


reviewRouter.get("/change-requests/:crNo/workflow", asyncHandler(async (req, res) => {
  const state = await latestState("CR", req.params.crNo);
  if (!state) throw notFound();
  res.json(state);
}));

reviewRouter.post("/change-requests/:crNo/workflow", asyncHandler(async (req, res) => {
  const body = parseBody(TransitionRequest, req.body);
  const result = await applyTransition("CR", req.params.crNo, body.toState, body.comment, req.user?.id);
  res.status(201).json(result);
}));

const SIGNER_ROLES = ["AUTHOR", "REVIEWER", "APPROVER"] as const;
const SignerCreate = z.object({
  role: z.enum(SIGNER_ROLES),
  org: z.string().optional(),
  dept: z.string().optional(),
  title: z.string().optional(),
  name: z.string().min(1),
});
const SignerUpdate = z.object({
  org: z.string().optional(),
  dept: z.string().optional(),
  title: z.string().optional(),
  name: z.string().min(1).optional(),
  orderIndex: z.number().int().optional(),
});
const SIGNER_COLUMNS = `id, document_version_id AS "documentVersionId", role, order_index AS "orderIndex",
  org, dept, title, name, signed_date AS "signedDate"`;

// 작성자/검토자/승인자 — 표지 서명란과 동일하게 소속·부서·직책·성명을 직접 기입하며, 역할별 인원수는
// 고정하지 않는다. 문서 승인(제개정/검토 워크플로) 팝업과는 별도의 팝업(서명자 관리)에서 관리한다.
reviewRouter.get("/document-versions/:versionId/signers", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${SIGNER_COLUMNS} FROM document_version_signers
     WHERE document_version_id = $1 ORDER BY role, order_index, created_at`,
    [req.params.versionId]
  );
  res.json(rows);
}));

reviewRouter.post("/document-versions/:versionId/signers", asyncHandler(async (req, res) => {
  const { role, org, dept, title, name } = parseBody(SignerCreate, req.body);
  const version = await pool.query(`SELECT id FROM document_versions WHERE id = $1`, [req.params.versionId]);
  if (!version.rows[0]) throw notFound();

  const next = await pool.query(
    `SELECT COALESCE(MAX(order_index) + 1, 0) AS "nextIndex" FROM document_version_signers
     WHERE document_version_id = $1 AND role = $2`,
    [req.params.versionId, role]
  );
  const { rows } = await pool.query(
    `INSERT INTO document_version_signers (document_version_id, role, order_index, org, dept, title, name)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     RETURNING ${SIGNER_COLUMNS}`,
    [req.params.versionId, role, next.rows[0].nextIndex, org ?? null, dept ?? null, title ?? null, name]
  );
  res.status(201).json(rows[0]);
}));

reviewRouter.patch("/signers/:signerId", asyncHandler(async (req, res) => {
  const fields = parseBody(SignerUpdate, req.body);
  const columnMap: Record<string, string> = { org: "org", dept: "dept", title: "title", name: "name", orderIndex: "order_index" };
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const [key, column] of Object.entries(columnMap)) {
    if (key in fields && (fields as any)[key] !== undefined) {
      values.push((fields as any)[key]);
      sets.push(`${column} = $${values.length}`);
    }
  }
  if (sets.length === 0) {
    throw unprocessable("변경할 필드가 없습니다");
  }
  values.push(req.params.signerId);
  const { rows } = await pool.query(
    `UPDATE document_version_signers SET ${sets.join(", ")} WHERE id = $${values.length}
     RETURNING ${SIGNER_COLUMNS}`,
    values
  );
  if (!rows[0]) throw notFound();
  res.json(rows[0]);
}));

reviewRouter.delete("/signers/:signerId", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `DELETE FROM document_version_signers WHERE id = $1 RETURNING id`,
    [req.params.signerId]
  );
  if (!rows[0]) throw notFound();
  res.status(204).end();
}));

reviewRouter.post("/signers/:signerId/sign", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `UPDATE document_version_signers SET signed_date = current_date
     WHERE id = $1 AND signed_date IS NULL
     RETURNING ${SIGNER_COLUMNS}`,
    [req.params.signerId]
  );
  if (rows[0]) return res.status(201).json(rows[0]);

  const existing = await pool.query(`SELECT id FROM document_version_signers WHERE id = $1`, [req.params.signerId]);
  if (!existing.rows[0]) throw notFound();
  throw conflict("이미 서명된 서명자입니다.");
}));
