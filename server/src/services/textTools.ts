// 글을 다루는 작은 함수. 읽기 스레드(readerTasks.ts)도 쓰므로 DB나 HTTP 모듈을 부르지 않는다.

export const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
export const squash = (s: string) => s.replace(/\s+/g, " ").trim();
export const numbers = (s: string): string[] => s.match(/\d+(?:[.,]\d+)*/g) ?? [];

/** 글자와 숫자만 남겨 두 글자씩 자른 것(글이 얼마나 겹치는지 볼 때) */
export function bigrams(s: string): Set<string> {
  const t = [...s.replace(/[^\p{L}\p{N}]/gu, "")];
  return new Set(t.slice(1).map((c, i) => t[i] + c));
}
