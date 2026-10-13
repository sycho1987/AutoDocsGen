-- 절별 내용 제한(구분용 삽입 금지·표준 문안/고정 형식 고정·첨삭만 허용). 여러 번 실행해도 안전하다.
--   psql -h localhost -U autodocsgen -d autodocsgen -f db/migrations/008_content_lock.postgres.sql
-- 적용 후 값을 채우려면 cd server && npm run seed
ALTER TABLE section_templates ADD COLUMN IF NOT EXISTS content_lock TEXT NOT NULL DEFAULT 'NONE';
DO $$ BEGIN
  ALTER TABLE section_templates ADD CONSTRAINT section_templates_content_lock_check
    CHECK (content_lock IN ('NONE','NO_CONTENT','FIXED','EDIT_ONLY'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
