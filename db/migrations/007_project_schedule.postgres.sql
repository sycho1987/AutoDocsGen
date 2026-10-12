-- 프로젝트 일정(작업 기간)과 주요 마일스톤 회의. 여러 번 실행해도 안전하다.
--   psql -h localhost -U autodocsgen -d autodocsgen -f db/migrations/007_project_schedule.postgres.sql
CREATE TABLE IF NOT EXISTS project_schedule_items (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('TASK','MILESTONE')),
  group_name TEXT,                       -- 작업이 속한 구분(빌드·단계). 간트의 섹션
  name       TEXT NOT NULL,
  start_date TEXT NOT NULL CHECK (start_date ~ '^\d{4}-\d{2}-\d{2}$'), -- YYYY-MM-DD (마일스톤은 회의 날짜)
  end_date   TEXT CHECK (end_date IS NULL OR end_date ~ '^\d{4}-\d{2}-\d{2}$'), -- 작업만
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_schedule_items_project ON project_schedule_items(project_id, sort_order);
