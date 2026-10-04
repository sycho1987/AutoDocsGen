import { Router } from "express";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { pool } from "../db";
import { asyncHandler, conflictOnUnique, parseBody, unprocessable } from "../http";

export const usersRouter = Router();

const USER_ROLES = ["AUTHOR", "REVIEWER", "APPROVER", "COMMITTEE_MEMBER", "REQUESTER", "ADMIN"] as const;
const USER_COLUMNS = `id, org_id AS "orgId", name, email, role`;

usersRouter.get("/", asyncHandler(async (_req, res) => {
  const { rows } = await pool.query(`SELECT ${USER_COLUMNS} FROM users ORDER BY name`);
  res.json(rows);
}));

const UserCreate = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  role: z.enum(USER_ROLES),
  password: z.string().min(4),
  orgId: z.string().uuid().optional(),
});

usersRouter.post("/", asyncHandler(async (req, res) => {
  const d = parseBody(UserCreate, req.body);
  let orgId = d.orgId;
  if (!orgId) {
    const org = await pool.query(`SELECT id FROM organizations ORDER BY created_at LIMIT 1`);
    if (!org.rows[0]) {
      throw unprocessable("조직이 없어 사용자를 만들 수 없습니다. orgId를 지정하세요.");
    }
    orgId = org.rows[0].id;
  }
  const passwordHash = await bcrypt.hash(d.password, 10);
  const { rows } = await pool.query(
    `INSERT INTO users (org_id, name, email, password_hash, role) VALUES ($1,$2,$3,$4,$5)
     RETURNING ${USER_COLUMNS}`,
    [orgId, d.name, d.email, passwordHash, d.role]
  ).catch(conflictOnUnique("이미 등록된 이메일입니다."));
  res.status(201).json(rows[0]);
}));
