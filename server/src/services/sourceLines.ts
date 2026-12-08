// 읽은 원문을 조항이 붙은 문장으로 나누는 규칙. 올린 글이 이상해도 서버가 멈추지 않게 읽기 스레드에서 돈다(readerThread.ts).

export interface SourceLine {
  text: string;
  /** 이 문장이 속한 조항 번호(원문의 번호 그대로, 모르면 빈 글자) */
  clause: string;
}

// 번호는 두 자리까지만 본다(2007.12.28 같은 날짜를 조항으로 읽지 않게).
const HEADING = /^(제\s*\d+\s*[장절조]|\d{1,2}(?:\.\d{1,2})+\.?(?=\s|$)|\d{1,2}\.?(?=\s))/;
const DOTTED = /^\d{1,2}(?:\.\d{1,2})+\.?(?=\s|$)/;
const ITEM = /^(\(?\d+\)|\d+\.|\(?[가-하][.)]|[①-⑳])(?=\s|[가-힣A-Za-z])/;
const BULLET = /^[○●◦•▪■□◆◇▶※*-]\s*/;
/** 문장 앞의 항목 번호·글머리표를 뺀다(번호는 조항에 남는다) */
export const withoutMarker = (s: string) => s.replace(ITEM, "").replace(BULLET, "").replace(DOTTED, "").trim();
const isSentenceEnd = (s: string) => /[.。!?:;]$/.test(s.trim()) || /(함|것|음|됨|임)$/.test(s.trim());
/** 번호가 붙은 제목인지(짧고 문장으로 끝나지 않는다) */
const isHeading = (s: string) => HEADING.test(s) && s.length <= 50 && !isSentenceEnd(s.replace(/^[\d.]+/, ""));

/** 쪽마다 되풀이되는 머리말·꼬리말과 목차 줄, 쪽번호를 뺀다. */
function bodyLines(pages: string[]): string[][] {
  const key = (l: string) => l.replace(/\d+/g, "0").replace(/\s+/g, "");
  const seen = new Map<string, number>();
  for (const p of pages) for (const k of new Set(p.split("\n").map(key))) if (k) seen.set(k, (seen.get(k) ?? 0) + 1);
  const repeated = (l: string) => pages.length >= 4 && (seen.get(key(l)) ?? 0) >= Math.max(4, pages.length * 0.5);
  // 줄의 끝만 본다(아주 긴 줄에서 정규식이 오래 걸리지 않게).
  const toc = (l: string) => /(\t|\.{4,}|…{2,}|·{4,})\s*[\dx]+$/.test(l.slice(-200));
  const pageNo = (l: string) => l.length <= 20 && /^-?\s*\d+\s*-?$/.test(l);
  return pages.map((p) => p.split(/\r?\n/).filter((l) => !repeated(l) && !toc(l.trimEnd()) && !pageNo(l.trim())));
}

/** 줄바꿈으로 끊긴 문단을 잇고, 문장마다 나눈다. glue는 끊긴 줄을 이을 때 넣을 글자(한글은 줄 끝의 빈칸이 남아 있어 넣지 않는다). */
export function toLines(pages: string[], glue: "" | " "): SourceLine[] {
  const paragraphs: string[] = [];
  let open = false; // 앞 줄이 문단 가운데서 끊겼는지
  for (const page of bodyLines(pages))
    for (const raw of page) {
      const t = raw.trim();
      if (!t) continue; // 쪽이 바뀌며 생긴 빈 줄 때문에 문단을 끊지는 않는다
      const starts = HEADING.test(t) && isHeading(t) || DOTTED.test(t) || ITEM.test(t) || BULLET.test(t);
      if (open && !starts) paragraphs[paragraphs.length - 1] += glue + raw.trimStart();
      else paragraphs.push(raw.trimStart());
      // 한 줄을 거의 채우고 문장이 끝나지 않았으면 다음 줄로 이어진다고 본다(표의 짧은 칸·제목은 잇지 않는다).
      open = t.length >= 25 && !isSentenceEnd(t) && !isHeading(t);
    }
  const out: SourceLine[] = [];
  let major = "";
  for (const raw of paragraphs) {
    const p = raw.replace(/[\s\u0000-\u001f]+/g, " ").trim(); // PDF의 공백이 제어 문자로 읽히는 글꼴이 있다
    let item = "";
    const dotted = DOTTED.exec(p) ?? (isHeading(p) ? HEADING.exec(p) : null);
    if (dotted) major = dotted[0].replace(/\s+/g, "").replace(/\.$/, "");
    else item = ITEM.exec(p)?.[0] ?? "";
    const clause = [major, item].filter(Boolean).join(" ");
    for (const s of p.split(/(?<=[다함음것]\.)\s+/)) if (/[\p{L}]/u.test(s)) out.push({ text: s.slice(0, 1500), clause });
  }
  return out;
}
