-- AutoDocsGen 데이터 모델 — PostgreSQL DDL
-- ERD: https://claude.ai/artifact/PYPKZWwinUPa39kXapomVM
-- 레이어: A 마스터데이터 / B 프로젝트 / C 콘텐츠·버전관리 / D 형상관리·CR / E 추적성 / F 산출물목록·분류식별자 / G 검토·승인
-- 참고: F(devices, artifact_files)는 E(traceability_links)가 참조하므로 E보다 먼저 선언한다.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- =========================================================
-- ENUM 타입
-- =========================================================

CREATE TYPE org_type AS ENUM ('REQUESTING_MILITARY','DAPA','CONTRACTOR','ADD','DTAQ','TECH_SUPPORT_ORG','OTHER');
CREATE TYPE user_role AS ENUM ('AUTHOR','REVIEWER','APPROVER','COMMITTEE_MEMBER','REQUESTER','ADMIN');
CREATE TYPE project_document_status AS ENUM ('TAILORED_OUT','PLANNED','DRAFTING','REVIEW','APPROVED','BASELINED');
CREATE TYPE block_scope AS ENUM ('SHARED','LOCAL');
CREATE TYPE block_type AS ENUM ('TEXT','TABLE','IMAGE','DIAGRAM');
CREATE TYPE document_version_status AS ENUM ('DRAFT','IN_REVIEW','APPROVED','BASELINED');
CREATE TYPE baseline_type AS ENUM ('FUNCTIONAL','DEVELOPMENT','PRODUCT');
CREATE TYPE cr_control_class AS ENUM ('CLASS1_TECHNICAL','CLASS2_TECHNICAL','SPEC_RELAXATION','EXEMPTION');
CREATE TYPE cr_priority AS ENUM ('URGENT','NORMAL');
CREATE TYPE cr_status AS ENUM ('REQUESTED','UNDER_REVIEW','DELIBERATED','APPROVED','CONDITIONAL','REJECTED','REFLECTED');
CREATE TYPE board_decision AS ENUM ('APPROVED','CONDITIONAL','REJECTED');
CREATE TYPE requirement_category AS ENUM ('SFR','IEIR','IDR','SSR','ECRR','SQR','ETR');
CREATE TYPE design_item_type AS ENUM ('STRUCTURE','INTERFACE','DATABASE');
CREATE TYPE test_case_status AS ENUM ('NOT_STARTED','PASS','FAIL','BLOCKED');
CREATE TYPE library_type AS ENUM ('COMMERCIAL','OPEN_SOURCE','REUSE_SPEC','REUSE_ASSET','GOVERNMENT_FURNISHED','OTHER');
CREATE TYPE review_entity_type AS ENUM ('DOCUMENT_VERSION','CR');
CREATE TYPE review_state AS ENUM ('DRAFTING','REVIEW_REQUESTED','AGENCY_REVIEW','REVIEW_MEETING','RESULT_REFLECTED','APPROVED','NOTIFIED');
CREATE TYPE signer_role AS ENUM ('AUTHOR','REVIEWER','APPROVER'); -- 역할별 인원수는 고정하지 않는다(작성자/검토자/승인자 모두 자유롭게 추가·삭제)

-- 공용 updated_at 트리거
CREATE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- =========================================================
-- A. 마스터 데이터 (시드)
-- =========================================================

CREATE TABLE organizations (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       TEXT NOT NULL,
  org_type   org_type NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        UUID NOT NULL REFERENCES organizations(id),
  name          TEXT NOT NULL,
  email         TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role          user_role NOT NULL,
  active        BOOLEAN NOT NULL DEFAULT true,  -- false면 로그인과 기존 토큰 모두 막힌다(삭제 대신 비활성화)
  must_change_password BOOLEAN NOT NULL DEFAULT false, -- 관리자가 만들었거나 초기화한 비밀번호는 본인이 바꾸도록 안내
  failed_login_count INT NOT NULL DEFAULT 0,          -- 연속 로그인 실패 횟수(성공하면 0)
  locked_until       TIMESTAMPTZ,                      -- 이 시각까지 로그인 잠금(연속 실패 시)
  token_version      INT NOT NULL DEFAULT 0,           -- 올리면 기존 로그인 토큰이 모두 무효(비밀번호 변경·초기화 시)
  affiliation        TEXT,                              -- 소속(기관·업체명) — 서명란의 작성자·검토자·승인자 정보로 쓴다
  department         TEXT,                              -- 부서
  job_title          TEXT,                              -- 직책/직급
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE document_type_templates (
  code                       TEXT PRIMARY KEY, -- 'SDP','SRS','SDD','IDD','DBDD','STD','SIP','SIG','SVD','SPS','SCS', ...
  name_kr                    TEXT NOT NULL,
  name_en                    TEXT NOT NULL,
  default_target             BOOLEAN NOT NULL DEFAULT false, -- 사업/과제 특성상 일반적으로 작성하는 문서인지(기본 선택값). 강제 여부 아님 — 프로젝트 생성 시 모두 자유롭게 선택/해제 가능.
  mergeable_into             TEXT REFERENCES document_type_templates(code),
  standardization_required   BOOLEAN NOT NULL DEFAULT false, -- 매뉴얼 제1장 "필수 규격화 대상". 테일러링으로 제외할 수 없고, mergeable_into 대상 문서에 포함하는 경우만 별도 작성을 생략할 수 있다.
  display_order              INT NOT NULL DEFAULT 0, -- 별첨1-2 "5. 기술문서 목록"의 서식 번호 순서
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE section_templates (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_type_code        TEXT NOT NULL REFERENCES document_type_templates(code) ON DELETE CASCADE,
  parent_section_id         UUID REFERENCES section_templates(id) ON DELETE CASCADE,
  chapter_no                TEXT NOT NULL, -- '1.1', '4.2.2.3' 등
  title                     TEXT NOT NULL,
  order_index               INT NOT NULL DEFAULT 0,
  is_common_boilerplate     BOOLEAN NOT NULL DEFAULT false,
  removed_in_2024_revision  BOOLEAN NOT NULL DEFAULT false,
  default_block_type        block_type NOT NULL DEFAULT 'TEXT',
  guidance                  TEXT, -- 별첨 양식에 있는 작성 가이드 문구(있을 때만)
  requirement_level         TEXT NOT NULL DEFAULT 'REQUIRED' CHECK (requirement_level IN ('REQUIRED','CONDITIONAL','OPTIONAL')),
                                    -- REQUIRED=표준 목차의 필수 절(삭제 불가), CONDITIONAL=rule_note의 조건을 만족할 때만 사유를 남기고 삭제 가능, OPTIONAL=생략 가능
  na_allowed                BOOLEAN NOT NULL DEFAULT false, -- 가이드가 "해당없음으로 기술"을 명시적으로 허용하는 절
  content_flexible          BOOLEAN NOT NULL DEFAULT false, -- 가이드가 내용 첨삭/형식 변경을 허용하는 절
  content_lock              TEXT NOT NULL DEFAULT 'NONE' CHECK (content_lock IN ('NONE','NO_CONTENT','FIXED','EDIT_ONLY')),
                                    -- NONE=자유, NO_CONTENT=하위 절만 묶는 구분용(내용 삽입 금지), FIXED=표준 문안·고정 형식(수정·추가·삭제 금지), EDIT_ONLY=기존 블록의 첨삭만 허용(추가·삭제 금지)
  rule_note                 TEXT, -- 조건부 삭제/생략 조건 등 규칙 설명(사용자에게 그대로 보여줌)
  sample_content            JSONB, -- 절 생성 시 기본으로 채워지는 예시 블록 배열(있을 때만). 각 항목은 {type:'text'|'table'|'diagram', ...페이로드} 형태이며,
                                    -- 문자열 값 안의 {{PROJECT}} 토큰은 프로젝트명으로 치환됨
  UNIQUE (document_type_code, chapter_no)
);

-- =========================================================
-- B. 프로젝트
-- =========================================================

CREATE TABLE projects (
  id_rules       JSONB, -- 식별자 규칙(접두어·구분 기호), NULL이면 기본값
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name           TEXT NOT NULL, -- 사업명(=장비명, 적용범위식별 표의 장비명으로 그대로 사용)
  model_no       TEXT, -- 모델번호
  manual_version TEXT NOT NULL DEFAULT '2024-12-26',
  -- 표지 하단에는 기관명 한 줄만 있고, 그 밑의 "국방규격서 작성관리기관명"은 그 줄이 무엇인지 설명하는
  -- 고정 안내문구(박스)일 뿐 별도 입력값이 아니다(별첨1-2 서식 예시 확인). 발행기관/작성관리기관 두 필드로
  -- 나눴던 것은 서식 오독으로 인한 실수였다 — managing_org 하나로 합친다.
  managing_org   TEXT, -- 작성관리기관명 (표지 하단, 예: "방위사업청 OOO팀")
  device_abbr    TEXT, -- 장비약어 (모든 문서 1.1 적용범위식별 표에 공통 사용, 예: "SS1(Sample System 1)")
  system_version TEXT, -- 체계/장비 버전번호 (문서 자체의 버전(Ver x.y)과 별개, 예: "Version 1.00")
  program_type   TEXT NOT NULL DEFAULT 'SYSTEM_DEV' CHECK (program_type IN ('SYSTEM_DEV','PERFORMANCE_UPGRADE','EXPLORATORY_DEV','CORE_TECH','CORE_SW','PARTS_LOCALIZATION','BASIC_RESEARCH','FUTURE_CHALLENGE')), -- 사업 유형(services/programType.ts), 만들 때만 정한다
  control_level  TEXT NOT NULL DEFAULT 'STRICT' CHECK (control_level IN ('STRICT','FLEXIBLE')), -- 절차 적용 수준(엄격/유연)
  control_level_reason TEXT, -- 유형의 기본 수준과 다르게 정한 사유
  skipped_milestones TEXT, -- 유연 프로젝트에서 열지 않는 검토회의 'SFR,TRR'
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER trg_projects_updated_at BEFORE UPDATE ON projects
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE project_documents (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id                UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  document_type_code        TEXT NOT NULL REFERENCES document_type_templates(code),
  device_id                 TEXT, -- NULL=체계 전체(프로젝트 공통) 문서, NOT NULL=특정 CSCI(devices) 전용 문서. FK는 devices 테이블 정의 이후에 추가.
  status                    project_document_status NOT NULL DEFAULT 'PLANNED',
  tailoring_note            TEXT, -- 테일러링(제외·병합) 사유
  tailoring_substitute      TEXT, -- 대체 산출물(표준 프로세스와의 mapping 정보)
  merged_into_document_id   UUID REFERENCES project_documents(id) ON DELETE SET NULL,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- 문서종류당 한 프로젝트에 여러 개(CSCI별) 있을 수 있으므로 device_id까지 포함해 유니크 제약을 건다.
-- device_id가 NULL인 "프로젝트 공통" 행과 NOT NULL인 "CSCI 전용" 행을 별도 partial index로 나눈다
-- (NULL은 표준 UNIQUE에서 서로 distinct로 취급되어 중복 방지가 안 되기 때문).
CREATE UNIQUE INDEX project_documents_type_unscoped_uq
  ON project_documents (project_id, document_type_code) WHERE device_id IS NULL;
CREATE UNIQUE INDEX project_documents_type_device_uq
  ON project_documents (project_id, document_type_code, device_id) WHERE device_id IS NOT NULL;
CREATE TRIGGER trg_project_documents_updated_at BEFORE UPDATE ON project_documents
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE document_sections (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_document_id  UUID NOT NULL REFERENCES project_documents(id) ON DELETE CASCADE,
  template_section_id   UUID REFERENCES section_templates(id), -- NULL이면 사용자가 목차에 직접 추가한 절
  parent_section_id     UUID REFERENCES document_sections(id) ON DELETE CASCADE,
  chapter_no             TEXT NOT NULL, -- 생성 시 템플릿에서 복사하거나, 사용자가 직접 입력
  title                  TEXT NOT NULL, -- 생성 시 템플릿에서 복사(title_override로 이후 변경 가능)
  title_override        TEXT,
  order_index            INT NOT NULL DEFAULT 0,
  generated_kind         TEXT, -- NULL이 아니면 구성(CSC/CSU)에서 자동 생성된 절(services/unitSections.ts)
  generated_unit_id      UUID, -- software_units(id) 참조는 그 표를 만든 뒤에 단다(아래 ALTER TABLE)
  generated_key          TEXT, -- 자동 생성 절의 대상이 요구사항·시험일 때 그 식별자(services/requirementDocs.ts)
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (project_document_id, chapter_no)
);

-- 표준 목차에서 절을 제외하거나 "해당없음"으로 표시한 테일러링 기록(사유 포함). 점검(checks)과 감사 용도.
CREATE TABLE section_tailoring_records (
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

-- '1','1.1','1.2','2','9','9.1' 같은 장번호를 문자열이 아니라 숫자 자릿수 기준으로 정렬하기 위한 키.
-- order_index(삽입 순서)가 아니라 이 함수로 목차를 정렬한다 — 사용자가 목차 중간에 절을 추가해도 항상 장번호 순으로 보이게 함.
CREATE FUNCTION chapter_sort_key(chapter_no TEXT) RETURNS TEXT AS $$
  SELECT string_agg(lpad(part, 6, '0'), '.')
  FROM unnest(string_to_array(chapter_no, '.')) AS part;
$$ LANGUAGE sql IMMUTABLE;

-- =========================================================
-- F (선행 선언). 산출물 목록 · 분류식별자 — E의 추적성 코어가 참조하므로 먼저 둔다
-- =========================================================

CREATE TABLE devices (
  id          TEXT PRIMARY KEY, -- 'HDEV-001' / 'FDEV-001' / 'LDEV-001'
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  drawing_no  TEXT,
  part_no     TEXT,
  id_code     TEXT, -- 식별자에 쓰는 CSCI 약어(예: SRV). NULL이면 장비 식별자에서 만든다
  parent_device_id TEXT REFERENCES devices(id) ON DELETE SET NULL, -- 하드웨어 패밀리 트리의 상위 장비(없으면 최상위)
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE project_documents
  ADD CONSTRAINT project_documents_device_id_fkey
  FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE CASCADE;

-- CSCI(devices) 하위의 소프트웨어 구성품(CSC)/단위 소프트웨어(CSU) 트리.
-- CSC는 최상위(parent_unit_id NULL), CSU는 반드시 어느 CSC의 하위로 존재한다.
CREATE TYPE software_unit_level AS ENUM ('CSC', 'CSU');

CREATE TABLE software_units (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id          TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  parent_unit_id     UUID REFERENCES software_units(id) ON DELETE CASCADE,
  level              software_unit_level NOT NULL,
  name               TEXT NOT NULL,
  design_identifier  TEXT, -- 설계식별자
  order_index        INT NOT NULL DEFAULT 0,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (level = 'CSC' AND parent_unit_id IS NULL) OR
    (level = 'CSU' AND parent_unit_id IS NOT NULL)
  )
);

-- document_sections는 software_units보다 먼저 만들어지므로 참조를 여기서 단다.
ALTER TABLE document_sections ADD CONSTRAINT document_sections_generated_unit_id_fkey
  FOREIGN KEY (generated_unit_id) REFERENCES software_units(id) ON DELETE SET NULL;

CREATE TABLE external_libraries (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id    TEXT REFERENCES devices(id) ON DELETE SET NULL,
  name         TEXT NOT NULL,
  version      TEXT,
  library_type library_type NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE artifact_files (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id  TEXT REFERENCES devices(id) ON DELETE SET NULL,
  filename   TEXT NOT NULL,
  version    TEXT,
  checksum   TEXT,
  loc        INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE classification_identifiers (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id  TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  region1    TEXT, -- 군식별-군급분류-체계명
  region2    TEXT, -- 부품번호-CSCI/CSC명
  region3    TEXT, -- SW유형-일련번호-구분
  region4    TEXT  -- 보안등급-버전-수정번호
);

CREATE TABLE software_catalog_items (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id           UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  device_id            TEXT REFERENCES devices(id),
  external_library_id  UUID REFERENCES external_libraries(id),
  notes                TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- =========================================================
-- C. 콘텐츠 · 버전 관리
-- =========================================================

CREATE TABLE content_blocks (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope             block_scope NOT NULL,
  block_type        block_type NOT NULL,
  owner_project_id  UUID REFERENCES projects(id) ON DELETE CASCADE,
  owner_section_id  UUID REFERENCES document_sections(id) ON DELETE CASCADE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (scope = 'SHARED' AND owner_project_id IS NOT NULL AND owner_section_id IS NULL) OR
    (scope = 'LOCAL'  AND owner_section_id IS NOT NULL AND owner_project_id IS NULL)
  )
);

CREATE TABLE content_block_revisions (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  block_id     UUID NOT NULL REFERENCES content_blocks(id) ON DELETE CASCADE,
  revision_no  INT NOT NULL,
  payload      JSONB NOT NULL, -- TEXT: {"markdown":...} / TABLE: {"rows":[...]} / IMAGE: {"file_ref":...} / DIAGRAM: {"prompt":...,"mermaid":...}
  author_id    UUID REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (block_id, revision_no)
);

CREATE TABLE section_block_bindings (
  section_id   UUID NOT NULL REFERENCES document_sections(id) ON DELETE CASCADE,
  block_id     UUID NOT NULL REFERENCES content_blocks(id) ON DELETE CASCADE,
  order_index  INT NOT NULL DEFAULT 0,
  PRIMARY KEY (section_id, block_id)
);

CREATE TABLE document_versions (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_document_id   UUID NOT NULL REFERENCES project_documents(id) ON DELETE CASCADE,
  version_no            TEXT NOT NULL, -- 'Ver 1.0'
  revision_date         DATE NOT NULL DEFAULT current_date,
  change_summary        TEXT,
  related_basis         TEXT, -- 관련 CR 등 근거
  status                document_version_status NOT NULL DEFAULT 'DRAFT',
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (project_document_id, version_no)
);
CREATE TRIGGER trg_document_versions_updated_at BEFORE UPDATE ON document_versions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE document_version_snapshots (
  document_version_id  UUID NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
  section_id            UUID NOT NULL REFERENCES document_sections(id) ON DELETE CASCADE,
  block_id              UUID NOT NULL REFERENCES content_blocks(id) ON DELETE CASCADE,
  block_revision_id     UUID NOT NULL REFERENCES content_block_revisions(id) ON DELETE CASCADE,
  order_index           INT NOT NULL DEFAULT 0,
  PRIMARY KEY (document_version_id, section_id, block_id)
);

-- 작성자/검토자/승인자 — 표지 서명란과 동일하게 소속·부서·직책·성명을 직접 기입하며, 역할별 인원수는
-- 고정하지 않는다(예: 검토자 3명, 승인자 2명도 가능). 서명 자체는 signed_date만 채우면 된다(누가 서명했는지는
-- 이 행 자체가 "누구"이므로 별도 사용자 계정과 무관 — 종이 서명란과 동일한 개념).
CREATE TABLE document_version_signers (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_version_id   UUID NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
  role                  signer_role NOT NULL,
  order_index           INT NOT NULL DEFAULT 0, -- 같은 역할 내 여러 명일 때 표시 순서(검토자1, 검토자2...)
  org                   TEXT,
  dept                  TEXT,
  title                 TEXT,
  name                  TEXT NOT NULL,
  signed_date           DATE, -- NULL = 미서명
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_document_version_signers_version ON document_version_signers(document_version_id);

-- =========================================================
-- D. 형상관리 · 형상변경(CR)
-- =========================================================

CREATE TABLE baselines (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id      UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  baseline_type   baseline_type NOT NULL,
  approved_date   DATE,
  approving_body  TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- 형상 기준선은 기록이다: 다시 설정하면 같은 종류의 다음 차수(seq)를 새로 만들고 예전 기록은 남긴다(services/configBaselines.ts).
  seq             INTEGER NOT NULL DEFAULT 1,
  milestone       TEXT, -- 설정한 검토회의(기능=SFR, 개발=CDR, 제품=없음)
  note            TEXT,
  created_by      UUID REFERENCES users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX uq_baselines_seq ON baselines(project_id, baseline_type, seq);

CREATE TABLE baseline_document_versions (
  baseline_id           UUID NOT NULL REFERENCES baselines(id) ON DELETE CASCADE,
  document_version_id   UUID NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
  PRIMARY KEY (baseline_id, document_version_id)
);

CREATE TABLE configuration_change_requests (
  cr_no             TEXT PRIMARY KEY, -- 'CR-2026-0923-001'
  project_id        UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  category          TEXT,
  request_date      DATE NOT NULL DEFAULT current_date,
  requesting_org_id UUID REFERENCES organizations(id),
  requester_id      UUID REFERENCES users(id),
  control_class     cr_control_class NOT NULL,
  priority          cr_priority NOT NULL DEFAULT 'NORMAL',
  title             TEXT NOT NULL,
  purpose           TEXT,
  reason            TEXT,
  status            cr_status NOT NULL DEFAULT 'REQUESTED',
  approver_id       UUID REFERENCES users(id),
  approved_date     DATE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER trg_cr_updated_at BEFORE UPDATE ON configuration_change_requests
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE change_detail_items (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cr_no               TEXT NOT NULL REFERENCES configuration_change_requests(cr_no) ON DELETE CASCADE,
  target_document_id  UUID NOT NULL REFERENCES project_documents(id) ON DELETE CASCADE,
  section_ref         TEXT,
  before_content      TEXT,
  after_content       TEXT
);

CREATE TABLE change_impact_analyses (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cr_no               TEXT NOT NULL REFERENCES configuration_change_requests(cr_no) ON DELETE CASCADE,
  analyst_id          UUID REFERENCES users(id),
  performance_impact  TEXT,
  cost_impact         TEXT,
  schedule_impact     TEXT,
  logistics_impact    TEXT,
  other_impact        TEXT,
  overall_opinion     TEXT,
  conclusion          TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE control_board_decisions (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cr_no          TEXT NOT NULL REFERENCES configuration_change_requests(cr_no) ON DELETE CASCADE,
  meeting_date   DATE,
  decision       board_decision NOT NULL,
  decision_note  TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE committee_opinions (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  decision_id  UUID NOT NULL REFERENCES control_board_decisions(id) ON DELETE CASCADE,
  member_id    UUID NOT NULL REFERENCES users(id),
  opinion      TEXT,
  signed       BOOLEAN NOT NULL DEFAULT false
);

-- 변경요청 상태 이력(요청 → 사전검토 → 승인/조건부/기각 → 반영). services/changeRequests.ts
CREATE TABLE change_request_events (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cr_no        TEXT NOT NULL REFERENCES configuration_change_requests(cr_no) ON DELETE CASCADE,
  from_status  TEXT,
  to_status    TEXT NOT NULL,
  comment      TEXT,
  actor_id     UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_change_request_events_cr ON change_request_events(cr_no, created_at);

-- 문서 버전의 근거가 된 변경요청(버전 하나가 여럿을 근거로 들 수 있다)
CREATE TABLE document_version_change_requests (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_version_id  UUID NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
  cr_no                TEXT NOT NULL REFERENCES configuration_change_requests(cr_no) ON DELETE CASCADE,
  UNIQUE (document_version_id, cr_no)
);
CREATE INDEX idx_dv_change_requests_cr ON document_version_change_requests(cr_no);

-- =========================================================
-- E. 추적성 (요구사항 · 설계 · 시험)
-- =========================================================

CREATE TABLE requirement_items (
  id                     TEXT PRIMARY KEY, -- 'R-AAA-SFR-001'
  project_id             UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  category               requirement_category NOT NULL,
  description            TEXT,
  parent_requirement_id  TEXT REFERENCES requirement_items(id) ON DELETE SET NULL,
  -- NULL이면 이 요구사항 자체가 최상위(체계) 요구사항, 값이 있으면 그 상위 요구사항의 하위(CSCI) 요구사항.
  device_id   TEXT REFERENCES devices(id) ON DELETE SET NULL, -- 담당 CSCI(선택)
  software_unit_id UUID REFERENCES software_units(id) ON DELETE SET NULL, -- 담당 CSC/CSU(선택)
  title            TEXT, -- 요구사항 제목(SRS 표의 [제목]). 본문은 description
  source           TEXT, -- 출처
  subcategory      TEXT, -- 세부 구분(SRS의 절을 정한다, services/requirementSections.ts)
  design_overview  TEXT, -- 설계 결정사항: 구현 개요(SDD 2.7.x)
  design_decisions TEXT, -- 설계 결정사항: 한 줄에 한 항목
  source_ref       TEXT, -- 출처의 항목 번호(제안요청서·ROC 등의 조항)
  verification_methods TEXT, -- 검증 방법(만족여부 판단 방법) 코드 목록 'DEMO,TEST,ANALYSIS,INSPECTION'(services/verification.ts)
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 상위 요구사항(여러 개). requirement_items.parent_requirement_id는 첫 상위 요구사항으로 맞춰 둔다(services/requirementParents.ts).
CREATE TABLE requirement_parents (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requirement_id         TEXT NOT NULL REFERENCES requirement_items(id) ON DELETE CASCADE,
  parent_requirement_id  TEXT NOT NULL REFERENCES requirement_items(id) ON DELETE CASCADE,
  UNIQUE (requirement_id, parent_requirement_id)
);

-- 요구사항 기준선(검토회의 시점의 요구사항·시험·연결 스냅숏). 기록이므로 지우지 않는다(services/requirementBaselines.ts).
CREATE TABLE requirement_baselines (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  milestone   TEXT NOT NULL CHECK (milestone IN ('SRR','SFR','SSR','PDR','CDR','TRR')),
  name        TEXT NOT NULL,
  note        TEXT,
  snapshot    JSONB NOT NULL,
  requirement_count INTEGER NOT NULL DEFAULT 0, -- 스냅숏의 요구사항 수(목록에서 스냅숏을 읽지 않으려고)
  test_count  INTEGER NOT NULL DEFAULT 0,
  created_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_requirement_baselines_project ON requirement_baselines(project_id, created_at);

-- Use Case(등록·요구사항 연결·목록). 식별자(code)는 프로젝트 안에서만 유일하다(routes/useCases.ts).
CREATE TABLE use_cases (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  code        TEXT NOT NULL, -- 'UC-AAA-SFR-001'
  name        TEXT,
  category    requirement_category,
  device_id   TEXT REFERENCES devices(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (project_id, code)
);
CREATE TABLE requirement_use_cases (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requirement_id  TEXT NOT NULL REFERENCES requirement_items(id) ON DELETE CASCADE,
  use_case_id     UUID NOT NULL REFERENCES use_cases(id) ON DELETE CASCADE,
  UNIQUE (requirement_id, use_case_id)
);

CREATE TABLE design_items (
  id          TEXT PRIMARY KEY, -- 'D-AAA-...'
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  type        design_item_type NOT NULL,
  description TEXT,
  category    requirement_category, -- 기능구분(식별자에 들어간다)
  device_id   TEXT REFERENCES devices(id) ON DELETE SET NULL, -- 담당 CSCI(선택)
  software_unit_id UUID REFERENCES software_units(id) ON DELETE SET NULL, -- 담당 CSC/CSU(선택)
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE test_cases (
  id          TEXT PRIMARY KEY, -- 'T-AAA-...'
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  status      test_case_status NOT NULL DEFAULT 'NOT_STARTED',
  description TEXT,
  category    requirement_category, -- 기능구분(식별자에 들어간다)
  device_id   TEXT REFERENCES devices(id) ON DELETE SET NULL, -- 담당 CSCI(선택)
  software_unit_id UUID REFERENCES software_units(id) ON DELETE SET NULL, -- 담당 CSC/CSU(선택)
  purpose        TEXT, -- 개요 및 목적. 시험명은 description
  assumptions    TEXT, -- 가정 및 제약사항
  problems       TEXT, -- 직면한 문제점
  test_date      TEXT, -- 시험일시(적은 그대로)
  test_place     TEXT,
  tester         TEXT,
  witness        TEXT,
  result_summary TEXT, -- 시험결과 요약
  test_spec      JSONB, -- 고정 표(선행 조건·입력자료·예상 결과·평가 기준)와 시험 절차(services/testSpec.ts)
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE traceability_links (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requirement_id    TEXT NOT NULL REFERENCES requirement_items(id) ON DELETE CASCADE,
  design_id         TEXT REFERENCES design_items(id) ON DELETE SET NULL,
  test_id           TEXT REFERENCES test_cases(id) ON DELETE SET NULL,
  device_id         TEXT REFERENCES devices(id) ON DELETE SET NULL,
  software_unit_id  UUID REFERENCES software_units(id) ON DELETE SET NULL, -- CSU(또는 CSC) 단위까지의 추적
  source_file_id    UUID REFERENCES artifact_files(id) ON DELETE SET NULL,
  UNIQUE (requirement_id, design_id, test_id, device_id, software_unit_id, source_file_id)
);

-- =========================================================
-- G. 검토 · 승인
-- =========================================================

-- entity_id는 다형 참조(document_versions.id 또는 configuration_change_requests.cr_no)라
-- 일반 FK를 걸 수 없다. 애플리케이션 레벨에서 entity_type에 따라 무결성을 보장한다.
CREATE TABLE review_workflow_states (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type      review_entity_type NOT NULL,
  entity_id        TEXT NOT NULL,
  state            review_state NOT NULL,
  transitioned_by  UUID REFERENCES users(id),
  transitioned_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  comment          TEXT
);
CREATE INDEX idx_review_workflow_entity ON review_workflow_states(entity_type, entity_id);

-- =========================================================
-- 조회 성능을 위한 인덱스
-- =========================================================

CREATE INDEX idx_project_documents_project ON project_documents(project_id);
CREATE INDEX idx_document_sections_project_document ON document_sections(project_document_id);
CREATE INDEX idx_content_blocks_owner_project ON content_blocks(owner_project_id);
CREATE INDEX idx_content_blocks_owner_section ON content_blocks(owner_section_id);
CREATE INDEX idx_content_block_revisions_block ON content_block_revisions(block_id);
CREATE INDEX idx_document_versions_project_document ON document_versions(project_document_id);
CREATE INDEX idx_configuration_change_requests_project ON configuration_change_requests(project_id);
CREATE INDEX idx_requirement_items_project ON requirement_items(project_id);
CREATE INDEX idx_design_items_project ON design_items(project_id);
CREATE INDEX idx_test_cases_project ON test_cases(project_id);
CREATE INDEX idx_traceability_links_requirement ON traceability_links(requirement_id);
CREATE INDEX idx_traceability_links_design ON traceability_links(design_id);
CREATE INDEX idx_traceability_links_test ON traceability_links(test_id);
CREATE INDEX idx_devices_project ON devices(project_id);


-- =========================================================
-- 접근 통제 · 감사 로그 (migrations/004_access_control.postgres.sql과 같다)
-- =========================================================
-- 프로젝트 참여자: 참여자만 프로젝트를 볼 수 있다(전체 관리자는 예외). role이 있으면 이 프로젝트 안에서는 그 역할로 동작한다.
CREATE TABLE project_members (
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       user_role,                 -- NULL이면 사용자의 기본 역할
  is_owner   BOOLEAN NOT NULL DEFAULT false, -- 참여자 관리·프로젝트 삭제 권한
  added_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, user_id)
);

-- 프로젝트 일정: 작업(기간)과 주요 마일스톤 회의(날짜). SDP 6장 간트·일정표의 원천.
CREATE TABLE project_schedule_items (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('TASK','MILESTONE')),
  group_name TEXT,
  name       TEXT NOT NULL,
  start_date TEXT NOT NULL CHECK (start_date ~ '^\d{4}-\d{2}-\d{2}$'),
  end_date   TEXT CHECK (end_date IS NULL OR end_date ~ '^\d{4}-\d{2}-\d{2}$'),
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_schedule_items_project ON project_schedule_items(project_id, sort_order);

-- 감사 로그: 누가 언제 무엇을 했는지(로그인, 확정, 승인, 권한 변경 등). 비밀번호 같은 비밀은 남기지 않는다.

-- 프로젝트 이전(내보내기·가져오기·병합): 다른 설치에서 가져온 행의 "처음 만든 곳의 id". project 행은 프로젝트 계보 id.
CREATE TABLE entity_origins (
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  local_id    TEXT NOT NULL,
  origin_id   TEXT NOT NULL,
  PRIMARY KEY (project_id, entity_type, local_id)
);
CREATE UNIQUE INDEX entity_origins_origin_uq ON entity_origins (project_id, entity_type, origin_id);

CREATE TABLE audit_logs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_id    UUID,            -- FK 없음: 사용자·프로젝트가 지워져도 기록은 남는다
  actor_name  TEXT,
  actor_role  TEXT,
  action      TEXT NOT NULL,
  target_type TEXT,
  target_id   TEXT,
  project_id  UUID,
  detail      JSONB,
  ip          TEXT
);
CREATE INDEX audit_logs_at_idx ON audit_logs (at DESC);
CREATE INDEX audit_logs_project_idx ON audit_logs (project_id, at DESC);
