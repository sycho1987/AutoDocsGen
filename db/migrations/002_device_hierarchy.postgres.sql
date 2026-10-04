-- 장비(하드웨어) 계층: 하드웨어 패밀리 트리(SCS 3.1)와 HW/SW 연계 구조도(SCS 3.3, SDD 3)의 원천 데이터.
-- 여러 번 실행해도 안전하다.
--   psql -h localhost -U autodocsgen -d autodocsgen -f db/migrations/002_device_hierarchy.postgres.sql
ALTER TABLE devices ADD COLUMN IF NOT EXISTS parent_device_id TEXT REFERENCES devices(id) ON DELETE SET NULL;
