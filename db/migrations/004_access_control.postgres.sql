-- 로그인 보안(잠금·토큰 무효화), 프로젝트 참여자(접근 통제), 감사 로그. 여러 번 실행해도 안전하다.
--   psql -h localhost -U autodocsgen -d autodocsgen -f db/migrations/004_access_control.postgres.sql
ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_login_count INT NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS project_members (
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       user_role,
  is_owner   BOOLEAN NOT NULL DEFAULT false,
  added_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, user_id)
);

-- 기존 프로젝트는 지금까지처럼 모든 활성 사용자가 볼 수 있도록 참여자로 넣어 둔다(전체 관리자는 소유자).
INSERT INTO project_members (project_id, user_id, is_owner)
SELECT p.id, u.id, (u.role = 'ADMIN') FROM projects p CROSS JOIN users u WHERE u.active
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS audit_logs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_id    UUID,
  actor_name  TEXT,
  actor_role  TEXT,
  action      TEXT NOT NULL,
  target_type TEXT,
  target_id   TEXT,
  project_id  UUID,
  detail      JSONB,
  ip          TEXT
);
CREATE INDEX IF NOT EXISTS audit_logs_at_idx ON audit_logs (at DESC);
CREATE INDEX IF NOT EXISTS audit_logs_project_idx ON audit_logs (project_id, at DESC);
