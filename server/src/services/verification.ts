// 요구사항의 검증 방법(만족여부 판단 방법).
// 기술문서 작성서식 [표준서식-1] SSRS 4장 "요구사항 만족여부 판단 방법": "시험평가시 '3장 각 요구사항'에 대한 만족여부 판단 방법(데모, 시험, 분석, 검사 등) 기술".
// 이름과 순서는 그 원문을 따른다. 요구사항 하나에 여러 방법을 둘 수 있고, 열에는 코드를 쉼표로 이어 저장한다(requirement_items.verification_methods).

export const VERIFICATION_METHODS = [
  { code: "DEMO", label: "데모" },
  { code: "TEST", label: "시험" },
  { code: "ANALYSIS", label: "분석" },
  { code: "INSPECTION", label: "검사" },
] as const;

export type VerificationCode = (typeof VERIFICATION_METHODS)[number]["code"];
export const VERIFICATION_CODES = VERIFICATION_METHODS.map((m) => m.code) as [VerificationCode, ...VerificationCode[]];

const byCode = new Map<string, VerificationCode>(VERIFICATION_METHODS.map((m) => [m.code, m.code]));
const byLabel = new Map<string, VerificationCode>(VERIFICATION_METHODS.map((m) => [m.label, m.code]));

/** 저장된 값(또는 사람이 적은 코드·이름 목록)을 코드 목록으로. 모르는 값은 버리고 원문 순서로 정렬한다. */
export function parseMethods(text: string | null | undefined): VerificationCode[] {
  const found = new Set<VerificationCode>();
  for (const part of String(text ?? "").split(/[,\n;/·]/)) {
    const t = part.trim();
    const code = byCode.get(t.toUpperCase()) ?? byLabel.get(t);
    if (code) found.add(code);
  }
  return VERIFICATION_CODES.filter((c) => found.has(c));
}

/** 알 수 없는 이름을 돌려준다(엑셀에서 읽을 때 알리기 위해). */
export function unknownMethods(text: string): string[] {
  return text.split(/[,\n;/·]/).map((t) => t.trim()).filter((t) => t && !byCode.has(t.toUpperCase()) && !byLabel.has(t));
}

/** 코드 목록을 저장할 값으로(없으면 NULL). */
export function storeMethods(codes: readonly string[] | null | undefined): string | null {
  const list = parseMethods((codes ?? []).join(","));
  return list.length ? list.join(",") : null;
}

/** 사람이 읽는 이름("시험, 분석"). */
export function methodLabels(text: string | null | undefined): string {
  const label = new Map(VERIFICATION_METHODS.map((m) => [m.code, m.label]));
  return parseMethods(text).map((c) => label.get(c)!).join(", ");
}
