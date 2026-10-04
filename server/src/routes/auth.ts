import { Router } from "express";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { pool } from "../db";
import { signToken, requireAuth } from "../auth";
import { asyncHandler, notFound, parseBody } from "../http";

export const authRouter = Router();

const LoginRequest = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

authRouter.post("/login", asyncHandler(async (req, res) => {
  const { email, password } = parseBody(LoginRequest, req.body);
  const { rows } = await pool.query(
    `SELECT id, name, email, password_hash AS "passwordHash", role FROM users WHERE email = $1`,
    [email]
  );
  const user = rows[0];
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    return res.status(401).json({ title: "Unauthorized", status: 401, detail: "Invalid email or password" });
  }
  const accessToken = signToken({ id: user.id, role: user.role });
  res.json({ accessToken, user: { id: user.id, name: user.name, email: user.email, role: user.role } });
}));

authRouter.get("/me", requireAuth, asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, org_id AS "orgId", name, email, role FROM users WHERE id = $1`,
    [req.user!.id]
  );
  if (!rows[0]) throw notFound();
  res.json(rows[0]);
}));
