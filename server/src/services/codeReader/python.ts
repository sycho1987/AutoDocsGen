import { CodeItem, commentFor, mask, MAX_CODE, MAX_NAME, MAX_SCANNED, MAX_TYPE } from "./mask";

// Python의 함수와 변수(모듈·클래스 수준, __init__의 self 변수).

export function scanPython(src: string, file: string): CodeItem[] {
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
  const push = (kind: CodeItem["kind"], type: string, name: string, from: number, to: number, doc = "") => {
    if (name.length > MAX_NAME || type.length > MAX_TYPE || out.length >= MAX_SCANNED) return;
    out.push({ kind, type: type || "-", name, comment: (doc || commentFor(m, from, to, kind === "변수")).slice(0, 500), code: src.slice(from, Math.min(to, from + MAX_CODE)), file });
  };
  /** 변수의 형식을 원래 글에서 읽는다(가린 글에는 "이름"처럼 따옴표로 쓴 형식이 없다) */
  const annotation = (at: number, body: string) => {
    const from = body.indexOf(":") + 1;
    const to = body.indexOf("=", from);
    return src.slice(at + from, at + (to < 0 ? body.length : to)).replace(/\s+/g, " ").trim();
  };
  const seen = new Set<string>();
  for (let i = 0; i < lines.length; i++) {
    const { at, indent, body } = lines[i];
    while (classes.length && indent <= classes[classes.length - 1].indent) classes.pop();
    const scope = classes.slice(-20).map((c) => c.name).join(".");
    const start = at + indent;
    const cls = /^class\s+([\p{L}\p{N}_]+)/u.exec(body);
    if (cls) {
      classes.push({ indent, name: cls[1].slice(0, MAX_NAME) });
      continue;
    }
    const def = /^(?:async\s+)?def\s+([\p{L}\p{N}_]+)\s*(?:\[[^\]]*\]\s*)?\(/u.exec(body);
    if (def) {
      const open = text.indexOf("(", start);
      const close = pair[open];
      if (close < 0) continue;
      let colon = close + 1;
      while (colon < text.length && !((text[colon] === ":" || (text[colon] === "\n" && text[colon - 1] !== "\\")) && !inside[colon])) colon++; // 콜론이 없는 잘못된 줄이면 그 줄까지만
      const type = /^[\s\\]*->\s*([^]*)$/.exec(src.slice(close + 1, colon))?.[1] ?? "";
      let j = i + 1;
      while (j < lines.length && lines[j].indent > indent) j++;
      const end = j < lines.length ? lines[j].at : src.length;
      const doc = /^\s*(?:#[^\n]*\n\s*)*[rRuU]?("""|''')([^]*?)\1/.exec(src.slice(colon + 1, Math.min(end, colon + 4000)))?.[2] ?? "";
      const full = [scope, def[1]].filter(Boolean).join(".");
      push("함수", type.replace(/\s+/g, " ").trim(), `${full}()`, start, end, doc.split(/\n\s*\n|\n\s*(?:Args|Returns|Raises|:param|:return)/)[0].replace(/\s+/g, " ").trim());
      if (def[1] === "__init__")
        for (const l of lines.slice(i + 1, j)) {
          const v = /^self\.([\p{L}\p{N}_]+)\s*(?::\s*([^=]+?)\s*)?=(?!=)/u.exec(l.body.replace(/\s+/g, " "));
          const name = v && `${scope}.${v[1]}`;
          if (!v || !name || seen.has(name)) continue;
          seen.add(name);
          push("변수", v[2] ? annotation(l.at + l.indent, l.body) : "", name, l.at + l.indent, l.at + l.indent + l.body.length);
        }
      i = j - 1; // 함수 안의 함수·변수는 보지 않는다
      continue;
    }
    const inClass = classes.length > 0;
    if (indent > 0 && !inClass) continue;
    const v = /^([\p{L}\p{N}_]+)\s*(?::\s*([^=]+?)\s*)?(=(?!=)|$)/u.exec(body.replace(/\s+/g, " "));
    if (!v || (!v[2] && !v[3]) || /^(else|try|finally|pass|break|continue|return|import|from)$/.test(v[1])) continue;
    const name = [scope, v[1]].filter(Boolean).join(".");
    if (seen.has(name)) continue;
    seen.add(name);
    push("변수", v[2] ? annotation(start, body) : "", name, start, start + body.length);
  }
  return out;
}
