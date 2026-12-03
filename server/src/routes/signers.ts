import { Router } from "express";
import { z } from "zod";
import { pool } from "../db";
import { asyncHandler, notFound, parseBody, unprocessable, updateSet } from "../http";

// 작성자·검토자·승인자 명단. 표지 서명란과 같은 소속·부서·직책·성명을 직접 적는다(계정과 무관, 역할별 인원수 자유).
// 문서마다 명단을 두고(document_signers), 버전을 확정하면 그때 명단이 그 버전에 복사되어 고정된다(document_version_signers,
// services/documentVersions.ts). 승인·서명 절차는 두지 않는다(2026-11-26 사용자 결정, 단순성).
export const signersRouter = Router({ caseSensitive: true });

export const SIGNER_ROLES = ["AUTHOR", "REVIEWER", "APPROVER"] as const;
const text = z.string().max(500).optional();
const SignerCreate = z.object({ role: z.enum(SIGNER_ROLES), org: text, dept: text, title: text, name: z.string().min(1).max(200) });
const SignerUpdate = z.object({ org: text, dept: text, title: text, name: z.string().min(1).max(200).optional(), orderIndex: z.number().int().min(0).max(1000).optional() });

const COLUMNS = `id, role, order_index AS "orderIndex", org, dept, title, name`;

signersRouter.get("/documents/:documentId/signers", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(`SELECT ${COLUMNS} FROM document_signers WHERE project_document_id = $1 ORDER BY role, order_index, created_at`, [req.params.documentId]);
  res.json(rows);
}));

signersRouter.post("/documents/:documentId/signers", asyncHandler(async (req, res) => {
  const { role, org, dept, title, name } = parseBody(SignerCreate, req.body);
  const next = (await pool.query(`SELECT COALESCE(MAX(order_index) + 1, 0) AS n FROM document_signers WHERE project_document_id = $1 AND role = $2`, [req.params.documentId, role])).rows[0].n;
  const { rows } = await pool.query(
    `INSERT INTO document_signers (project_document_id, role, order_index, org, dept, title, name) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING ${COLUMNS}`,
    [req.params.documentId, role, Number(next), org ?? null, dept ?? null, title ?? null, name]
  );
  res.status(201).json(rows[0]);
}));

signersRouter.patch("/document-signers/:signerId", asyncHandler(async (req, res) => {
  const f = parseBody(SignerUpdate, req.body);
  const u = updateSet({ org: f.org, dept: f.dept, title: f.title, name: f.name, order_index: f.orderIndex });
  if (u.empty) throw unprocessable("변경할 필드가 없습니다.");
  const { rows } = await pool.query(`UPDATE document_signers SET ${u.sql} WHERE id = ${u.next()} RETURNING ${COLUMNS}`, [...u.values, req.params.signerId]);
  if (!rows[0]) throw notFound();
  res.json(rows[0]);
}));

signersRouter.delete("/document-signers/:signerId", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(`DELETE FROM document_signers WHERE id = $1 RETURNING id`, [req.params.signerId]);
  if (!rows[0]) throw notFound();
  res.status(204).end();
}));

// 확정한 버전의 명단(확정할 때 고정, 읽기 전용)
signersRouter.get("/document-versions/:versionId/signers", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(`SELECT ${COLUMNS} FROM document_version_signers WHERE document_version_id = $1 ORDER BY role, order_index, created_at`, [req.params.versionId]);
  res.json(rows);
}));
