import { pool } from "../db";

// 사용자가 기능마다 켜고 끄는 AI 기능. 처음에는 모두 꺼져 있다(users.ai_features). 관리자의 전체 끄기(llm_settings.ai_enabled)가 우선한다.
export const AI_FEATURES = [
  "diagram", // 도식 초안
  "section-draft", // 절 본문 초안
  "section-check", // 절 내용 점검
  "requirement-quality", // 요구사항 문장·분류 검토
  "requirement-trace", // 추적 후보 찾기
  "change-impact", // 요구사항 변경의 영향
  "change-summary", // 제개정 변경 요약 초안
  "review-questions", // 검토회의 예상 질문·요약
  "consistency", // 문서 간 모순 찾기
  "test-draft", // 시험 명세 초안
  "requirement-extract", // 원문에서 요구사항 뽑기
  "requirement-derive", // 체계 요구사항에서 SW 요구사항 도출
  "hwp-headers", // 한글 가져오기: 모르는 표의 머리글 맞추기
  "function-desc", // 소스 코드의 함수·변수 설명
  "ask-docs", // 문서에 묻기
  "caption-draft", // 표·도식 캡션
  "reason-draft", // 제외·해당없음 사유
  "glossary-draft", // 용어 설명
] as const;
export type AiFeature = (typeof AI_FEATURES)[number];

export async function loadAiFeatures(userId: string): Promise<AiFeature[]> {
  const raw = ((await pool.query(`SELECT ai_features AS f FROM users WHERE id = $1`, [userId])).rows[0]?.f ?? "") as string;
  const on = new Set(raw.split(","));
  return AI_FEATURES.filter((f) => on.has(f));
}

export async function setAiFeature(userId: string, feature: AiFeature, enabled: boolean): Promise<AiFeature[]> {
  const on = new Set<AiFeature>(await loadAiFeatures(userId));
  if (enabled) on.add(feature);
  else on.delete(feature);
  const next = AI_FEATURES.filter((f) => on.has(f));
  await pool.query(`UPDATE users SET ai_features = $1 WHERE id = $2`, [next.join(",") || null, userId]);
  return next;
}
