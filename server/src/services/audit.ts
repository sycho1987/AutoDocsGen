import type { Request } from "express";
import { pool } from "../db";
import { log, errField } from "../logger";

// 감사 로그: 누가 언제 무엇을 했는지 남긴다. 기록 실패가 본 작업을 막지 않도록 오류는 삼키고 로그만 남긴다.
// detail에는 비밀번호·토큰 같은 비밀을 넣지 않는다.

export interface AuditOptions {
  targetType?: string;
  targetId?: string | null;
  projectId?: string | null;
  detail?: Record<string, unknown>;
}

interface Actor {
  id?: string | null;
  name?: string | null;
  role?: string | null;
}

export async function audit(actor: Actor | undefined, action: string, opts: AuditOptions = {}, ip?: string): Promise<void> {
  try {
    let { name, role } = actor ?? {};
    if (actor?.id && (!name || !role)) {
      const row = (await pool.query(`SELECT name, role FROM users WHERE id = $1`, [actor.id])).rows[0];
      name = name ?? row?.name ?? null;
      role = role ?? row?.role ?? null;
    }
    await pool.query(
      `INSERT INTO audit_logs (actor_id, actor_name, actor_role, action, target_type, target_id, project_id, detail, ip)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [actor?.id ?? null, name ?? null, role ?? null, action, opts.targetType ?? null, opts.targetId ?? null, opts.projectId ?? null, opts.detail ?? null, ip ?? null]
    );
  } catch (err) {
    log.warn("[audit] 기록 실패", { action, ...errField(err) });
  }
}

/** 요청한 사용자를 행위자로 기록한다. */
export const auditReq = (req: Request, action: string, opts: AuditOptions = {}) => audit(req.user ? { id: req.user.id, role: req.user.role } : undefined, action, opts, req.ip);
