-- AutoDocsGen 데이터 모델 — SQLite DDL (Windows 설치판용)
-- db/schema.sql(PostgreSQL 원본)의 1:1 대응 버전. ENUM 타입/트리거/함수만 SQLite 문법으로 바꾸고
-- 테이블·컬럼·제약조건 구조는 그대로 유지한다 — 새 컬럼/기능을 추가할 때는 두 파일을 함께 수정할 것.
--
-- gen_random_uuid()/now()/chapter_sort_key()는 SQL 함수가 아니라 server/src/db-sqlite.ts에서
-- better-sqlite3에 등록하는 JS 함수다(이 파일을 실행하기 전에 반드시 등록되어 있어야 한다).

-- =========================================================
-- B. 프로젝트
-- =========================================================

CREATE TABLE projects (
  id_rules       TEXT, -- 식별자 규칙(접두어·구분 기호), NULL이면 기본값
  id             TEXT PRIMARY KEY DEFAULT (gen_random_uuid()),
  name           TEXT NOT NULL,
  model_no       TEXT,
  manual_version TEXT NOT NULL DEFAULT '2024-12-26', -- 적용 규정(services/manualVersions.ts: '2024-12-26' 2024-6호, '2022-12-02' 2022-6호), 만들 때만 정한다
  managing_org   TEXT,
  device_abbr    TEXT,
  system_version TEXT,
  program_type   TEXT NOT NULL DEFAULT 'SYSTEM_DEV' CHECK (program_type IN ('SYSTEM_DEV','PERFORMANCE_UPGRADE','EXPLORATORY_DEV','CORE_TECH','CORE_SW','PARTS_LOCALIZATION','BASIC_RESEARCH','FUTURE_CHALLENGE')),
  control_level  TEXT NOT NULL DEFAULT 'STRICT' CHECK (control_level IN ('STRICT','FLEXIBLE')),
  control_level_reason TEXT,
  skipped_milestones TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT (now()),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT (now())
);
CREATE TRIGGER trg_projects_updated_at AFTER UPDATE ON projects
BEGIN
  UPDATE projects SET updated_at = now() WHERE id = NEW.id;
END;

-- =========================================================
-- A. 마스터 데이터 (시드)
-- =========================================================

CREATE TABLE organizations (
  id         TEXT PRIMARY KEY DEFAULT (gen_random_uuid()),
  name       TEXT NOT NULL,
  org_type   TEXT NOT NULL CHECK (org_type IN ('REQUESTING_MILITARY','DAPA','CONTRACTOR','ADD','DTAQ','TECH_SUPPORT_ORG','OTHER')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT (now())
);

CREATE TABLE users (
  id            TEXT PRIMARY KEY DEFAULT (gen_random_uuid()),
  org_id        TEXT NOT NULL REFERENCES organizations(id),
  name          TEXT NOT NULL,
  email         TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('AUTHOR','REVIEWER','APPROVER','COMMITTEE_MEMBER','REQUESTER','ADMIN')),
  active        BOOLEAN NOT NULL DEFAULT 1,
  must_change_password BOOLEAN NOT NULL DEFAULT 0,
  failed_login_count INT NOT NULL DEFAULT 0,
  locked_until       TEXT,
  token_version      INT NOT NULL DEFAULT 0,
  affiliation        TEXT,
  department         TEXT,
  job_title          TEXT,
  ai_features        TEXT,                              -- 본인이 켠 AI 기능 이름(쉼표로 이음, services/aiFeatures.ts). NULL이면 모두 꺼짐
  created_at    TIMESTAMPTZ NOT NULL DEFAULT (now())
);

CREATE TABLE document_type_templates (
  code                       TEXT PRIMARY KEY,
  name_kr                    TEXT NOT NULL,
  name_en                    TEXT NOT NULL,
  default_target             BOOLEAN NOT NULL DEFAULT 0,
  mergeable_into             TEXT REFERENCES document_type_templates(code),
  standardization_required   BOOLEAN NOT NULL DEFAULT 0,
  display_order              INT NOT NULL DEFAULT 0,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT (now())
);

CREATE TABLE section_templates (
  id                        TEXT PRIMARY KEY DEFAULT (gen_random_uuid()),
  manual_version            TEXT NOT NULL DEFAULT '2024-12-26', -- 적용 규정(매뉴얼 판, services/manualVersions.ts). 같은 문서·장절번호라도 규정마다 다른 절이다
  document_type_code        TEXT NOT NULL REFERENCES document_type_templates(code) ON DELETE CASCADE,
  parent_section_id         TEXT REFERENCES section_templates(id) ON DELETE CASCADE,
  chapter_no                TEXT NOT NULL,
  title                     TEXT NOT NULL,
  order_index               INT NOT NULL DEFAULT 0,
  is_common_boilerplate     BOOLEAN NOT NULL DEFAULT 0,
  removed_in_2024_revision  BOOLEAN NOT NULL DEFAULT 0,
  default_block_type        TEXT NOT NULL DEFAULT 'TEXT' CHECK (default_block_type IN ('TEXT','TABLE','IMAGE','DIAGRAM')),
  guidance                  TEXT,
  requirement_level         TEXT NOT NULL DEFAULT 'REQUIRED' CHECK (requirement_level IN ('REQUIRED','CONDITIONAL','OPTIONAL')),
  na_allowed                BOOLEAN NOT NULL DEFAULT 0,
  content_flexible          BOOLEAN NOT NULL DEFAULT 0,
  content_lock              TEXT NOT NULL DEFAULT 'NONE' CHECK (content_lock IN ('NONE','NO_CONTENT','FIXED','EDIT_ONLY')),
  rule_note                 TEXT,
  sample_content            TEXT -- JSONB 대응(JSON 텍스트로 저장 — db-sqlite.ts가 읽고 쓸 때 자동 직렬화/역직렬화)
);
CREATE UNIQUE INDEX section_templates_version_chapter_uq ON section_templates (manual_version, document_type_code, chapter_no);

-- =========================================================
-- B. 프로젝트(계속) / 문서
-- =========================================================

CREATE TABLE project_documents (
  id                        TEXT PRIMARY KEY DEFAULT (gen_random_uuid()),
  project_id                TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  document_type_code        TEXT NOT NULL REFERENCES document_type_templates(code),
  device_id                 TEXT REFERENCES devices(id) ON DELETE CASCADE, -- NULL=체계 전체(프로젝트 공통), NOT NULL=특정 CSCI 전용
  status                    TEXT NOT NULL DEFAULT 'PLANNED' CHECK (status IN ('TAILORED_OUT','PLANNED','DRAFTING','REVIEW','APPROVED','BASELINED')),
  tailoring_note            TEXT,
  tailoring_substitute      TEXT,
  merged_into_document_id   TEXT REFERENCES project_documents(id) ON DELETE SET NULL,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT (now()),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT (now())
);
-- SQLite는 forward reference(devices가 이 파일에서 더 뒤에 선언됨)를 CREATE TABLE 파싱 시점에는 검증하지 않으므로
-- (foreign_keys pragma는 DML 시점에만 검사) devices보다 먼저 선언해도 위 device_id REFERENCES는 문제없이 동작한다.
CREATE UNIQUE INDEX project_documents_type_unscoped_uq
  ON project_documents (project_id, document_type_code) WHERE device_id IS NULL;
CREATE UNIQUE INDEX project_documents_type_device_uq
  ON project_documents (project_id, document_type_code, device_id) WHERE device_id IS NOT NULL;
CREATE TRIGGER trg_project_documents_updated_at AFTER UPDATE ON project_documents
BEGIN
  UPDATE project_documents SET updated_at = now() WHERE id = NEW.id;
END;

CREATE TABLE document_sections (
  id                    TEXT PRIMARY KEY DEFAULT (gen_random_uuid()),
  project_document_id  TEXT NOT NULL REFERENCES project_documents(id) ON DELETE CASCADE,
  template_section_id   TEXT REFERENCES section_templates(id),
  parent_section_id     TEXT REFERENCES document_sections(id) ON DELETE CASCADE,
  chapter_no             TEXT NOT NULL,
  title                  TEXT NOT NULL,
  title_override        TEXT,
  order_index            INT NOT NULL DEFAULT 0,
  generated_kind         TEXT,
  generated_unit_id      TEXT REFERENCES software_units(id) ON DELETE SET NULL,
  generated_key          TEXT, -- 자동 생성 절의 대상이 요구사항·시험일 때 그 식별자(services/requirementDocs.ts)
  created_at             TIMESTAMPTZ NOT NULL DEFAULT (now()),
  UNIQUE (project_document_id, chapter_no)
);

CREATE TABLE section_tailoring_records (
  id                    TEXT PRIMARY KEY DEFAULT (gen_random_uuid()),
  project_document_id   TEXT NOT NULL REFERENCES project_documents(id) ON DELETE CASCADE,
  template_section_id   TEXT REFERENCES section_templates(id) ON DELETE SET NULL,
  chapter_no            TEXT NOT NULL,
  title                 TEXT NOT NULL,
  action                TEXT NOT NULL CHECK (action IN ('REMOVED','NOT_APPLICABLE')),
  reason                TEXT,
  actor_id              TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT (now()),
  UNIQUE (project_document_id, chapter_no)
);

-- =========================================================
-- F (선행 선언). 산출물 목록 · 분류식별자
-- =========================================================

CREATE TABLE devices (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  drawing_no  TEXT,
  part_no     TEXT,
  purpose     TEXT,
  id_code     TEXT, -- 식별자에 쓰는 CSCI 약어(예: SRV). NULL이면 장비 식별자에서 만든다
  parent_device_id TEXT REFERENCES devices(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT (now())
);

CREATE TABLE software_units (
  id                 TEXT PRIMARY KEY DEFAULT (gen_random_uuid()),
  device_id          TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  parent_unit_id     TEXT REFERENCES software_units(id) ON DELETE CASCADE,
  level              TEXT NOT NULL CHECK (level IN ('CSC','CSU')),
  name               TEXT NOT NULL,
  design_identifier  TEXT,
  order_index        INT NOT NULL DEFAULT 0,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT (now()),
  CHECK (
    (level = 'CSC' AND parent_unit_id IS NULL) OR
    (level = 'CSU' AND parent_unit_id IS NOT NULL)
  )
);

-- 외부 라이브러리(직접 개발하지 않은 SW: 상용·공개·기규격 재사용/재활용·관급·기타). 별첨1-15 외부 라이브러리 목록, 별첨1-17 체계 탑재 SW 목록.
-- 적용 디바이스는 여러 개(external_library_devices). device_id는 쓰지 않는다(예전 정의). services/installedSoftware.ts
CREATE TABLE external_libraries (
  id           TEXT PRIMARY KEY DEFAULT (gen_random_uuid()),
  device_id    TEXT REFERENCES devices(id) ON DELETE SET NULL,
  name         TEXT NOT NULL,
  version      TEXT,
  library_type TEXT NOT NULL CHECK (library_type IN ('COMMERCIAL','OPEN_SOURCE','REUSE_SPEC','REUSE_ASSET','GOVERNMENT_FURNISHED','OTHER')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT (now()),
  project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  code         TEXT,            -- 식별자(파일 목록의 "SW 구분"에 쓴다), 프로젝트 안에서 유일
  manufacturer TEXT,            -- SW 제조사
  origin       TEXT CHECK (origin IS NULL OR origin IN ('DOMESTIC','FOREIGN')), -- 외산구분
  sw_kind      TEXT CHECK (sw_kind IS NULL OR sw_kind IN ('OS','MIDDLEWARE','DBMS','LIBRARY','APPLICATION','OTHER')), -- SW종류
  language     TEXT,            -- 개발언어
  loc          INT,             -- 개발규모(LOC)
  supplier     TEXT,            -- SW 공급업체
  supply_form  TEXT,            -- SW 공급형태
  license      TEXT,            -- 라이선스(공개 SW)
  notes        TEXT
);
CREATE UNIQUE INDEX uq_external_libraries_code ON external_libraries(project_id, code);

CREATE TABLE external_library_devices (
  id          TEXT PRIMARY KEY DEFAULT (gen_random_uuid()),
  library_id  TEXT NOT NULL REFERENCES external_libraries(id) ON DELETE CASCADE,
  device_id   TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  UNIQUE (library_id, device_id)
);

-- 산출 파일 목록(SPS 2.1 실행 파일, 2.2 프로젝트·원본 파일, 2.3 기타 파일). 디바이스(CSCI)마다.
CREATE TABLE artifact_files (
  id          TEXT PRIMARY KEY DEFAULT (gen_random_uuid()),
  device_id   TEXT REFERENCES devices(id) ON DELETE CASCADE,
  filename    TEXT NOT NULL,
  version     TEXT,
  checksum    TEXT,
  loc         INT,              -- 라인수
  created_at  TIMESTAMPTZ NOT NULL DEFAULT (now()),
  kind        TEXT NOT NULL DEFAULT 'EXECUTABLE' CHECK (kind IN ('EXECUTABLE','PROJECT','SOURCE','OTHER')),
  seq         INT,              -- 순번
  size_bytes  INTEGER,           -- 크기(Byte)
  file_date   TEXT,             -- 수정일·생성일자(양식대로 적은 글자)
  sw_part_no  TEXT,             -- SW 부품번호(실행 파일)
  description TEXT,             -- 기능 설명
  sw_category TEXT,             -- SW 구분: "개발" 또는 외부 라이브러리 식별자
  notes       TEXT              -- 비고(기타 파일)
);
CREATE INDEX idx_artifact_files_device ON artifact_files(device_id, kind, seq);

-- =========================================================
-- C. 콘텐츠 · 버전 관리
-- =========================================================

CREATE TABLE content_blocks (
  id                TEXT PRIMARY KEY DEFAULT (gen_random_uuid()),
  scope             TEXT NOT NULL CHECK (scope IN ('SHARED','LOCAL')),
  block_type        TEXT NOT NULL CHECK (block_type IN ('TEXT','TABLE','IMAGE','DIAGRAM')),
  owner_project_id  TEXT REFERENCES projects(id) ON DELETE CASCADE,
  owner_section_id  TEXT REFERENCES document_sections(id) ON DELETE CASCADE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT (now()),
  CHECK (
    (scope = 'SHARED' AND owner_project_id IS NOT NULL AND owner_section_id IS NULL) OR
    (scope = 'LOCAL'  AND owner_section_id IS NOT NULL AND owner_project_id IS NULL)
  )
);

CREATE TABLE content_block_revisions (
  id           TEXT PRIMARY KEY DEFAULT (gen_random_uuid()),
  block_id     TEXT NOT NULL REFERENCES content_blocks(id) ON DELETE CASCADE,
  revision_no  INT NOT NULL,
  payload      TEXT NOT NULL, -- JSONB 대응(JSON 텍스트)
  author_id    TEXT REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT (now()),
  UNIQUE (block_id, revision_no)
);

CREATE TABLE section_block_bindings (
  section_id   TEXT NOT NULL REFERENCES document_sections(id) ON DELETE CASCADE,
  block_id     TEXT NOT NULL REFERENCES content_blocks(id) ON DELETE CASCADE,
  order_index  INT NOT NULL DEFAULT 0,
  PRIMARY KEY (section_id, block_id)
);

CREATE TABLE document_versions (
  id                    TEXT PRIMARY KEY DEFAULT (gen_random_uuid()),
  project_document_id   TEXT NOT NULL REFERENCES project_documents(id) ON DELETE CASCADE,
  version_no            TEXT NOT NULL,
  revision_date         DATE NOT NULL DEFAULT (current_date),
  change_summary        TEXT,
  related_basis         TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT (now()),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT (now()),
  UNIQUE (project_document_id, version_no)
);
CREATE TRIGGER trg_document_versions_updated_at AFTER UPDATE ON document_versions
BEGIN
  UPDATE document_versions SET updated_at = now() WHERE id = NEW.id;
END;

CREATE TABLE document_version_snapshots (
  document_version_id  TEXT NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
  section_id            TEXT NOT NULL REFERENCES document_sections(id) ON DELETE CASCADE,
  block_id              TEXT NOT NULL REFERENCES content_blocks(id) ON DELETE CASCADE,
  block_revision_id     TEXT NOT NULL REFERENCES content_block_revisions(id) ON DELETE CASCADE,
  order_index           INT NOT NULL DEFAULT 0,
  PRIMARY KEY (document_version_id, section_id, block_id)
);

CREATE TABLE document_version_signers (
  id                    TEXT PRIMARY KEY DEFAULT (gen_random_uuid()),
  document_version_id   TEXT NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
  role                  TEXT NOT NULL CHECK (role IN ('AUTHOR','REVIEWER','APPROVER')),
  order_index           INT NOT NULL DEFAULT 0,
  org                   TEXT,
  dept                  TEXT,
  title                 TEXT,
  name                  TEXT NOT NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT (now())
);
CREATE INDEX idx_document_version_signers_version ON document_version_signers(document_version_id);

CREATE TABLE document_signers (
  id                    TEXT PRIMARY KEY DEFAULT (gen_random_uuid()),
  project_document_id   TEXT NOT NULL REFERENCES project_documents(id) ON DELETE CASCADE,
  role                  TEXT NOT NULL CHECK (role IN ('AUTHOR','REVIEWER','APPROVER')),
  order_index           INT NOT NULL DEFAULT 0,
  org                   TEXT,
  dept                  TEXT,
  title                 TEXT,
  name                  TEXT NOT NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT (now())
);
CREATE INDEX idx_document_signers_document ON document_signers(project_document_id);

-- =========================================================
-- E. 추적성 (요구사항 · 설계 · 시험)
-- =========================================================

CREATE TABLE requirement_items (
  id                     TEXT PRIMARY KEY,
  project_id             TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  category               TEXT NOT NULL CHECK (category IN ('SFR','IEIR','IDR','SSR','ECRR','SQR','ETR')),
  description            TEXT,
  parent_requirement_id  TEXT REFERENCES requirement_items(id) ON DELETE SET NULL,
  device_id   TEXT REFERENCES devices(id) ON DELETE SET NULL, -- 담당 CSCI(선택)
  software_unit_id TEXT REFERENCES software_units(id) ON DELETE SET NULL, -- 담당 CSC/CSU(선택)
  title            TEXT, -- 요구사항 제목(SRS 표의 [제목]). 본문은 description
  source           TEXT, -- 출처
  subcategory      TEXT, -- 세부 구분(SRS의 절을 정한다, services/requirementSections.ts)
  design_overview  TEXT, -- 설계 결정사항: 구현 개요(SDD 2.7.x)
  design_decisions TEXT, -- 설계 결정사항: 한 줄에 한 항목
  source_ref       TEXT, -- 출처의 항목 번호(제안요청서·ROC 등의 조항)
  verification_methods TEXT, -- 검증 방법(만족여부 판단 방법) 코드 목록 'DEMO,TEST,ANALYSIS,INSPECTION'(services/verification.ts)
  created_at             TIMESTAMPTZ NOT NULL DEFAULT (now())
);

-- 상위 요구사항(여러 개). requirement_items.parent_requirement_id는 첫 상위 요구사항으로 맞춰 둔다(services/requirementParents.ts).
CREATE TABLE requirement_parents (
  id                     TEXT PRIMARY KEY DEFAULT (gen_random_uuid()),
  requirement_id         TEXT NOT NULL REFERENCES requirement_items(id) ON DELETE CASCADE,
  parent_requirement_id  TEXT NOT NULL REFERENCES requirement_items(id) ON DELETE CASCADE,
  UNIQUE (requirement_id, parent_requirement_id)
);

-- 요구사항 기준선(검토회의 시점의 요구사항·시험·연결 스냅숏). 기록이므로 지우지 않는다(services/requirementBaselines.ts).
CREATE TABLE requirement_baselines (
  id          TEXT PRIMARY KEY DEFAULT (gen_random_uuid()),
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  milestone   TEXT NOT NULL CHECK (milestone IN ('SRR','SFR','SSR','PDR','CDR','TRR')),
  name        TEXT NOT NULL,
  note        TEXT,
  snapshot    TEXT NOT NULL,
  requirement_count INTEGER NOT NULL DEFAULT 0, -- 스냅숏의 요구사항 수(목록에서 스냅숏을 읽지 않으려고)
  test_count  INTEGER NOT NULL DEFAULT 0,
  created_by  TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT (now())
);
CREATE INDEX idx_requirement_baselines_project ON requirement_baselines(project_id, created_at);

-- Use Case(등록·요구사항 연결·목록). 식별자(code)는 프로젝트 안에서만 유일하다(routes/useCases.ts).
CREATE TABLE use_cases (
  id          TEXT PRIMARY KEY DEFAULT (gen_random_uuid()),
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  code        TEXT NOT NULL, -- 'UC-AAA-SFR-001'
  name        TEXT,
  category    TEXT CHECK (category IN ('SFR','IEIR','IDR','SSR','ECRR','SQR','ETR')),
  device_id   TEXT REFERENCES devices(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT (now()),
  UNIQUE (project_id, code)
);
CREATE TABLE requirement_use_cases (
  id              TEXT PRIMARY KEY DEFAULT (gen_random_uuid()),
  requirement_id  TEXT NOT NULL REFERENCES requirement_items(id) ON DELETE CASCADE,
  use_case_id     TEXT NOT NULL REFERENCES use_cases(id) ON DELETE CASCADE,
  UNIQUE (requirement_id, use_case_id)
);

CREATE TABLE design_items (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  type        TEXT NOT NULL CHECK (type IN ('STRUCTURE','INTERFACE','DATABASE')),
  description TEXT,
  category    TEXT CHECK (category IN ('SFR','IEIR','IDR','SSR','ECRR','SQR','ETR')), -- 기능구분(식별자에 들어간다)
  device_id   TEXT REFERENCES devices(id) ON DELETE SET NULL, -- 담당 CSCI(선택)
  software_unit_id TEXT REFERENCES software_units(id) ON DELETE SET NULL, -- 담당 CSC/CSU(선택)
  created_at  TIMESTAMPTZ NOT NULL DEFAULT (now())
);

CREATE TABLE test_cases (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  status      TEXT NOT NULL DEFAULT 'NOT_STARTED' CHECK (status IN ('NOT_STARTED','PASS','FAIL','BLOCKED')),
  description TEXT,
  category    TEXT CHECK (category IN ('SFR','IEIR','IDR','SSR','ECRR','SQR','ETR')), -- 기능구분(식별자에 들어간다)
  device_id   TEXT REFERENCES devices(id) ON DELETE SET NULL, -- 담당 CSCI(선택)
  software_unit_id TEXT REFERENCES software_units(id) ON DELETE SET NULL, -- 담당 CSC/CSU(선택)
  purpose        TEXT, -- 개요 및 목적. 시험명은 description
  assumptions    TEXT, -- 가정 및 제약사항
  problems       TEXT, -- 직면한 문제점
  test_date      TEXT, -- 시험일시(적은 그대로)
  test_place     TEXT,
  tester         TEXT,
  witness        TEXT,
  result_summary TEXT, -- 시험결과 요약
  test_spec      TEXT, -- 고정 표(선행 조건·입력자료·예상 결과·평가 기준)와 시험 절차(services/testSpec.ts)
  created_at  TIMESTAMPTZ NOT NULL DEFAULT (now())
);

CREATE TABLE traceability_links (
  id                TEXT PRIMARY KEY DEFAULT (gen_random_uuid()),
  requirement_id    TEXT NOT NULL REFERENCES requirement_items(id) ON DELETE CASCADE,
  design_id         TEXT REFERENCES design_items(id) ON DELETE SET NULL,
  test_id           TEXT REFERENCES test_cases(id) ON DELETE SET NULL,
  device_id         TEXT REFERENCES devices(id) ON DELETE SET NULL,
  software_unit_id  TEXT REFERENCES software_units(id) ON DELETE SET NULL,
  source_file_id    TEXT REFERENCES artifact_files(id) ON DELETE SET NULL,
  UNIQUE (requirement_id, design_id, test_id, device_id, software_unit_id, source_file_id)
);

-- =========================================================
-- 조회 성능을 위한 인덱스
-- =========================================================

CREATE INDEX idx_project_documents_project ON project_documents(project_id);
CREATE INDEX idx_document_sections_project_document ON document_sections(project_document_id);
CREATE INDEX idx_content_blocks_owner_project ON content_blocks(owner_project_id);
CREATE INDEX idx_content_blocks_owner_section ON content_blocks(owner_section_id);
CREATE INDEX idx_content_block_revisions_block ON content_block_revisions(block_id);
CREATE INDEX idx_document_versions_project_document ON document_versions(project_document_id);
CREATE INDEX idx_requirement_items_project ON requirement_items(project_id);
CREATE INDEX idx_design_items_project ON design_items(project_id);
CREATE INDEX idx_test_cases_project ON test_cases(project_id);
CREATE INDEX idx_traceability_links_requirement ON traceability_links(requirement_id);
CREATE INDEX idx_traceability_links_design ON traceability_links(design_id);
CREATE INDEX idx_traceability_links_test ON traceability_links(test_id);
CREATE INDEX idx_devices_project ON devices(project_id);


CREATE TABLE project_members (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       TEXT CHECK (role IN ('AUTHOR','REVIEWER','APPROVER','COMMITTEE_MEMBER','REQUESTER','ADMIN')),
  is_owner   BOOLEAN NOT NULL DEFAULT 0,
  added_at   TIMESTAMPTZ NOT NULL DEFAULT (now()),
  PRIMARY KEY (project_id, user_id)
);

CREATE TABLE project_schedule_items (
  id         TEXT PRIMARY KEY DEFAULT (gen_random_uuid()),
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('TASK','MILESTONE')),
  group_name TEXT,
  name       TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date   TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT (now())
);
CREATE INDEX idx_schedule_items_project ON project_schedule_items(project_id, sort_order);

-- 프로젝트 이전(내보내기·가져오기·병합): 다른 설치에서 가져온 행의 "처음 만든 곳의 id". project 행은 프로젝트 계보 id.
CREATE TABLE entity_origins (
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  local_id    TEXT NOT NULL,
  origin_id   TEXT NOT NULL,
  PRIMARY KEY (project_id, entity_type, local_id)
);
CREATE UNIQUE INDEX entity_origins_origin_uq ON entity_origins (project_id, entity_type, origin_id);

CREATE TABLE audit_logs (
  id          TEXT PRIMARY KEY DEFAULT (gen_random_uuid()),
  at          TIMESTAMPTZ NOT NULL DEFAULT (now()),
  actor_id    TEXT,
  actor_name  TEXT,
  actor_role  TEXT,
  action      TEXT NOT NULL,
  target_type TEXT,
  target_id   TEXT,
  project_id  TEXT,
  detail      TEXT,
  ip          TEXT
);
CREATE INDEX audit_logs_at_idx ON audit_logs (at DESC);
CREATE INDEX audit_logs_project_idx ON audit_logs (project_id, at DESC);

-- LLM 연결 설정(서버 전체에 하나). 행이나 주소가 없으면 환경 변수의 로컬 Ollama를 쓴다.
CREATE TABLE llm_settings (
  id           INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  base_url     TEXT,                       -- OpenAI 호환 주소(예: http://llm.example/v1). 비면 환경 변수의 로컬 Ollama
  model        TEXT,
  api_key_enc  TEXT,                       -- AES-256-GCM으로 암호화한 API 키(없으면 키 없이 부른다)
  allow_remote BOOLEAN NOT NULL DEFAULT 0, -- 이 컴퓨터가 아닌 서버로 내용을 보내는 것을 관리자가 확인했는지
  ai_enabled   BOOLEAN NOT NULL DEFAULT 1, -- AI 기능(모두 선택 기능)을 보일지
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT (now())
);

-- 외래 키 칸(접근 검사·조회·부모 삭제가 훑는 것만, 고른 이유는 migrations/020_fk_indexes.postgres.sql)
CREATE INDEX idx_section_block_bindings_block ON section_block_bindings(block_id);
CREATE INDEX idx_document_version_snapshots_block ON document_version_snapshots(block_id);
CREATE INDEX idx_document_version_snapshots_block_revision ON document_version_snapshots(block_revision_id);
CREATE INDEX idx_document_version_snapshots_section ON document_version_snapshots(section_id);
CREATE INDEX idx_project_members_user ON project_members(user_id);
CREATE INDEX idx_software_units_device ON software_units(device_id);
CREATE INDEX idx_software_units_parent_unit ON software_units(parent_unit_id);
CREATE INDEX idx_project_documents_device ON project_documents(device_id);
CREATE INDEX idx_document_sections_parent_section ON document_sections(parent_section_id);
CREATE INDEX idx_document_sections_generated_unit ON document_sections(generated_unit_id);
CREATE INDEX idx_document_sections_template_section ON document_sections(template_section_id);
CREATE INDEX idx_requirement_items_parent_requirement ON requirement_items(parent_requirement_id);
CREATE INDEX idx_requirement_parents_parent_requirement ON requirement_parents(parent_requirement_id);
CREATE INDEX idx_external_library_devices_device ON external_library_devices(device_id);
