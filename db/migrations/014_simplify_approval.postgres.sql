-- 승인 절차·형상관리 제거와 문서별 작성자·검토자·승인자(2026-11-26 사용자 결정: 문서 작성 도구의 단순성).
--   psql -h localhost -U autodocsgen -d autodocsgen -f db/migrations/014_simplify_approval.postgres.sql
-- 지우는 것: 형상 기준선·변경요청·심의 표 전부, 문서 결재 흐름(review_workflow_states), 버전 승인 상태, 서명일.
-- 바꾸는 것: 문서 상태(검토중·승인·기준선 → 작성 중), 역할(승인자·위원·요청자 → 검토자 = 보기 전용).
-- 여러 번 실행해도 안전하다. 지운 자료는 되돌릴 수 없으니 먼저 백업한다. 한 트랜잭션으로 실행한다.
-- 형상관리 표 일부를 관리자 계정이 만들었으면 관리자로 실행하고, 새 표의 소유자를 앱 계정으로 바꾼다(ALTER TABLE document_signers OWNER TO autodocsgen).
BEGIN;

-- 문서마다 작성자·검토자·승인자 명단(버전을 확정하면 그 버전에 복사해 고정한다)
CREATE TABLE IF NOT EXISTS document_signers (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_document_id   UUID NOT NULL REFERENCES project_documents(id) ON DELETE CASCADE,
  role                  signer_role NOT NULL,
  order_index           INT NOT NULL DEFAULT 0,
  org                   TEXT,
  dept                  TEXT,
  title                 TEXT,
  name                  TEXT NOT NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_document_signers_document ON document_signers(project_document_id);
-- 지금 명단은 각 문서의 최신 확정 버전 명단에서 가져온다(문서에 명단이 아직 없을 때만).
INSERT INTO document_signers (project_document_id, role, order_index, org, dept, title, name)
SELECT dv.project_document_id, s.role, s.order_index, s.org, s.dept, s.title, s.name
  FROM document_version_signers s
  JOIN document_versions dv ON dv.id = s.document_version_id
 WHERE dv.id = (SELECT x.id FROM document_versions x WHERE x.project_document_id = dv.project_document_id ORDER BY x.created_at DESC LIMIT 1)
   AND NOT EXISTS (SELECT 1 FROM document_signers ds WHERE ds.project_document_id = dv.project_document_id);

ALTER TABLE document_version_signers DROP COLUMN IF EXISTS signed_date;
ALTER TABLE document_versions DROP COLUMN IF EXISTS status;

UPDATE project_documents SET status = 'DRAFTING' WHERE status IN ('REVIEW','APPROVED','BASELINED');
UPDATE users SET role = 'REVIEWER' WHERE role IN ('APPROVER','COMMITTEE_MEMBER','REQUESTER');
UPDATE project_members SET role = 'REVIEWER' WHERE role IN ('APPROVER','COMMITTEE_MEMBER','REQUESTER');

DROP TABLE IF EXISTS review_workflow_states;
DROP TABLE IF EXISTS change_review_opinions;
DROP TABLE IF EXISTS board_meeting_attendees;
DROP TABLE IF EXISTS document_version_change_requests;
DROP TABLE IF EXISTS change_request_events;
DROP TABLE IF EXISTS committee_opinions;
DROP TABLE IF EXISTS control_board_decisions;
DROP TABLE IF EXISTS control_board_meetings;
DROP TABLE IF EXISTS change_impact_analyses;
DROP TABLE IF EXISTS change_detail_items;
DROP TABLE IF EXISTS configuration_change_requests;
DROP TABLE IF EXISTS baseline_document_versions;
DROP TABLE IF EXISTS baselines;
DROP TYPE IF EXISTS review_state;
DROP TYPE IF EXISTS review_entity_type;
DROP TYPE IF EXISTS board_decision;
DROP TYPE IF EXISTS cr_status;
DROP TYPE IF EXISTS cr_priority;
DROP TYPE IF EXISTS cr_control_class;
DROP TYPE IF EXISTS baseline_type;
DROP TYPE IF EXISTS document_version_status;

COMMIT;
