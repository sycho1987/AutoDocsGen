-- 요구사항 공학(마일스톤 중심 추적): 검증 방법, 출처 항목 번호. 여러 번 실행해도 안전하다.
--   psql -h localhost -U autodocsgen -d autodocsgen -f db/migrations/012_requirement_engineering.postgres.sql
-- CSC/CSU 할당은 새 표 없이 추적 연결(요구사항 → CSC/CSU의 설계 식별자)로 둔다(services/requirementAllocations.ts).
ALTER TABLE requirement_items ADD COLUMN IF NOT EXISTS source_ref TEXT;            -- 출처의 항목 번호
ALTER TABLE requirement_items ADD COLUMN IF NOT EXISTS verification_methods TEXT;  -- 검증 방법 코드 목록 'DEMO,TEST,ANALYSIS,INSPECTION'
