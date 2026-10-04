-- 기존 PostgreSQL DB에 "필수/선택 · 엄격/유연" 테일러링 규칙 컬럼을 추가한다(새로 만드는 DB는 schema.sql에 이미 포함).
-- 여러 번 실행해도 안전하다. 실행 후 `npm run seed`(server/)로 규칙 값을 채운다.
--   psql -h localhost -U autodocsgen -d autodocsgen -f db/migrations/001_tailoring_rules.postgres.sql

ALTER TABLE document_type_templates ADD COLUMN IF NOT EXISTS standardization_required BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE section_templates ADD COLUMN IF NOT EXISTS requirement_level TEXT NOT NULL DEFAULT 'REQUIRED';
ALTER TABLE section_templates ADD COLUMN IF NOT EXISTS na_allowed BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE section_templates ADD COLUMN IF NOT EXISTS content_flexible BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE section_templates ADD COLUMN IF NOT EXISTS rule_note TEXT;
DO $$ BEGIN
  ALTER TABLE section_templates ADD CONSTRAINT section_templates_requirement_level_chk
    CHECK (requirement_level IN ('REQUIRED','CONDITIONAL','OPTIONAL'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE project_documents ADD COLUMN IF NOT EXISTS tailoring_substitute TEXT;

CREATE TABLE IF NOT EXISTS section_tailoring_records (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_document_id   UUID NOT NULL REFERENCES project_documents(id) ON DELETE CASCADE,
  template_section_id   UUID REFERENCES section_templates(id) ON DELETE SET NULL,
  chapter_no            TEXT NOT NULL,
  title                 TEXT NOT NULL,
  action                TEXT NOT NULL CHECK (action IN ('REMOVED','NOT_APPLICABLE')),
  reason                TEXT,
  actor_id              UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (project_document_id, chapter_no)
);
