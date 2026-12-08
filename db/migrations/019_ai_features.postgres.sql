-- 사용자가 켠 AI 기능(2026-12-08 사용자 결정: 기능마다 켜고 끄며 처음에는 모두 꺼짐).
--   cd server && npm run migrate   (한 트랜잭션으로 적용하고 schema_migrations에 적는다, 적용 전에 백업)
-- 값은 기능 이름을 쉼표로 이은 것(services/aiFeatures.ts), NULL이면 모두 꺼짐. 여러 번 실행해도 안전하다.
ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_features TEXT;
