import { FUNCTION_CODE_LIST, FunctionCode, IdRules, Kind, KINDS } from "../identifiers";
import { ExtractedTable } from "./extract";

// 한글 문서에서 읽은 표를 보고 구성(CSC/CSU)·식별자·추적 연결을 알아낸다(순수 함수 — DB를 보지 않는다).
// 표마다 첫 행을 머리글로 보고 아래 셋 중 하나로 분류한다.
//  - 구성표: 한 열의 값이 모두 CSC/CSU로 시작한다(SDD 3.1 "구분 | 명칭 | 설계식별자").
//  - 추적표: 두 열 이상에 식별자가 있고 요구사항과 설계·시험 식별자가 함께 있다(SRS 3장·SDD 5장·STD의 추적표).
//  - 식별자표: 그 밖에 식별자가 든 열이 있는 표(SRS 2장 요구사항 표, 시험 목록 등). 이름 열이 있으면 이름도 읽는다.

export interface FoundId {
  kind: Kind;
  id: string;
  token: string;
  category: FunctionCode;
}
export interface FoundItem extends FoundId {
  /** 이름(식별자명). 표에서 찾지 못하면 null(덮어쓸 때 기존 이름을 지우지 않는다). */
  name: string | null;
  /** 처음 나온 표의 머리(절 제목). 설계 항목의 종류를 짐작하는 데 쓴다. */
  heading: string;
}
export interface FoundUnit {
  level: "CSC" | "CSU";
  name: string;
  designIdentifier: string | null;
  /** CSU의 상위 CSC(이 배열의 위치) */
  parent: number | null;
}
export interface FoundLink {
  requirementId: string;
  designId: string | null;
  testId: string | null;
}
export type TableKind = "structure" | "trace" | "items" | "other";
export interface Recognition {
  tables: { heading: string; kind: TableKind; rows: number }[];
  units: FoundUnit[];
  items: FoundItem[];
  links: FoundLink[];
  notes: string[];
}

/** 한 파일에서 알아낼 수 있는 식별자·연결 수의 상한(이보다 많으면 422). 인식·계획이 서버 본체에서 돌므로 계산량을 묶는다. */
export const RECOGNIZE_LIMITS = { items: 20_000, links: 50_000, linksPerRow: 500 };
export class RecognizeLimitError extends Error {}

const DASHES = /[‐-―−﹘﹣－]/g;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const clean = (s: string) => s.replace(/\s+/g, " ").trim();
/** 이름 칸의 첫 줄에서 앞의 글머리표를 뗀다. */
const firstLine = (s: string) => clean(s.split("\n")[0].replace(/^[\s\u3000○●◦•·▪■□\-–*]+/, ""));
const headerOf = (s: string) => s.replace(/\s+/g, "");

/** 규칙(접두어·구분자)대로 쓴 식별자를 글에서 모두 찾는다. 장비명 뒤 괄호 설명("VCS(Validation C2 System)")은 떼어 낸다. raw는 글에 적힌 그대로. */
export function idFinder(rules: IdRules): (text: string) => (FoundId & { raw: string })[] {
  const byPrefix = new Map(KINDS.map((k) => [rules.prefixes[k], k]));
  const sep = esc(rules.separator);
  const prefixes = [...byPrefix.keys()].sort((a, b) => b.length - a.length).map(esc).join("|");
  const re = new RegExp(`(?<![A-Za-z0-9])(${prefixes})${sep}([A-Z0-9]{1,10})(?:\\s*\\([^)]{0,80}\\))?${sep}(${FUNCTION_CODE_LIST.join("|")})${sep}(\\d{3,})(?![0-9A-Za-z])`, "g");
  return (text) => {
    const norm = rules.separator === "-" ? text.replace(DASHES, "-") : text;
    const out: (FoundId & { raw: string })[] = [];
    for (const m of norm.matchAll(re)) {
      const kind = byPrefix.get(m[1])!;
      const id = [m[1], m[2], m[3], m[4]].join(rules.separator);
      if (!out.some((f) => f.id === id)) out.push({ kind, id, token: m[2], category: m[3] as FunctionCode, raw: m[0] });
    }
    return out;
  };
}

const UNIT_LEVEL = /^\s*(CSC|CSU)\s*(?:[-_]?\s*\d+)?\s*$/; // "CSC", "CSU", "CSC-01" (CSC 예시 같은 설명 글은 아님)
// 식별자 부여 규칙을 설명하는 표(형식·사례)는 실제 항목이 아니다.
const RULE_HEADING = /부여\s*규칙|부여\s*시|식별자\s*(형식|규칙)/;
const RULE_ROW = /^식별자(사례|형식|예)/;
/** "　└ 백업 복구 CSU" → "백업 복구 CSU" */
const unitName = (s: string) => clean(s.split("\n")[0].replace(/^[\s　└ㄴ\-·•▶>]+/, ""));
const NAME_HEADER = /식별자명|명칭|이름|제목|요구사항명|시험(항목)?명|기능명|^(요구사항|시험항목|시험케이스|설계항목)$/;

function structureColumns(header: string[], body: string[][]): { level: number; name: number; design: number } | null {
  for (let c = 0; c < header.length; c++) {
    const values = body.map((r) => r[c] ?? "").filter((v) => v.trim());
    if (!values.length || !values.every((v) => UNIT_LEVEL.test(v))) continue;
    const name = header.findIndex((h, i) => i !== c && /명칭|이름|구성요소|CSC명|CSU명/.test(headerOf(h)));
    if (name < 0) continue;
    const design = header.findIndex((h, i) => i !== c && i !== name && /식별자/.test(headerOf(h)));
    return { level: c, name, design };
  }
  return null;
}

/** 표에서 구성·식별자·추적 연결을 알아낸다. */
export function recognizeTables(tables: ExtractedTable[], rules: IdRules): Recognition {
  const find = idFinder(rules);
  const result: Recognition = { tables: [], units: [], items: [], links: [], notes: [] };
  const items = new Map<string, FoundItem>();
  const addItem = ({ kind, id, token, category }: FoundId, name: string | null, heading: string) => {
    const cur = items.get(id);
    if (!cur && items.size >= RECOGNIZE_LIMITS.items) throw new RecognizeLimitError(`식별자가 너무 많습니다(${RECOGNIZE_LIMITS.items.toLocaleString()}개 초과). 문서를 나누어 가져오세요.`);
    if (!cur) items.set(id, { kind, id, token, category, name, heading });
    else if (!cur.name && name) cur.name = name;
  };
  const linkKeys = new Set<string>();
  let orphanCsu = 0;
  let badDesignIds = 0;

  for (const table of tables) {
    const [header = [], ...body] = table.rows;
    if (RULE_HEADING.test(table.heading)) {
      result.tables.push({ heading: table.heading, kind: "other", rows: body.length });
      continue;
    }
    const rows = body.filter((r) => r.some((v) => v.trim()) && !RULE_ROW.test(headerOf(r[0] ?? "")));
    const ids = rows.map((r) => r.map((v) => find(v)));
    const idColumns = header.map((_, c) => ids.some((r) => (r[c] ?? []).length > 0));
    let kind: TableKind = "other";

    const sc = structureColumns(header, rows);
    if (sc) {
      kind = "structure";
      let lastCsc: number | null = null;
      let lastLevel: "CSC" | "CSU" | null = null;
      for (const r of rows) {
        // 세로로 병합된 "구분" 칸은 첫 행에만 글자가 있으므로 빈 칸은 바로 위 행의 수준을 이어받는다.
        const level: "CSC" | "CSU" | null = (UNIT_LEVEL.exec(r[sc.level] ?? "")?.[1] as "CSC" | "CSU" | undefined) ?? lastLevel;
        const name = unitName(r[sc.name] ?? "");
        if (!level || !name) continue;
        lastLevel = level;
        if (level === "CSU" && lastCsc === null) {
          orphanCsu++;
          continue;
        }
        // 설계식별자는 규칙 형식의 설계(D) 식별자만 쓴다. 아니면(빈 칸·"해당없음"·형식이 다른 값) 넣을 때 규칙대로 새로 붙인다.
        const raw = sc.design >= 0 ? firstLine(r[sc.design] ?? "") : "";
        const designId = raw ? find(raw).find((f) => f.kind === "design") : undefined;
        if (raw && !designId) badDesignIds++;
        result.units.push({ level, name, designIdentifier: designId?.id ?? null, parent: level === "CSU" ? lastCsc : null });
        if (level === "CSC") lastCsc = result.units.length - 1;
        if (designId) addItem(designId, name, table.heading);
      }
    } else if (idColumns.filter(Boolean).length >= 2) {
      const kindsIn = new Set(ids.flat(2).map((f) => f.kind));
      if (kindsIn.has("requirement") && (kindsIn.has("design") || kindsIn.has("test"))) {
        kind = "trace";
        // 요구사항 열: 요구사항 식별자가 가장 많이 나온 열. 세로로 병합되어 빈 칸이면 위 행의 요구사항을 이어받는다.
        const reqCount = header.map((_, c) => ids.reduce((n, r) => n + (r[c] ?? []).filter((f) => f.kind === "requirement").length, 0));
        const reqCol = reqCount.indexOf(Math.max(...reqCount));
        let lastReqs: FoundId[] = [];
        ids.forEach((r, ri) => {
          const all = r.flat();
          const of = (k: Kind) => all.filter((f) => f.kind === k);
          for (const f of all) addItem(f, null, table.heading);
          const designs = of("design");
          const tests = of("test");
          let reqs: FoundId[] = of("requirement");
          if (reqs.length) lastReqs = reqs;
          else if (!(rows[ri][reqCol] ?? "").trim()) reqs = lastReqs;
          if (reqs.length * Math.max(designs.length, tests.length) > RECOGNIZE_LIMITS.linksPerRow)
            throw new RecognizeLimitError(`추적표 한 행의 연결이 너무 많습니다(${RECOGNIZE_LIMITS.linksPerRow}개 초과). 추적표의 형식을 확인하세요.`);
          for (const req of reqs) {
            // 데모·화면과 같은 규칙: 설계마다 연결 하나, 시험은 앞에서부터 짝지어 붙인다(남는 쪽은 상대 없이).
            for (let i = 0; i < Math.max(designs.length, tests.length); i++) {
              const link = { requirementId: req.id, designId: designs[i]?.id ?? null, testId: tests[i]?.id ?? null };
              const key = `${link.requirementId}|${link.designId}|${link.testId}`;
              if (!linkKeys.has(key)) {
                if (linkKeys.size >= RECOGNIZE_LIMITS.links) throw new RecognizeLimitError(`추적 연결이 너무 많습니다(${RECOGNIZE_LIMITS.links.toLocaleString()}개 초과). 문서를 나누어 가져오세요.`);
                linkKeys.add(key);
                result.links.push(link);
              }
            }
          }
        });
      }
    }
    if (kind === "other" && idColumns.some(Boolean)) {
      kind = "items";
      const idCol = idColumns.indexOf(true);
      const nameCol = header.findIndex((h, i) => i !== idCol && !idColumns[i] && NAME_HEADER.test(headerOf(h)) && (!/식별자/.test(h) || /식별자명/.test(headerOf(h))));
      rows.forEach((r, i) => {
        const found = ids[i][idCol] ?? [];
        for (const f of found) {
          // "표적정보 수신(R-RLY-IEIR-101)"처럼 식별자 칸에 이름이 같이 있으면 그것을, 없으면 이름 열의 첫 줄을 쓴다.
          const inline = found.length === 1 ? firstLine(r[idCol].replace(DASHES, "-").replace(f.raw, "").replace(/\(\s*\)/g, "")) : "";
          const name = inline || (nameCol >= 0 ? firstLine(r[nameCol] ?? "") : "") || null;
          addItem(f, name, table.heading);
        }
      });
    }
    result.tables.push({ heading: table.heading, kind, rows: rows.length });
  }
  result.items = [...items.values()].map((it) => ({ ...it, name: it.name ? it.name.slice(0, 500) : null }));
  if (orphanCsu) result.notes.push(`상위 CSC가 없는 CSU ${orphanCsu}개는 건너뛰었습니다.`);
  if (badDesignIds) result.notes.push(`식별자 규칙 형식이 아닌 설계식별자 ${badDesignIds}개는 쓰지 않고, 새 CSC/CSU면 규칙대로 붙입니다.`);
  return result;
}
