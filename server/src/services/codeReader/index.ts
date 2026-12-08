import path from "path";
import { scanBraces } from "./braces";
import { CodeItem, CodeLang } from "./mask";
import { scanPython } from "./python";

// 소스 코드(C/C++, C#, Java, Python)에서 함수와 변수(파일·클래스 수준)를 뽑는다. SDD 함수설명 표의 구분·형식·이름은 여기서 정하고 AI는 관여하지 않는다.
// 컴파일러가 아니라 글자를 훑는 방식이다: 주석·문자열·전처리 줄을 빈칸으로 가린 뒤 괄호 짝으로 구역을 나눈다. 매크로로 만든 함수는 찾지 못한다.

export type { CodeItem, CodeLang } from "./mask";

const EXT: Record<string, CodeLang> = { ".c": "c", ".h": "cpp", ".cpp": "cpp", ".cc": "cpp", ".cxx": "cpp", ".hpp": "cpp", ".hh": "cpp", ".hxx": "cpp", ".cs": "cs", ".java": "java", ".py": "py" };
export const langOf = (file: string): CodeLang | null => EXT[path.extname(file).toLowerCase()] ?? null;
export const CODE_EXTENSIONS = Object.keys(EXT);

/** 한글 주석은 UTF-8이 아니라 EUC-KR(CP949)인 파일이 많다. */
export function decodeSource(buf: Buffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder("euc-kr").decode(buf);
  }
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
