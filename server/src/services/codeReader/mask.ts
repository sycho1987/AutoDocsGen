// 소스 코드에서 주석·문자열·전처리 줄을 가리고 괄호의 짝을 구한다. 언어별 훑기(braces.ts·python.ts)가 함께 쓴다.

export type CodeLang = "c" | "cpp" | "cs" | "java" | "py";
export interface CodeItem {
  kind: "변수" | "함수";
  /** 형식(함수는 반환 형식). 없으면 "-" */
  type: string;
  /** 클래스 이름까지 붙인 이름. 함수는 ()로 끝난다 */
  name: string;
  /** 코드의 설명 주석(없으면 빈 글자) */
  comment: string;
  /** 선언과 본문의 앞부분(설명을 쓸 때 참고) */
  code: string;
  file: string;
}

/** 항목마다 남기는 코드의 최대 길이 */
export const MAX_CODE = 1500;
/** 이보다 긴 이름·형식은 사람이 쓴 선언이 아니라고 보고 넣지 않는다 */
export const MAX_NAME = 400;
export const MAX_TYPE = 900;
/** 파일 하나에서 모으는 항목 수 */
export const MAX_SCANNED = 20_000;

interface Comment { start: number; end: number; text: string }
export interface Masked { src: string; text: string; comments: Comment[]; pair: Int32Array }

const commentText = (raw: string) =>
  raw
    .replace(/^\/\*+!?|\*+\/$/g, "")
    .split("\n")
    .map((l) => l.replace(/^\s*(\/{2,}!?<?|\*+|#+)\s?/, "").replace(/<\/?(summary|remarks|para|returns|param)[^<>]*>/g, " ").replace(/^\s*[@\\](brief|fn|details?)\s*/, "").trim())
    .filter((l) => l && !/^[-=*_/#]+$/.test(l) && !/^[@\\](param|return|returns|throws|exception|see|author|date|since|version)\b/.test(l))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

/** 주석·문자열·전처리 줄을 같은 길이의 빈칸으로 바꾼다(줄바꿈은 둔다). 괄호의 짝도 함께 구한다. */
export function mask(src: string, lang: CodeLang): Masked {
  const out = src.split("");
  const comments: Comment[] = [];
  const n = src.length;
  const blank = (a: number, b: number) => {
    for (let i = a; i < b && i < n; i++) if (out[i] !== "\n") out[i] = " ";
  };
  const until = (token: string, from: number) => {
    const k = src.indexOf(token, from);
    return k < 0 ? n : k + token.length;
  };
  const quoted = (i: number, q: string) => {
    let j = i + 1;
    while (j < n && src[j] !== q && src[j] !== "\n") j += src[j] === "\\" ? 2 : 1;
    return Math.min(j + 1, n);
  };
  let i = 0;
  let lineStart = true;
  while (i < n) {
    const c = src[i];
    let end = 0;
    if (lang === "py") {
      if (c === "#") {
        end = until("\n", i) - (src.indexOf("\n", i) < 0 ? 0 : 1);
        comments.push({ start: i, end, text: src.slice(i, end) });
      } else if (src.startsWith('"""', i) || src.startsWith("'''", i)) end = until(src.slice(i, i + 3), i + 3);
      else if (c === '"' || c === "'") end = quoted(i, c);
    } else if (src.startsWith("//", i)) {
      end = until("\n", i) - (src.indexOf("\n", i) < 0 ? 0 : 1);
      comments.push({ start: i, end, text: src.slice(i, end) });
    } else if (src.startsWith("/*", i)) {
      end = until("*/", i + 2);
      comments.push({ start: i, end, text: src.slice(i, end) });
    } else if (c === "#" && lineStart && lang !== "java") {
      end = i;
      do end = until("\n", end);
      while (end < n && /\\\r?\n$/.test(src.slice(Math.max(0, end - 3), end)));
    } else if (src.startsWith('"""', i) && (lang === "java" || lang === "cs")) end = until('"""', i + 3);
    else if (c === '"' && lang === "cs" && (src[i - 1] === "@" || (src[i - 1] === "$" && src[i - 2] === "@"))) {
      end = i + 1;
      while (end < n && !(src[end] === '"' && src[end + 1] !== '"')) end += src[end] === '"' ? 2 : 1;
      end++;
    } else if (c === '"' && lang === "cpp" && src[i - 1] === "R") {
      const at = src.slice(i, i + 21).indexOf("(");
      const open = i + at;
      end = at < 0 ? quoted(i, c) : until(`)${src.slice(i + 1, open)}"`, open);
    } else if (c === '"') end = quoted(i, c);
    else if (c === "'" && !/[0-9a-fA-F]/.test(src[i - 1] ?? "")) end = quoted(i, c);
    if (end > i) {
      blank(i, end);
      lineStart = src[end - 1] === "\n";
      i = end;
    } else {
      if (c === "\n") lineStart = true;
      else if (c.trim()) lineStart = false;
      i++;
    }
  }
  // 조건부 컴파일은 한쪽만 본다(양쪽을 다 보면 괄호 짝이 어긋나고 같은 함수가 두 번 나온다).
  if (lang === "c" || lang === "cpp" || lang === "cs") {
    const keep: { on: boolean; taken: boolean }[] = [];
    let at = 0;
    let off = 0; // 꺼진 구역의 수
    for (const line of src.split("\n")) {
      const m = /^\s*#\s*(if|ifdef|ifndef|elif|else|endif)\b\s*(\S*)/.exec(line);
      if (m && m[1].startsWith("if")) {
        const on = !(m[1] === "if" && m[2] === "0");
        keep.push({ on, taken: on });
        if (!on) off++;
      }
      else if (m && keep.length) {
        const top = keep[keep.length - 1];
        if (!top.on) off--;
        if (m[1] === "endif") keep.pop();
        else {
          top.on = !top.taken;
          top.taken = true;
          if (!top.on) off++;
        }
      } else if (off > 0) blank(at, at + line.length);
      at += line.length + 1;
    }
  }
  const text = out.join("");
  const pair = new Int32Array(n).fill(-1);
  const stack: number[] = [];
  const CLOSE: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
  for (let k = 0; k < n; k++) {
    const c = text[k];
    if (c === "(" || c === "[" || c === "{") stack.push(k);
    else if (CLOSE[c]) {
      while (stack.length && text[stack[stack.length - 1]] !== CLOSE[c] && c === "}") stack.pop(); // 어긋난 소괄호는 버린다
      if (stack.length && text[stack[stack.length - 1]] === CLOSE[c]) pair[stack.pop()!] = k;
    }
  }
  return { src, text, comments, pair };
}

/** 선언 바로 앞의 주석(줄 주석은 이어진 것까지), 없으면 같은 줄 뒤의 주석 */
export function commentFor(m: Masked, start: number, end: number, trailing: boolean): string {
  let lo = 0;
  let hi = m.comments.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (m.comments[mid].end <= start) lo = mid + 1;
    else hi = mid;
  }
  const parts: string[] = [];
  let at = start;
  for (let k = lo - 1; k >= 0 && parts.length < 200; k--) {
    const c = m.comments[k];
    if (at - c.end > 2000) break;
    const gap = m.src.slice(c.end, at);
    if (gap.trim() || (gap.match(/\n/g) ?? []).length > 1) break;
    // 앞 선언의 줄 끝에 붙은 주석은 그 선언의 것이다.
    const before = m.src.slice(Math.max(0, c.start - 1000), c.start);
    const line = before.slice(before.lastIndexOf("\n") + 1);
    if (line.trim()) break;
    parts.unshift(c.text);
    at = c.start;
    if (c.text.startsWith("/*")) break;
  }
  if (!parts.length && trailing) {
    let k = lo;
    while (k < m.comments.length && m.comments[k].start < end) k++;
    const next = m.comments[k];
    if (next && next.start - end < 1000 && !/[\n]/.test(m.src.slice(end, next.start)) && !m.src.slice(end, next.start).replace(/[;,\s]/g, "")) parts.push(next.text);
  }
  return commentText(parts.join("\n")).slice(0, 500);
}
