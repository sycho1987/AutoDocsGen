-- 식별자 부여 규칙과 구성(CSCI/CSC/CSU) 연결. 여러 번 실행해도 안전하다.
--   psql -h localhost -U autodocsgen -d autodocsgen -f db/migrations/010_identifier_rules.postgres.sql
ALTER TABLE projects ADD COLUMN IF NOT EXISTS id_rules JSONB;                 -- 식별자 규칙(접두어·구분 기호). NULL이면 기본값
ALTER TABLE devices ADD COLUMN IF NOT EXISTS id_code TEXT;                    -- 식별자에 쓰는 CSCI 약어(예: SRV). NULL이면 장비 식별자에서 만든다
ALTER TABLE requirement_items ADD COLUMN IF NOT EXISTS device_id TEXT REFERENCES devices(id) ON DELETE SET NULL;
ALTER TABLE requirement_items ADD COLUMN IF NOT EXISTS software_unit_id UUID REFERENCES software_units(id) ON DELETE SET NULL;
ALTER TABLE design_items ADD COLUMN IF NOT EXISTS category requirement_category;
ALTER TABLE design_items ADD COLUMN IF NOT EXISTS device_id TEXT REFERENCES devices(id) ON DELETE SET NULL;
ALTER TABLE design_items ADD COLUMN IF NOT EXISTS software_unit_id UUID REFERENCES software_units(id) ON DELETE SET NULL;
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS category requirement_category;
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS device_id TEXT REFERENCES devices(id) ON DELETE SET NULL;
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS software_unit_id UUID REFERENCES software_units(id) ON DELETE SET NULL;
