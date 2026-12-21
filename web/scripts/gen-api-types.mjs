// api/openapi.yaml의 components.schemas → web/src/api/schema.gen.ts (화면이 쓰는 API 타입).
// 손으로 고치지 않는다: 명세를 고치고 `npm run gen:api`. `npm run check:api`는 만든 결과가 저장소의 것과 같은지 본다(verify.sh·CI).
// 외부 생성기(openapi-typescript)는 TypeScript 6을 받지 않아, 이 저장소가 쓰는 범위(object·array·enum·nullable·$ref·allOf·oneOf·additionalProperties)만 직접 옮긴다.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SPEC = path.join(root, "api/openapi.yaml");
const OUT = path.join(root, "web/src/api/schema.gen.ts");

const spec = parse(fs.readFileSync(SPEC, "utf8"));
const schemas = spec.components?.schemas ?? {};

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const key = (k) => (IDENT.test(k) ? k : JSON.stringify(k));
const comment = (text, pad) => (text ? `${pad}/** ${String(text).replace(/\*\//g, "*\\/").replace(/\s*\n\s*/g, " ")} */\n` : "");

function typeOf(s, pad) {
  if (!s || typeof s !== "object") return "unknown";
  let t;
  if (s.$ref) t = s.$ref.split("/").at(-1);
  else if (s.allOf) {
    const parts = s.allOf.map((x) => typeOf(x, pad));
    t = parts.length === 1 ? parts[0] : parts.map((p) => (p.includes("|") ? `(${p})` : p)).join(" & ");
  } else if (s.oneOf || s.anyOf) t = (s.oneOf ?? s.anyOf).map((x) => typeOf(x, pad)).join(" | ");
  else if (s.enum) t = s.enum.map((v) => JSON.stringify(v)).join(" | ");
  else if (s.type === "array") {
    const inner = typeOf(s.items, pad);
    t = /[|& ]/.test(inner) && !inner.startsWith("{") ? `(${inner})[]` : `${inner}[]`;
  } else if (s.type === "string") t = "string";
  else if (s.type === "number" || s.type === "integer") t = "number";
  else if (s.type === "boolean") t = "boolean";
  else if (s.type === "object" || s.properties || s.additionalProperties) t = objectType(s, pad);
  else t = "unknown";
  return s.nullable ? `${t} | null` : t;
}

function objectType(s, pad) {
  const props = Object.entries(s.properties ?? {});
  if (!props.length) {
    const extra = s.additionalProperties;
    return `Record<string, ${extra && extra !== true ? typeOf(extra, pad) : "unknown"}>`;
  }
  const req = new Set(s.required ?? []);
  const inner = `${pad}  `;
  const lines = props.map(([k, v]) => `${comment(v?.description, inner)}${inner}${v?.readOnly ? "readonly " : ""}${key(k)}${req.has(k) ? "" : "?"}: ${typeOf(v, inner)};`);
  return `{\n${lines.join("\n")}\n${pad}}`;
}

const out = [
  "// 자동 생성 파일 — 고치지 말 것. 원본: api/openapi.yaml(components.schemas), 생성: web/scripts/gen-api-types.mjs (npm run gen:api)",
  "/* eslint-disable */",
  "",
];
for (const [name, s] of Object.entries(schemas)) {
  const t = typeOf(s, "");
  const plainObject = s.properties && !s.allOf && !s.oneOf && !s.anyOf && !s.nullable;
  out.push(`${comment(s.description, "")}export ${plainObject ? `interface ${name} ${t}` : `type ${name} = ${t};`}`, "");
}
const text = out.join("\n");

if (process.argv.includes("--check")) {
  const now = fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8") : "";
  if (now !== text) {
    console.error("web/src/api/schema.gen.ts가 api/openapi.yaml과 다릅니다. `cd web && npm run gen:api`로 다시 만드세요.");
    process.exit(1);
  }
  console.log(`API 타입 최신(스키마 ${Object.keys(schemas).length}개)`);
} else {
  fs.writeFileSync(OUT, text);
  console.log(`web/src/api/schema.gen.ts: 스키마 ${Object.keys(schemas).length}개`);
}
