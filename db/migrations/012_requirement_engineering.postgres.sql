-- 요구사항 공학(마일스톤 중심 추적): 검증 방법, 출처 항목 번호. 여러 번 실행해도 안전하다.
--   psql -h localhost -U autodocsgen -d autodocsgen -f db/migrations/012_requirement_engineering.postgres.sql
-- CSC/CSU 할당은 새 표 없이 추적 연결(요구사항 → CSC/CSU의 설계 식별자)로 둔다(services/requirementAllocations.ts).
ALTER TABLE requirement_items ADD COLUMN IF NOT EXISTS source_ref TEXT;            -- 출처의 항목 번호
ALTER TABLE requirement_items ADD COLUMN IF NOT EXISTS verification_methods TEXT;  -- 검증 방법 코드 목록 'DEMO,TEST,ANALYSIS,INSPECTION'

-- 요구사항 기준선(검토회의 시점의 요구사항·시험·연결 스냅숏). 기록이므로 지우지 않는다(services/requirementBaselines.ts).
CREATE TABLE IF NOT EXISTS requirement_baselines (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  milestone   TEXT NOT NULL CHECK (milestone IN ('SRR','SFR','SSR','PDR','CDR','TRR')),
  name        TEXT NOT NULL,
  note        TEXT,
  snapshot    JSONB NOT NULL,
  created_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_requirement_baselines_project ON requirement_baselines(project_id, created_at);
ALTER TABLE requirement_baselines ADD COLUMN IF NOT EXISTS requirement_count INTEGER NOT NULL DEFAULT 0; -- 스냅숏의 요구사항·시험 수(목록에서 스냅숏을 읽지 않으려고)
ALTER TABLE requirement_baselines ADD COLUMN IF NOT EXISTS test_count INTEGER NOT NULL DEFAULT 0;
UPDATE requirement_baselines SET requirement_count = jsonb_array_length(COALESCE(snapshot->'requirements', '[]'::jsonb)), test_count = jsonb_array_length(COALESCE(snapshot->'tests', '[]'::jsonb)) WHERE requirement_count = 0 AND test_count = 0;
