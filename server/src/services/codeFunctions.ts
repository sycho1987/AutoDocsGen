import path from "path";

// 소스 코드(C/C++, C#, Java, Python)에서 함수와 변수(파일·클래스 수준)를 뽑는다. SDD 함수설명 표의 구분·형식·이름은 여기서 정하고 AI는 관여하지 않는다.
// 컴파일러가 아니라 글자를 훑는 방식이다: 주석·문자열·전처리 줄을 빈칸으로 가린 뒤 괄호 짝으로 구역을 나눈다. 매크로로 만든 함수는 찾지 못한다.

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

const EXT: Record<string, CodeLang> = { ".c": "c", ".h": "cpp", ".cpp": "cpp", ".cc": "cpp", ".cxx": "cpp", ".hpp": "cpp", ".hh": "cpp", ".hxx": "cpp", ".cs": "cs", ".java": "java", ".py": "py" };
export const langOf = (file: string): CodeLang | null => EXT[path.extname(file).toLowerCase()] ?? null;
export const CODE_EXTENSIONS = Object.keys(EXT);

const MAX_CODE = 1500;
const ID = String.raw`[\p{L}_$][\p{L}\p{N}_$]*`;
const isWord = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}_$]/u.test(c);

/** 한글 주석은 UTF-8이 아니라 EUC-KR(CP949)인 파일이 많다. */
export function decodeSource(buf: Buffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder("euc-kr").decode(buf);
  }
}

interface Comment { start: number; end: number; text: string }
interface Masked { src: string; text: string; comments: Comment[]; pair: Int32Array }

const commentText = (raw: string) =>
  raw
    .replace(/^\/\*+!?|\*+\/$/g, "")
    .split("\n")
    .map((l) => l.replace(/^\s*(\/{2,}!?<?|\*+|#+)\s?/, "").replace(/<\/?(summary|remarks|para|returns|param)[^>]*>/g, " ").replace(/^\s*[@\\](brief|fn|details?)\s*/, "").trim())
    .filter((l) => l && !/^[-=*_/#]+$/.test(l) && !/^[@\\](param|return|returns|throws|exception|see|author|date|since|version)\b/.test(l))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

/** 주석·문자열·전처리 줄을 같은 길이의 빈칸으로 바꾼다(줄바꿈은 둔다). 괄호의 짝도 함께 구한다. */
function mask(src: string, lang: CodeLang): Masked {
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
      const open = src.indexOf("(", i);
      end = open < 0 || open - i > 20 ? quoted(i, c) : until(`)${src.slice(i + 1, open)}"`, open);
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
    for (const line of src.split("\n")) {
      const m = /^\s*#\s*(if|ifdef|ifndef|elif|else|endif)\b\s*(\S*)/.exec(line);
      if (m && m[1].startsWith("if")) keep.push({ on: !(m[1] === "if" && m[2] === "0"), taken: !(m[1] === "if" && m[2] === "0") });
      else if (m && keep.length) {
        const top = keep[keep.length - 1];
        if (m[1] === "endif") keep.pop();
        else {
          top.on = !top.taken;
          top.taken = true;
        }
      } else if (keep.some((k) => !k.on)) blank(at, at + line.length);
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
function commentFor(m: Masked, start: number, end: number, trailing: boolean): string {
  let lo = 0;
  let hi = m.comments.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (m.comments[mid].end <= start) lo = mid + 1;
    else hi = mid;
  }
  const parts: string[] = [];
  let at = start;
  for (let k = lo - 1; k >= 0; k--) {
    const c = m.comments[k];
    const gap = m.src.slice(c.end, at);
    if (gap.trim() || (gap.match(/\n/g) ?? []).length > 1) break;
    // 앞 선언의 줄 끝에 붙은 주석은 그 선언의 것이다.
    const line = m.src.slice(m.src.lastIndexOf("\n", c.start) + 1, c.start);
    if (line.trim()) break;
    parts.unshift(c.text);
    at = c.start;
    if (c.text.startsWith("/*")) break;
  }
  if (!parts.length && trailing) {
    const next = m.comments.slice(lo).find((c) => c.start >= end);
    if (next && !/[\n]/.test(m.src.slice(end, next.start)) && !m.src.slice(end, next.start).replace(/[;,\s]/g, "")) parts.push(next.text);
  }
  return commentText(parts.join("\n")).slice(0, 500);
}

const MODIFIERS = /\b(public|private|protected|internal|static|virtual|inline|__inline|__forceinline|extern|explicit|override|sealed|abstract|final|async|synchronized|native|constexpr|consteval|unsafe|partial|friend|new|default|transient|readonly|required|strictfp|mutable|thread_local|register|event)\b/g;
const NOT_FUNCTION = new Set(["if", "for", "while", "switch", "catch", "return", "sizeof", "foreach", "lock", "using", "fixed", "synchronized", "try", "do", "else", "new", "delete", "throw", "static_assert", "alignas", "decltype", "defined"]);
const SKIP_DECL = /^\s*(typedef|using|import|package|return|goto|delegate|friend|namespace|module|export|throw|break|continue|case)\b/;
const tidy = (s: string) => s.replace(/\s+/g, " ").replace(/\s*([*&]+)\s*/g, "$1 ").replace(/\s*([<>,])\s*/g, "$1").replace(/,/g, ", ").replace(/\s*::\s*/g, "::").trim();

function scanBraces(src: string, lang: CodeLang, file: string): CodeItem[] {
  const m = mask(src, lang);
  const { text, pair } = m;
  const items: (CodeItem & { proto: boolean; key: string })[] = [];
  const sep = lang === "cpp" ? "::" : ".";
  const FUNC_NAME = new RegExp(String.raw`((?:${ID}(?:<[^<>()]*>)?\s*(?:::|\.)\s*)*)(operator\s*(?:\(\)|\[\]|[^\s\w(]+|[\w\s:*&<>]+)|~?\s*${ID})\s*(?:<[^<>()]*>)?\s*$`, "u");
  const VAR_NAME = new RegExp(String.raw`^([^]*[\s*&>\]?])(${ID})\s*((?:\[[^\]]*\]\s*)*)$`, "u");

  /** 선언 앞의 빈칸·속성([..], @X(..))·template<..>를 건너뛴 자리 */
  let declStart = 0; // 속성까지 넣은 선언의 처음(설명 주석은 그 앞에 있다)
  const skipPrefix = (a: number, b: number): number => {
    for (let first = true; ; first = false) {
      while (a < b && /\s/.test(text[a])) a++;
      if (first) declStart = a;
      if (a >= b) return b;
      const macro = lang === "cpp" ? /^[A-Z][A-Z0-9]*_[A-Z0-9_]+[ \t]*\n/.exec(text.slice(a, a + 80)) : null; // Q_OBJECT처럼 한 줄에 혼자 있는 매크로
      if (macro && a + macro[0].length < b) {
        a += macro[0].length;
        continue;
      }
      if (text[a] === "[" && (lang === "cs" || lang === "cpp") && pair[a] > a) a = pair[a] + 1;
      else if (text[a] === "@" && lang === "java" && !text.startsWith("@interface", a)) {
        a++;
        while (a < b && (isWord(text[a]) || text[a] === ".")) a++;
        let k = a;
        while (k < b && /\s/.test(text[k])) k++;
        if (text[k] === "(" && pair[k] > k) a = pair[k] + 1;
      } else if (lang === "cpp" && text.startsWith("template", a) && !isWord(text[a + 8])) {
        let k = text.indexOf("<", a);
        if (k < 0 || k >= b) return a;
        let depth = 0;
        for (; k < b; k++) {
          if (text[k] === "<") depth++;
          else if (text[k] === ">" && --depth === 0) break;
        }
        a = k + 1;
      } else return a;
    }
  };
  const push = (kind: CodeItem["kind"], type: string, scope: string, name: string, from: number, to: number, params: string, proto: boolean) => {
    const full = scope && !name.includes("::") ? `${scope}${sep}${name}` : name;
    items.push({
      kind, type: tidy(type).replace(/ ?\(\* \)/, " (*)") || "-", name: kind === "함수" ? `${full}()` : full, comment: commentFor(m, Math.min(from, declStart > 0 && kind === "함수" ? declStart : from), to, kind === "변수" || proto),
      code: src.slice(from, Math.min(to, from + MAX_CODE)), file, proto, key: `${kind}:${full}(${params.replace(/\s+/g, "")})`,
    });
  };

  /** a~b가 함수 머리면 항목으로 넣는다. bodyEnd는 본문의 끝(없으면 선언만) */
  const addFunction = (a: number, b: number, scope: string, bodyEnd: number | null): void => {
    let open = -1;
    for (let k = a; k < b; k++) {
      if (text[k] === "[" && pair[k] > k) k = pair[k];
      else if (text[k] === "(") {
        if (/operator\s*$/.test(text.slice(Math.max(a, k - 12), k)) && pair[k] === k + 1) k = pair[k];
        else {
          open = k;
          break;
        }
      }
    }
    if (open < 0 || pair[open] < 0 || open - a > 1000) return;
    const before = text.slice(a, open);
    const nm = FUNC_NAME.exec(before);
    if (!nm) return;
    const bare = nm[2].replace(/\s+/g, nm[2].startsWith("operator") ? " " : "").trim();
    if (NOT_FUNCTION.has(bare)) return;
    const qualifier = nm[1].replace(/\s+/g, "").replace(/<[^<>]*>/g, "");
    const type = before.slice(0, nm.index).replace(MODIFIERS, " ").trim().replace(lang === "java" ? /^<[^()]*?>\s+/ : /^$/, "");
    const owner = (qualifier || scope).split(/::|\./).filter(Boolean).pop() ?? "";
    // 형식이 없으면 생성자·소멸자·연산자만 함수로 본다(매크로 호출을 거른다).
    if (!type && bare.replace("~", "") !== owner && !bare.startsWith("operator")) return;
    if (/[=.]/.test(type)) { if (!/^[\p{L}\p{N}_$.<>,?[\]\s*&:]+$/u.test(type)) return; }
    const name = lang === "cpp" && qualifier ? (scope && !scope.startsWith(qualifier.split("::")[0]) ? `${scope}::${qualifier}${bare}` : `${qualifier}${bare}`) : bare;
    push("함수", type, scope, name, a, bodyEnd ?? b, text.slice(open + 1, pair[open]), bodyEnd === null);
  };

  /** ;로 끝난 선언: 변수, 함수 원형, 본문이 식인 C# 함수·속성 */
  const addDeclaration = (from: number, b: number, scope: string): void => {
    const a = skipPrefix(from, b);
    if (a >= b || b - a > 20_000 || SKIP_DECL.test(text.slice(a, a + 40))) return;
    let cut = b;
    let paren = false;
    let pointer = -1;
    for (let k = a; k < b; k++) {
      const c = text[k];
      if (c === "(") {
        if (/^\(\s*\*/.test(text.slice(k, k + 12)) && !paren) pointer = k;
        paren = true;
        if (pair[k] > k) k = pair[k];
      } else if ((c === "[" || c === "{") && pair[k] > k) k = pair[k];
      else if (c === "=" && !/operator\s*[=!<>+\-*/%&|^]*$/.test(text.slice(Math.max(a, k - 14), k))) {
        cut = k;
        break;
      }
    }
    if (pointer >= 0) {
      const nm = new RegExp(String.raw`^\(\s*\*\s*(?:const\s+)?(${ID})`, "u").exec(text.slice(pointer, pointer + 200));
      if (nm) push("변수", `${text.slice(a, pointer).replace(MODIFIERS, " ")} (*)()`, scope, nm[1], a, b, "", false);
      return;
    }
    if (paren) return addFunction(a, cut, scope, lang === "cs" && text.startsWith("=>", cut) ? b : null);
    if (/^\s*(class|struct|union|enum|interface|record)\s+[^\s]+\s*$/.test(text.slice(a, cut))) return; // 앞선 선언
    // int a = 1, *b; 처럼 여러 개를 한 번에 선언한 것
    const parts: [number, number][] = [];
    let s = a;
    let angle = 0;
    for (let k = a; k < b; k++) {
      const c = text[k];
      if ((c === "(" || c === "[" || c === "{") && pair[k] > k) k = pair[k];
      else if (c === "<") angle++;
      else if (c === ">" && angle) angle--;
      else if (c === "," && !angle) {
        parts.push([s, k]);
        s = k + 1;
      }
    }
    parts.push([s, b]);
    let base = "";
    parts.forEach(([x, y], i) => {
      const decl = src.slice(x, y).length > 4000 ? "" : text.slice(x, y).split(/=/)[0].replace(/(?<!:):(?!:)\s*\d+\s*$/, "").trimEnd();
      const v = VAR_NAME.exec(i === 0 ? decl : ` ${decl.trim()}`);
      if (!v) return;
      const own = v[1].replace(MODIFIERS, " ").trim();
      if (i === 0) {
        if (!own || !/[\p{L}]/u.test(own)) return;
        base = own.replace(/[\s*&]+$/, "");
      } else if (!base) return;
      push("변수", `${i === 0 ? own : `${base} ${own}`}${v[3].replace(/\s+/g, "")}`, scope, v[2], i === 0 ? a : x, b, "", false);
    });
  };

  const CONTAINER = new RegExp(String.raw`\b(namespace|class|struct|union|interface|record|enum)\b(?:\s+(?:class|struct)\b)?\s*(?:\[\[[^\]]*\]\]\s*)?((?:${ID}\s*(?:::|\.)\s*)*${ID})?`, "u");
  const scan = (from: number, to: number, scope: string, depth: number): void => {
    let head = from;
    for (let i = from; i < to; i++) {
      const c = text[i];
      if ((c === "(" || c === "[") && pair[i] > i) i = pair[i];
      else if (c === ";") {
        addDeclaration(head, i, scope);
        head = i + 1;
      } else if (c === ":" && lang === "cpp" && text[i + 1] !== ":" && text[i - 1] !== ":" && /^\s*(public|private|protected|signals|Q_SIGNALS)\b[\s\w]*$/.test(text.slice(head, i))) head = i + 1;
      else if (c === "}") head = i + 1;
      else if (c === "{") {
        const close = pair[i] < 0 ? to : Math.min(pair[i], to);
        const a = skipPrefix(head, i);
        const header = text.slice(a, Math.min(i, a + 4000));
        const outside = header.replace(/\([^()]*\)/g, "");
        const kind = CONTAINER.exec(outside);
        if (/\bwhere\b/.test(header) === false && /=(?!>)\s*[^]*$/.test(outside) && !/operator/.test(header)) {
          i = close; // 초기값 { … } — 선언은 ;에서 끝난다
          continue;
        }
        if (/^\s*extern\s*$/.test(header)) scan(i + 1, close, scope, depth);
        else if (kind && (!header.includes("(") || kind[1] === "record" || /^\s*[\w\s]*\b(class|struct)\b[^(]*\([^)]*\)\s*[\p{L}_]/u.test(header) || (lang === "cs" && /\bclass\b/.test(outside)))) {
          let name = (kind[2] ?? "").replace(/\s+/g, "");
          if (/^\s*typedef\b/.test(header)) name = new RegExp(`^\\s*(${ID})`, "u").exec(text.slice(close + 1, close + 200))?.[1] ?? name; // typedef struct { … } 이름;
          if (kind[1] !== "enum" && depth < 40) scan(i + 1, close, kind[1] === "namespace" ? scope : [scope, name].filter(Boolean).join(sep), depth + 1);
          if (kind[1] !== "namespace" && (lang === "c" || lang === "cpp")) {
            // struct { … } name; 의 이름은 건너뛴다
            const semi = text.indexOf(";", close);
            if (semi > 0 && semi < to && !/[{}()]/.test(text.slice(close + 1, semi))) {
              i = semi;
              head = semi + 1;
              continue;
            }
          }
        } else if (header.includes("(")) {
          // 생성자의 초기화 목록 a{1} — 본문은 그 뒤에 있다
          if (lang === "cpp" && /\)[^:]*:(?!:)/.test(outside.replace(/::/g, "")) === false && /\)\s*(?:noexcept\s*)?:(?!:)/.test(header) && /[\p{L}\p{N}_>]\s*$/u.test(header)) {
            i = close;
            continue;
          }
          addFunction(a, i, scope, close + 1);
        } else if (lang === "cs" && !SKIP_DECL.test(header)) {
          const v = VAR_NAME.exec(header.trimEnd());
          const type = v?.[1].replace(MODIFIERS, " ").trim();
          if (v && type && scope) push("변수", type, scope, v[2], a, close + 1, "", false);
        }
        i = close;
        head = close + 1;
      }
    }
  };
  scan(0, text.length, "", 0);
  return items;
}

function scanPython(src: string, file: string): CodeItem[] {
  const m = mask(src, "py");
  const { text, pair } = m;
  const inside = new Uint8Array(text.length + 1); // 괄호 안인지
  for (let i = 0; i < text.length; i++) if (pair[i] > i && !inside[i]) inside.fill(1, i + 1, pair[i]);
  const lines: { at: number; indent: number; body: string }[] = [];
  let pos = 0;
  for (const l of text.split("\n")) {
    if (l.trim() && !inside[pos]) lines.push({ at: pos, indent: l.length - l.trimStart().length, body: l.trim() });
    pos += l.length + 1;
  }
  const out: CodeItem[] = [];
  const classes: { indent: number; name: string }[] = [];
  const push = (kind: CodeItem["kind"], type: string, name: string, from: number, to: number, doc = "") =>
    out.push({ kind, type: type || "-", name, comment: (doc || commentFor(m, from, to, kind === "변수")).slice(0, 500), code: src.slice(from, Math.min(to, from + MAX_CODE)), file });
  const seen = new Set<string>();
  for (let i = 0; i < lines.length; i++) {
    const { at, indent, body } = lines[i];
    while (classes.length && indent <= classes[classes.length - 1].indent) classes.pop();
    const scope = classes.map((c) => c.name).join(".");
    const start = at + indent;
    const cls = /^class\s+([\p{L}\p{N}_]+)/u.exec(body);
    if (cls) {
      classes.push({ indent, name: cls[1] });
      continue;
    }
    const def = /^(?:async\s+)?def\s+([\p{L}\p{N}_]+)\s*(?:\[[^\]]*\]\s*)?\(/u.exec(body);
    if (def) {
      const open = text.indexOf("(", start);
      const close = pair[open];
      if (close < 0) continue;
      let colon = close + 1;
      while (colon < text.length && !(text[colon] === ":" && !inside[colon])) colon++;
      const type = /^\s*->\s*([^]*)$/.exec(src.slice(close + 1, colon))?.[1] ?? "";
      let j = i + 1;
      while (j < lines.length && lines[j].indent > indent) j++;
      const end = j < lines.length ? lines[j].at : src.length;
      const doc = /^\s*(?:#[^\n]*\n\s*)*[rRuU]?("""|''')([^]*?)\1/.exec(src.slice(colon + 1, Math.min(end, colon + 4000)))?.[2] ?? "";
      const full = [scope, def[1]].filter(Boolean).join(".");
      push("함수", type.replace(/\s+/g, " ").trim(), `${full}()`, start, end, doc.split(/\n\s*\n|\n\s*(?:Args|Returns|Raises|:param|:return)/)[0].replace(/\s+/g, " ").trim());
      if (def[1] === "__init__")
        for (const l of lines.slice(i + 1, j)) {
          const v = /^self\.([\p{L}\p{N}_]+)\s*(?::\s*([^=]+?)\s*)?=(?!=)/u.exec(l.body);
          const name = v && `${scope}.${v[1]}`;
          if (!v || !name || seen.has(name)) continue;
          seen.add(name);
          push("변수", v[2] ?? "", name, l.at + l.indent, l.at + l.indent + l.body.length);
        }
      i = j - 1; // 함수 안의 함수·변수는 보지 않는다
      continue;
    }
    const inClass = classes.length > 0;
    if (indent > 0 && !inClass) continue;
    const v = /^([\p{L}\p{N}_]+)\s*(?::\s*([^=]+?)\s*)?(=(?!=)|$)/u.exec(body);
    if (!v || (!v[2] && !v[3]) || /^(else|try|finally|pass|break|continue|return|import|from)$/.test(v[1])) continue;
    const name = [scope, v[1]].filter(Boolean).join(".");
    if (seen.has(name)) continue;
    seen.add(name);
    push("변수", v[2] ?? "", name, start, start + body.length);
  }
  return out;
}

const MAX_ITEMS = 1000;
/** 여러 파일의 함수·변수. 원형과 정의가 함께 있으면 정의만 남기고(주석은 원형의 것도 쓴다) 변수를 앞에 둔다. */
export function extractCode(files: { name: string; text: string }[]): { items: CodeItem[]; truncated: boolean } {
  const all: (CodeItem & { proto?: boolean; key?: string })[] = [];
  for (const f of files) {
    const lang = langOf(f.name);
    if (!lang) continue;
    const src = f.text.replace(/\r\n?/g, "\n");
    all.push(...(lang === "py" ? scanPython(src, f.name) : scanBraces(src, lang, f.name)));
  }
  const byKey = new Map<string, (typeof all)[number]>();
  // 정의와 원형은 매개변수 글자가 다를 수 있어(기본값·이름) 이름으로 맞춘다.
  const defined = new Map(all.filter((x) => x.kind === "함수" && !x.proto).map((x) => [x.name, x]));
  all.forEach((x, i) => {
    const def = x.proto ? defined.get(x.name) : undefined;
    if (def) {
      if (!def.comment) def.comment = x.comment;
      return;
    }
    const key = x.key ?? `${x.file}:${i}`;
    if (!byKey.has(key)) byKey.set(key, x);
  });
  const list = [...byKey.values()].map(({ kind, type, name, comment, code, file }) => ({ kind, type, name, comment, code, file }));
  // 너무 많으면 함수를 먼저 남긴다.
  const functions = list.filter((x) => x.kind === "함수").slice(0, MAX_ITEMS);
  const variables = list.filter((x) => x.kind === "변수").slice(0, MAX_ITEMS - functions.length);
  return { items: [...variables, ...functions], truncated: list.length > functions.length + variables.length };
}
