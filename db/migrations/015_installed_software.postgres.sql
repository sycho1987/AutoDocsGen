-- 탑재 SW 목록(외부 라이브러리·산출 파일, SPS·SCS·별첨1-17). 여러 번 실행해도 안전하다.
--   psql -h localhost -U autodocsgen -d autodocsgen -f db/migrations/015_installed_software.postgres.sql
-- 한 트랜잭션으로 실행한다(중간에 실패하면 아무것도 바뀌지 않는다).
BEGIN;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS purpose TEXT;

ALTER TABLE external_libraries ADD COLUMN IF NOT EXISTS project_id UUID REFERENCES projects(id) ON DELETE CASCADE;
UPDATE external_libraries el SET project_id = d.project_id FROM devices d WHERE el.project_id IS NULL AND d.id = el.device_id;
-- 디바이스 없이 만들었거나 디바이스가 지워져 프로젝트를 알 수 없는 라이브러리는 어디서도 보이지 않으므로 지운다.
DELETE FROM external_libraries WHERE project_id IS NULL;
ALTER TABLE external_libraries ALTER COLUMN project_id SET NOT NULL;
ALTER TABLE external_libraries ADD COLUMN IF NOT EXISTS code TEXT;
ALTER TABLE external_libraries ADD COLUMN IF NOT EXISTS manufacturer TEXT;
ALTER TABLE external_libraries ADD COLUMN IF NOT EXISTS origin TEXT CHECK (origin IS NULL OR origin IN ('DOMESTIC','FOREIGN'));
ALTER TABLE external_libraries ADD COLUMN IF NOT EXISTS sw_kind TEXT CHECK (sw_kind IS NULL OR sw_kind IN ('OS','MIDDLEWARE','DBMS','LIBRARY','APPLICATION','OTHER'));
ALTER TABLE external_libraries ADD COLUMN IF NOT EXISTS language TEXT;
ALTER TABLE external_libraries ADD COLUMN IF NOT EXISTS loc INT;
ALTER TABLE external_libraries ADD COLUMN IF NOT EXISTS supplier TEXT;
ALTER TABLE external_libraries ADD COLUMN IF NOT EXISTS supply_form TEXT;
ALTER TABLE external_libraries ADD COLUMN IF NOT EXISTS license TEXT;
ALTER TABLE external_libraries ADD COLUMN IF NOT EXISTS notes TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_external_libraries_code ON external_libraries(project_id, code);

CREATE TABLE IF NOT EXISTS external_library_devices (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  library_id  UUID NOT NULL REFERENCES external_libraries(id) ON DELETE CASCADE,
  device_id   TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  UNIQUE (library_id, device_id)
);
INSERT INTO external_library_devices (library_id, device_id) SELECT id, device_id FROM external_libraries WHERE device_id IS NOT NULL ON CONFLICT DO NOTHING;

ALTER TABLE artifact_files DROP CONSTRAINT IF EXISTS artifact_files_device_id_fkey;
ALTER TABLE artifact_files ADD CONSTRAINT artifact_files_device_id_fkey FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE CASCADE;
ALTER TABLE artifact_files ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'EXECUTABLE' CHECK (kind IN ('EXECUTABLE','PROJECT','SOURCE','OTHER'));
ALTER TABLE artifact_files ADD COLUMN IF NOT EXISTS seq INT;
ALTER TABLE artifact_files ADD COLUMN IF NOT EXISTS size_bytes BIGINT;
ALTER TABLE artifact_files ADD COLUMN IF NOT EXISTS file_date TEXT;
ALTER TABLE artifact_files ADD COLUMN IF NOT EXISTS sw_part_no TEXT;
ALTER TABLE artifact_files ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE artifact_files ADD COLUMN IF NOT EXISTS sw_category TEXT;
ALTER TABLE artifact_files ADD COLUMN IF NOT EXISTS notes TEXT;
CREATE INDEX IF NOT EXISTS idx_artifact_files_device ON artifact_files(device_id, kind, seq);

-- 외부 라이브러리와 겹치던 "SW 목록 항목"(화면 없이 API만 있었고 자료가 없다)은 지운다.
DROP TABLE IF EXISTS software_catalog_items;

COMMIT;
