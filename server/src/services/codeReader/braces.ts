import { CodeItem, CodeLang, commentFor, mask, MAX_CODE, MAX_NAME, MAX_SCANNED, MAX_TYPE } from "./mask";

// 중괄호 언어(C/C++, C#, Java)의 함수와 변수.

const ID = String.raw`[\p{L}_$][\p{L}\p{N}_$]*`;
const isWord = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}_$]/u.test(c);
const MODIFIERS = /\b(public|private|protected|internal|static|virtual|inline|__inline|__forceinline|extern|explicit|override|sealed|abstract|final|async|synchronized|native|constexpr|consteval|unsafe|partial|friend|new|default|transient|readonly|required|strictfp|mutable|thread_local|register|event)\b/g;
const NOT_FUNCTION = new Set(["if", "for", "while", "switch", "catch", "return", "sizeof", "foreach", "lock", "using", "fixed", "synchronized", "try", "do", "else", "new", "delete", "throw", "static_assert", "alignas", "decltype", "defined"]);
const SKIP_DECL = /^\s*(typedef|using|import|package|return|goto|delegate|friend|namespace|module|export|throw|break|continue|case)\b/;
const tidy = (s: string) => s.replace(/\s+/g, " ").replace(/\s*([*&]+)\s*/g, "$1 ").replace(/\s*([<>,])\s*/g, "$1").replace(/,/g, ", ").replace(/\s*::\s*/g, "::").trim();

export function scanBraces(src: string, lang: CodeLang, file: string): CodeItem[] {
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
        const lt = text.slice(a, Math.min(b, a + 200)).indexOf("<");
        if (lt < 0) return a;
        let k = a + lt;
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
    const shown = tidy(type).replace(/ ?\(\* \)/, " (*)") || "-";
    if (full.length > MAX_NAME || shown.length > MAX_TYPE || items.length >= MAX_SCANNED) return;
    items.push({
      kind, type: shown, name: kind === "함수" ? `${full}()` : full, comment: commentFor(m, Math.min(from, declStart > 0 && kind === "함수" ? declStart : from), to, kind === "변수" || proto),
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
    const before = text.slice(a, open).replace(/\s+/g, " "); // 빈칸이 길게 이어지면 정규식이 오래 걸린다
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
      } else if (c === ":" && lang === "cpp" && text[i + 1] !== ":" && text[i - 1] !== ":" && /\b(public|private|protected|signals|Q_SIGNALS)\b[\s\w]*$/.test(text.slice(Math.max(head, i - 60), i)) && /^\s*\w[\s\w]*$/.test(text.slice(head, i))) head = i + 1;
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
            const semi = close + text.slice(close, close + 1000).indexOf(";");
            if (semi > close && semi < to && !/[{}()]/.test(text.slice(close + 1, semi))) {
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
