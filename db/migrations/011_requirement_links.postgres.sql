-- 요구사항 연계: 요구사항 명세(제목·출처·세부 구분), 설계 결정사항, 시험 명세(STD 7장). 여러 번 실행해도 안전하다.
--   psql -h localhost -U autodocsgen -d autodocsgen -f db/migrations/011_requirement_links.postgres.sql
ALTER TABLE requirement_items ADD COLUMN IF NOT EXISTS title TEXT;             -- 요구사항 제목(SRS 표의 [제목]). 본문은 description
ALTER TABLE requirement_items ADD COLUMN IF NOT EXISTS source TEXT;            -- 출처
ALTER TABLE requirement_items ADD COLUMN IF NOT EXISTS subcategory TEXT;       -- 세부 구분(SRS의 절을 정한다, services/requirementSections.ts)
ALTER TABLE requirement_items ADD COLUMN IF NOT EXISTS design_overview TEXT;   -- 설계 결정사항: 구현 개요(SDD 2.7.x)
ALTER TABLE requirement_items ADD COLUMN IF NOT EXISTS design_decisions TEXT;  -- 설계 결정사항: 한 줄에 한 항목
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS purpose TEXT;                  -- 개요 및 목적. 시험명은 description
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS assumptions TEXT;              -- 가정 및 제약사항
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS problems TEXT;                 -- 직면한 문제점
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS test_date TEXT;                -- 시험일시(적은 그대로)
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS test_place TEXT;
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS tester TEXT;
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS witness TEXT;
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS result_summary TEXT;           -- 시험결과 요약
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS test_spec JSONB;               -- 고정 표(선행 조건·입력자료·예상 결과·평가 기준)와 시험 절차(services/testSpec.ts)
ALTER TABLE document_sections ADD COLUMN IF NOT EXISTS generated_key TEXT;      -- 자동 생성 절의 대상이 요구사항·시험일 때 그 식별자
-- 상위 요구사항을 여러 개 둘 수 있다(체계 요구사항 → SW 요구사항 할당). requirement_items.parent_requirement_id는 첫 상위 요구사항으로 계속 맞춰 둔다.
CREATE TABLE IF NOT EXISTS requirement_parents (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requirement_id         TEXT NOT NULL REFERENCES requirement_items(id) ON DELETE CASCADE,
  parent_requirement_id  TEXT NOT NULL REFERENCES requirement_items(id) ON DELETE CASCADE,
  UNIQUE (requirement_id, parent_requirement_id)
);
INSERT INTO requirement_parents (requirement_id, parent_requirement_id)
  SELECT id, parent_requirement_id FROM requirement_items WHERE parent_requirement_id IS NOT NULL
  ON CONFLICT DO NOTHING;
-- Use Case(등록·요구사항 연결·목록). 식별자(code)는 프로젝트 안에서만 유일하다.
CREATE TABLE IF NOT EXISTS use_cases (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  code        TEXT NOT NULL,
  name        TEXT,
  category    requirement_category,
  device_id   TEXT REFERENCES devices(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (project_id, code)
);
CREATE TABLE IF NOT EXISTS requirement_use_cases (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requirement_id  TEXT NOT NULL REFERENCES requirement_items(id) ON DELETE CASCADE,
  use_case_id     UUID NOT NULL REFERENCES use_cases(id) ON DELETE CASCADE,
  UNIQUE (requirement_id, use_case_id)
);
