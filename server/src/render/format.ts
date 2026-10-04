export function escapeHtml(s: string): string {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function fmtDate(d: unknown): string {
  if (d instanceof Date) return d.toISOString().slice(0, 10).replace(/-/g, ".");
  if (typeof d === "string") return d.slice(0, 10).replace(/-/g, ".");
  return "";
}

// "Ver 1.0" -> "v1.0" (별첨1-2 머리말 표기), "V1.0" (제·개정 이력서 표기)
export const shortVersion = (versionNo: string, prefix: "v" | "V") => String(versionNo).replace(/^ver\s*/i, prefix);

// "3.4.1" -> 3 (장절번호의 단계)
export function levelOf(chapterNo: string): number {
  return chapterNo.split(".").length;
}

// 목차·본문 CSS 클래스(lv1~lv5)용
export const levelClass = (chapterNo: string) => `lv${Math.min(levelOf(chapterNo), 5)}`;

export const topLevelOf = (chapterNo: string) => chapterNo.split(".")[0];
