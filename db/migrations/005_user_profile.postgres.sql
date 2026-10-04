-- 사용자 프로필: 서명란(작성자·검토자·승인자)에 필요한 소속·부서·직책/직급. 여러 번 실행해도 안전하다.
--   psql -h localhost -U autodocsgen -d autodocsgen -f db/migrations/005_user_profile.postgres.sql
ALTER TABLE users ADD COLUMN IF NOT EXISTS affiliation TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS department TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS job_title TEXT;
