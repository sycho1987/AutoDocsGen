-- 분류체계 식별자(부록 8) 표를 지운다(2026-11-27 사용자 결정: 도구에서 관리하지 않는다).
--   cd server && npm run migrate   (한 트랜잭션으로 적용하고 schema_migrations에 적는다, 적용 전에 백업)
-- 화면 없이 API만 있던 표다. 양식의 절(SDP 4.2.2.3, SDD 부록 B, SPS 부록 A·B)은 그대로 두고 문서에 직접 쓴다.
-- 여러 번 실행해도 안전하다.
DROP TABLE IF EXISTS classification_identifiers;
