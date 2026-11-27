-- 분류체계 식별자(부록 8) 표를 지운다(2026-11-27 사용자 결정: 도구에서 관리하지 않는다).
--   psql -h localhost -U autodocsgen -d autodocsgen -f db/migrations/016_remove_classification.postgres.sql
-- 화면 없이 API만 있던 표다. 양식의 절(SDP 4.2.2.3, SDD 부록 B, SPS 부록 A·B)은 그대로 두고 문서에 직접 쓴다.
-- 여러 번 실행해도 안전하다. 자료가 있으면 지워지니 먼저 백업한다.
DROP TABLE IF EXISTS classification_identifiers;
