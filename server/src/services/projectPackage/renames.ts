import type { QueryableClient } from "../../db";
import { unprocessable } from "../../http";
import { ID_RULE_KIND } from "../idRuleTables";
import { isPortableRef } from "./common";
import { Row, SPECS } from "./spec";
import type { ImportOptions, ParsedPackage } from "./types";

// 가져올 때 이 서버의 다른 프로젝트와 겹치는 요구사항·설계·시험 식별자를 바꾸는 계획과, 글 속의 식별자를 함께 바꾸는 함수.
// 번호만 바꾸고 글을 두면 문서 본문·추적표가 다른 프로젝트의 항목을 가리키게 된다.

/** `${종류}:${파일의 식별자}` → 이 서버에서 쓸 식별자(바뀌는 것만) */
export type RenameMap = Map<string, string>;

type Db = Pick<QueryableClient, "query">;

/** 글 속의 식별자도 바꾸는 표. 기준선의 스냅숏은 그때의 기록이라 바꾸지 않는다. */
const TEXT_TABLES = new Set(["software_units", "document_sections", "section_tailoring_records", "requirement_items", "use_cases", "design_items", "test_cases"]);

/** 새로 바꿀 식별자를 미리 정한다(쓰기 없음). added는 이번에 새로 바꾸는 개수(전에 바꿔 기억한 것은 빼고) */
export async function planRenames(db: Db, pkg: ParsedPackage, opts: ImportOptions): Promise<{ map: RenameMap; added: number }> {
  const map: RenameMap = new Map();
  const target = opts.mode === "merge" ? opts.targetProjectId ?? null : null;
  const q = async (sql: string, params: unknown[]) => (await db.query(sql, params)).rows as Row[];
  let added = 0;
  for (const spec of SPECS) {
    if (!spec.ref || !isPortableRef(spec.ref) || !spec.projectCol) continue;
    const ids = (pkg.data.tables[spec.table] ?? []).map((r) => String(r.id ?? "")).filter(Boolean);
    const remembered = new Map<string, string>();
    if (target) for (const r of await q(`SELECT local_id, origin_id FROM entity_origins WHERE project_id = $1 AND entity_type = $2`, [target, spec.table])) remembered.set(String(r.origin_id), String(r.local_id));
    const reserved = new Set(ids);
    for (const gid of ids) {
      const known = remembered.get(gid);
      if (known) map.set(`${spec.ref}:${gid}`, known);
      const owner = (await q(`SELECT ${spec.projectCol} AS p FROM ${spec.table} WHERE ${spec.pk} = $1`, [known ?? gid]))[0];
      if (!owner || (target && String(owner.p) === target)) continue;
      // 식별자는 서버 전체에서 유일하다. 새 프로젝트로 가져올 때는 뒤에 -2, -3…을 붙이고, 합치기에서는 다른 프로젝트의 것이므로 거절한다.
      if (opts.mode !== "new") throw unprocessable(`식별자 ${gid}(${spec.table})는 이 서버의 다른 프로젝트에서 이미 사용 중이어서 합칠 수 없습니다.`);
      let n = 2;
      let alt = `${gid}-${n}`;
      while (reserved.has(alt) || (await q(`SELECT 1 AS x FROM ${spec.table} WHERE ${spec.pk} = $1`, [alt]))[0]) alt = `${gid}-${++n}`;
      reserved.add(alt);
      map.set(`${spec.ref}:${gid}`, alt);
      added++;
    }
  }
  return { map, added };
}

export interface TextRenamer {
  text: (v: unknown) => unknown;
  payload: (v: unknown) => unknown;
  row: (table: string, row: Row, cols: string[]) => void;
}

const escapeRe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 식별자 쌍으로 글을 바꾸는 함수를 만든다. 식별자가 더 긴 이름의 일부이면(UC-R-…, …-101-2) 바꾸지 않는다. */
export function textRenamer(pairs: Iterable<[string, string]>): TextRenamer {
  const to = new Map([...pairs].filter(([a, b]) => a !== b));
  const keys = [...to.keys()].sort((a, b) => b.length - a.length);
  const re = keys.length ? new RegExp(`(?<![A-Za-z0-9_]|[A-Za-z0-9_][-.])(?:${keys.map(escapeRe).join("|")})(?![A-Za-z0-9_]|[-.][A-Za-z0-9_])`, "g") : null;
  const walk = (v: unknown): unknown => {
    if (!re) return v;
    if (typeof v === "string") return v.replace(re, (m) => to.get(m)!);
    if (Array.isArray(v)) return v.map(walk);
    // 날짜 등 일반 객체가 아닌 값은 그대로 둔다
    if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return {
    text: walk,
    payload: (v) => {
      if (!re) return v;
      if (typeof v === "string") {
        try {
          return JSON.stringify(renamePayload(JSON.parse(v), walk));
        } catch {
          return v; // 모양이 틀린 내용은 뒤의 검사가 거절한다
        }
      }
      return renamePayload(v, walk);
    },
    row: (table, row, cols) => {
      if (re && TEXT_TABLES.has(table)) for (const c of cols) row[c] = walk(row[c]);
    },
  };
}

/** 식별자 규칙 표의 "사례"는 실제 항목이 아니라 형식을 보이는 것이라 바꾸지 않는다. */
function renamePayload(v: unknown, walk: (x: unknown) => unknown): unknown {
  const kind = (v as { generator?: { kind?: string } } | null)?.generator?.kind;
  return kind === ID_RULE_KIND ? v : walk(v);
}

/** 가져오기 계획에서 글을 바꾸는 함수를 만든다. 종류가 달라도 글자가 같은 식별자는 먼저 나온 것을 따른다. */
export function renamerOf(map: RenameMap): TextRenamer {
  const pairs = new Map<string, string>();
  for (const [key, alt] of map) {
    const gid = key.slice(key.indexOf(":") + 1);
    if (!pairs.has(gid)) pairs.set(gid, alt);
  }
  return textRenamer(pairs);
}
