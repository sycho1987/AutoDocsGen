-- 구성(CSC/CSU)에서 자동으로 만든 절 표시. 여러 번 실행해도 안전하다.
--   psql -h localhost -U autodocsgen -d autodocsgen -f db/migrations/006_generated_sections.postgres.sql
ALTER TABLE document_sections ADD COLUMN IF NOT EXISTS generated_kind TEXT;
ALTER TABLE document_sections ADD COLUMN IF NOT EXISTS generated_unit_id UUID REFERENCES software_units(id) ON DELETE SET NULL;
