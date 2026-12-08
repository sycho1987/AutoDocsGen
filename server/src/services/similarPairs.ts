import type { Passage } from "./documentText";
import { bigrams, numbers, squash } from "./textTools";

// 문서 간 모순 찾기가 견줄 문장 쌍 고르기(AI 없이). 글이 많으면 오래 걸려 읽기 스레드에서 돈다(readerThread.ts).

export interface Sentence {
  passage: Passage;
  text: string;
  grams: Set<string>;
}
export const MAX_PAIRS = 48;

// 수치는 빼고 견준다(수치만 다른 문장을 같은 대상으로 본다)
const gramsOf = (s: string) => bigrams(s.replace(/\p{N}/gu, ""));

/** 서로 다른 문서에서 같은 대상을 말하는 듯한(글자가 많이 겹치는) 문장 쌍. 똑같은 문장은 뺀다. 수치가 다른 쌍을 앞에 둔다. */
export function similarPairs(list: Passage[], max = MAX_PAIRS): { pairs: [Sentence, Sentence][]; skipped: number } {
  const seen = new Set<string>();
  const sentences: Sentence[] = [];
  for (const passage of list) {
    for (const raw of passage.text.split(/\n|(?<=다\.)\s+/)) {
      const text = squash(raw.replace(/^[\s\-*○·#|]+/, ""));
      const key = `${passage.documentId}:${text}`;
      if (text.length < 12 || text.length > 400 || seen.has(key)) continue;
      seen.add(key);
      const grams = gramsOf(text);
      if (grams.size >= 8) sentences.push({ passage, text, grams });
    }
  }
  const index = new Map<string, number[]>();
  sentences.forEach((s, i) => s.grams.forEach((g) => void (index.get(g) ?? index.set(g, []).get(g)!).push(i)));
  // 앞에 둘 max쌍만 들고 있고 나머지는 수만 센다(비슷한 문장이 많으면 쌍이 수십만 개가 된다).
  let best: { pair: [Sentence, Sentence]; score: number }[] = [];
  let count = 0;
  const trim = () => void (best = best.sort((a, b) => b.score - a.score).slice(0, max));
  const ids = new Map<string, number>(); // 같은 글은 같은 번호
  const idOf = sentences.map((s) => ids.get(s.text) ?? ids.set(s.text, ids.size).get(s.text)!);
  const pairKeys = new Set<string>();
  sentences.forEach((s, i) => {
    const shared = new Map<number, number>();
    for (const g of s.grams) {
      const at = index.get(g)!;
      if (at.length > 400) continue; // 너무 흔한 글자는 세지 않는다
      for (const j of at) if (j > i) shared.set(j, (shared.get(j) ?? 0) + 1);
    }
    for (const [j, n] of shared) {
      const t = sentences[j];
      if (t.passage.documentId === s.passage.documentId || t.text === s.text) continue;
      const overlap = n / Math.min(s.grams.size, t.grams.size);
      const key = idOf[i] < idOf[j] ? `${idOf[i]}:${idOf[j]}` : `${idOf[j]}:${idOf[i]}`;
      if (overlap < 0.5 || pairKeys.has(key)) continue;
      pairKeys.add(key);
      count++;
      const [x, y] = [numbers(s.text).join(), numbers(t.text).join()];
      best.push({ pair: [s, t], score: overlap + (x && y && x !== y ? 1 : 0) });
      if (best.length >= max + 1000) trim();
    }
  });
  trim();
  return { pairs: best.map((f) => f.pair), skipped: count - best.length };
}
