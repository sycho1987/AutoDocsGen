-- 형상통제 정비(형상관리 2단계). 여러 번 실행해도 안전하다.
--   psql -h localhost -U autodocsgen -d autodocsgen -f db/migrations/014_config_control.postgres.sql
-- 형상 기준선을 고치지 않는 기록으로: 같은 종류를 다시 설정하면 다음 차수(seq)를 만든다(services/configBaselines.ts).
ALTER TABLE baselines DROP CONSTRAINT IF EXISTS baselines_project_id_baseline_type_key;
ALTER TABLE baselines ADD COLUMN IF NOT EXISTS seq INTEGER NOT NULL DEFAULT 1;
ALTER TABLE baselines ADD COLUMN IF NOT EXISTS milestone TEXT;
ALTER TABLE baselines ADD COLUMN IF NOT EXISTS note TEXT;
ALTER TABLE baselines ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES users(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_baselines_seq ON baselines(project_id, baseline_type, seq);

-- 변경요청 상태 이력(services/changeRequests.ts). 예전에는 문서용 결재 흐름(review_workflow_states)에 CR을 넣었다.
CREATE TABLE IF NOT EXISTS change_request_events (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cr_no        TEXT NOT NULL REFERENCES configuration_change_requests(cr_no) ON DELETE CASCADE,
  from_status  TEXT,
  to_status    TEXT NOT NULL,
  comment      TEXT,
  actor_id     UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_change_request_events_cr ON change_request_events(cr_no, created_at);

-- 문서 버전의 근거가 된 변경요청
CREATE TABLE IF NOT EXISTS document_version_change_requests (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_version_id  UUID NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
  cr_no                TEXT NOT NULL REFERENCES configuration_change_requests(cr_no) ON DELETE CASCADE,
  UNIQUE (document_version_id, cr_no)
);
CREATE INDEX IF NOT EXISTS idx_dv_change_requests_cr ON document_version_change_requests(cr_no);

-- CR을 문서용 결재 흐름(review_workflow_states, entity_type='CR')에 넣던 예전 기록은 더 읽지 않는다(지우지는 않는다).
