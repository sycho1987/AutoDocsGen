-- 프로젝트 이전(내보내기·가져오기·병합)용 출처 식별자. 여러 번 실행해도 안전하다.
--   psql -h localhost -U autodocsgen -d autodocsgen -f db/migrations/009_entity_origins.postgres.sql
-- 다른 설치에서 가져온 행의 "처음 만든 곳의 id"를 기억해 두면, 같은 프로젝트를 다시 가져올 때 같은 행을 알아본다.
-- project 행의 origin_id는 프로젝트 계보 id(같은 프로젝트에서 나온 사본인지 판별한다).
CREATE TABLE IF NOT EXISTS entity_origins (
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  local_id    TEXT NOT NULL,
  origin_id   TEXT NOT NULL,
  PRIMARY KEY (project_id, entity_type, local_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS entity_origins_origin_uq ON entity_origins (project_id, entity_type, origin_id);
