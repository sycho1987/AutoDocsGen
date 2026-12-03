-- 사업 유형과 절차 적용 수준(엄격/유연). 여러 번 실행해도 안전하다.
--   psql -h localhost -U autodocsgen -d autodocsgen -f db/migrations/013_program_type.postgres.sql
-- 기존 프로젝트는 체계개발·엄격(지금까지의 동작)으로 둔다. 규칙은 server/src/services/programType.ts.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS program_type TEXT NOT NULL DEFAULT 'SYSTEM_DEV' CHECK (program_type IN ('SYSTEM_DEV','PERFORMANCE_UPGRADE','EXPLORATORY_DEV','CORE_TECH','CORE_SW','PARTS_LOCALIZATION','BASIC_RESEARCH','FUTURE_CHALLENGE'));
ALTER TABLE projects ADD COLUMN IF NOT EXISTS control_level TEXT NOT NULL DEFAULT 'STRICT' CHECK (control_level IN ('STRICT','FLEXIBLE'));
ALTER TABLE projects ADD COLUMN IF NOT EXISTS control_level_reason TEXT;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS skipped_milestones TEXT;
