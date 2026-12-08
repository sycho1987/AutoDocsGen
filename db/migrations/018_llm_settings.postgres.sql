-- LLM 연결 설정(OpenAI 호환 주소·API 키·모델, 2026-12-08 사용자 요청: 화면에서 정한다).
--   cd server && npm run migrate   (한 트랜잭션으로 적용하고 schema_migrations에 적는다, 적용 전에 백업)
-- 서버 전체에 하나(id = 1)이고, 행이나 주소가 없으면 환경 변수의 로컬 Ollama를 쓴다. API 키는 암호화해 넣는다(services/llmSettings.ts).
-- 여러 번 실행해도 안전하다.
CREATE TABLE IF NOT EXISTS llm_settings (
  id           INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  base_url     TEXT,
  model        TEXT,
  api_key_enc  TEXT,
  allow_remote BOOLEAN NOT NULL DEFAULT false,
  ai_enabled   BOOLEAN NOT NULL DEFAULT true,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
