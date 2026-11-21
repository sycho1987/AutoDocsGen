/** "2026-11-20" → "2026.11.20"(화면·문서의 날짜 표기) */
export const dottedDate = (s: string) => s.replace(/-/g, ".");
