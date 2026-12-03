-- 적용 규정(매뉴얼 판)별 서식(2026-12-02 사용자 결정: 프로젝트를 만들 때 2024-6호 또는 2022-6호를 고르고 바꾸지 않는다).
--   cd server && npm run migrate   (한 트랜잭션으로 적용하고 schema_migrations에 적는다, 적용 전에 백업)
--   이어서 cd server && npm run seed   (2022-6호 서식의 절 템플릿과 STP·STR 문서 종류를 넣는다)
-- 절 템플릿은 규정마다 따로 둔다: 같은 문서·장절번호라도 규정이 다르면 다른 절이다(예: 2022 SRS 3장 요구사항, 2024 SRS 2장 요구사항).
-- 기존 행은 모두 2024-6호 서식이다. projects.manual_version은 이미 있다(기본 '2024-12-26').
-- 여러 번 실행해도 안전하다.
ALTER TABLE section_templates ADD COLUMN IF NOT EXISTS manual_version TEXT NOT NULL DEFAULT '2024-12-26';
ALTER TABLE section_templates DROP CONSTRAINT IF EXISTS section_templates_document_type_code_chapter_no_key;
CREATE UNIQUE INDEX IF NOT EXISTS section_templates_version_chapter_uq ON section_templates (manual_version, document_type_code, chapter_no);
