// KRDS 토큰 준수 점검: 앱 CSS·TSX가 공식 토큰만 쓰는지 확인한다(npm run check:krds).
//  1) 16진수·rgb() 색을 직접 쓰지 않는다(공식 토큰 파일과 SVG 데이터 URI 제외)
//  2) 원시 팔레트(--krds-color-*, --krds-gray-*)를 컴포넌트에서 직접 쓰지 않는다 → --color-* 시맨틱 변수를 쓴다(예외: 서버가 그린 흰 바탕 도식 보정)
//  3) font-size에 rem/px 숫자를 직접 쓰지 않는다 → --fs-*, --font-* 토큰
//  4) var(--x)로 쓴 변수는 어딘가에 정의돼 있어야 한다
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src");
const TOKEN_FILES = new Set(["styles/krds-tokens.css", "styles/krds-semantic.css", "styles/tokens.css"]);
const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(css|tsx|ts)$/.test(e.name)) files.push(p);
  }
})(src);

const problems = [];
const used = new Map();
const defined = new Set();
for (const f of files) {
  const rel = path.relative(src, f).split(path.sep).join("/");
  const text = fs.readFileSync(f, "utf8");
  for (const m of text.matchAll(/(--[a-zA-Z0-9-]+)\s*:/g)) defined.add(m[1]);
  for (const m of text.matchAll(/var\((--[a-zA-Z0-9-]+)/g)) used.set(m[1], rel);
  if (TOKEN_FILES.has(rel)) continue;
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    const noComment = line.replace(/\/\*.*?\*\//g, "").replace(/\{\/\*.*?\*\/\}/g, "");
    const noUri = noComment.replace(/url\("data:[^"]*"\)/g, "").replace(/url\('data:[^']*'\)/g, "");
    if (/#[0-9a-fA-F]{3,8}\b(?![\w-])/.test(noUri) && /(color|background|border|fill|stroke|shadow)/i.test(noUri) && !/href="#|id="#|\/\/ /.test(noUri)) problems.push(`${rel}:${i + 1} 16진수 색: ${line.trim().slice(0, 100)}`);
    if (/rgba?\(/.test(noUri)) problems.push(`${rel}:${i + 1} rgb() 색: ${line.trim().slice(0, 100)}`);
    if (rel.endsWith(".css") && /var\(--krds-color-/.test(noUri) && !/high-contrast.*(mermaid|diagram|image-frame|img)|::selection/.test(noUri)) problems.push(`${rel}:${i + 1} 원시 팔레트 직접 사용: ${line.trim().slice(0, 100)}`);
    if (rel.endsWith(".css") && /font-size:\s*[0-9.]+(rem|px)/.test(noUri)) problems.push(`${rel}:${i + 1} 글자 크기 직접 지정: ${line.trim().slice(0, 100)}`);
  });
}
for (const [v, where] of used) if (!defined.has(v)) problems.push(`${where} 정의되지 않은 변수 ${v}`);

if (problems.length) {
  console.error(`KRDS 토큰 준수 점검: ${problems.length}건\n` + problems.join("\n"));
  process.exit(1);
}
console.log(`KRDS 토큰 준수 점검 통과 (파일 ${files.length}개, 변수 ${used.size}종)`);
