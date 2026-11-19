import { QueryableClient } from "../db";
import { loadAllocations } from "./requirementAllocations";
import { loadParents } from "./requirementParents";
import { subcategoryOf } from "./requirementSections";
import { normalizeSpec, stepNumbers } from "./testSpec";
import { methodLabels } from "./verification";

// 요구사항 기준선: 검토회의(SRR·SFR·SSR·PDR·CDR·TRR) 시점의 요구사항·시험·연결을 통째로 남기고, 지금 자료와 비교한다.
// 기준선은 기록이므로 지우거나 고치지 않는다. 기준선을 고정한 뒤에도 편집은 막지 않고, 바뀐 것을 비교로 보여 준다
// (변경 요청 절차는 넣지 않았다 — history.md 2026-11-17).
// 스냅숏은 사람이 읽는 값(제목·검증 방법 이름·CSC/CSU 이름·시험 식별자)으로 저장해 구성이 바뀌어도 그때의 모습을 보여 준다.
// 식별자를 바꾼 요구사항은 "삭제 + 추가"로 보인다.

type Db = Pick<QueryableClient, "query">;

/** 비교하는 칸(이름 → 사람이 읽는 이름) */
const REQ_FIELDS = {
  category: "기능구분", csci: "CSCI", title: "제목", description: "본문", source: "출처", sourceRef: "출처 항목", subcategory: "세부 구분",
  verification: "검증 방법", parents: "상위 요구사항", allocation: "할당 CSC/CSU", designOverview: "구현 개요", designDecisions: "설계결정사항", tests: "시험",
} as const;
const TEST_FIELDS = { category: "기능구분", csci: "CSCI", name: "시험명", purpose: "개요 및 목적", procedure: "시험 절차", criteria: "평가 기준", requirements: "확인하는 요구사항" } as const;

type ReqSnap = Record<keyof typeof REQ_FIELDS, string> & { id: string };
type TestSnap = Record<keyof typeof TEST_FIELDS, string> & { id: string };
export interface Snapshot {
  version: 1;
  requirements: ReqSnap[];
  tests: TestSnap[];
}

const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v)).trim();
const list = (v: string[] | undefined) => [...new Set(v ?? [])].sort().join(", ");

/** 지금 자료의 스냅숏 */
export async function takeSnapshot(db: Db, projectId: string): Promise<Snapshot> {
  const devices = new Map(((await db.query(`SELECT id, name FROM devices WHERE project_id = $1`, [projectId])).rows as { id: string; name: string }[]).map((d) => [d.id, d.name]));
  const units = new Map(
    ((await db.query(`SELECT su.id, su.level, su.name FROM software_units su JOIN devices d ON d.id = su.device_id WHERE d.project_id = $1`, [projectId])).rows as { id: string; level: string; name: string }[]).map((u) => [u.id, `${u.level} ${u.name}`])
  );
  const parents = await loadParents(db, projectId);
  const allocations = await loadAllocations(db, projectId);
  const links = (
    await db.query(`SELECT tl.requirement_id AS r, tl.test_id AS t FROM traceability_links tl JOIN requirement_items ri ON ri.id = tl.requirement_id WHERE ri.project_id = $1 AND tl.test_id IS NOT NULL`, [projectId])
  ).rows as { r: string; t: string }[];
  const testsOf = new Map<string, string[]>();
  const reqsOf = new Map<string, string[]>();
  for (const l of links) {
    (testsOf.get(l.r) ?? testsOf.set(l.r, []).get(l.r)!).push(l.t);
    (reqsOf.get(l.t) ?? reqsOf.set(l.t, []).get(l.t)!).push(l.r);
  }
  const reqs = (await db.query(`SELECT * FROM requirement_items WHERE project_id = $1 ORDER BY id`, [projectId])).rows as Record<string, unknown>[];
  const tests = (await db.query(`SELECT * FROM test_cases WHERE project_id = $1 ORDER BY id`, [projectId])).rows as Record<string, unknown>[];
  return {
    version: 1,
    requirements: reqs.map((r) => {
      const id = String(r.id);
      return {
        id,
        category: str(r.category),
        csci: r.device_id ? devices.get(String(r.device_id)) ?? String(r.device_id) : "",
        title: str(r.title),
        description: str(r.description),
        source: str(r.source),
        sourceRef: str(r.source_ref),
        subcategory: subcategoryOf(String(r.category), (r.subcategory as string | null) ?? null).label,
        verification: methodLabels(r.verification_methods as string | null),
        parents: list(parents.get(id)),
        allocation: list((allocations.get(id) ?? []).map((u) => units.get(u) ?? u)),
        designOverview: str(r.design_overview),
        designDecisions: str(r.design_decisions),
        tests: list(testsOf.get(id)),
      };
    }),
    tests: tests.map((t) => {
      const id = String(t.id);
      const spec = normalizeSpec(t.test_spec);
      const numbers = stepNumbers(spec.steps);
      return {
        id,
        category: str(t.category),
        csci: t.device_id ? devices.get(String(t.device_id)) ?? String(t.device_id) : "",
        name: str(t.description),
        purpose: str(t.purpose),
        procedure: spec.steps.map((s, i) => `${numbers[i]}. ${s.procedure.trim()}`).join("\n"),
        criteria: spec.criteria.map((c) => c.trim()).filter(Boolean).join("\n"),
        requirements: list(reqsOf.get(id)),
      };
    }),
  };
}

/** 저장된(또는 이전 파일에서 온) 스냅숏을 알려진 칸의 글자 값으로만 맞춘다. */
export function normalizeSnapshot(raw: unknown): Snapshot {
  const o = (raw && typeof raw === "object" ? raw : {}) as { requirements?: unknown; tests?: unknown };
  const pick = <K extends string>(rows: unknown, fields: readonly K[]) =>
    (Array.isArray(rows) ? rows : []).filter((r) => r && typeof r === "object" && typeof (r as { id?: unknown }).id === "string").slice(0, 20000)
      .map((r) => Object.fromEntries([["id", String((r as { id: string }).id)], ...fields.map((f) => [f, str((r as Record<string, unknown>)[f]).slice(0, 40000)])])) as (Record<K, string> & { id: string })[];
  return {
    version: 1,
    requirements: pick(o.requirements, Object.keys(REQ_FIELDS) as (keyof typeof REQ_FIELDS)[]),
    tests: pick(o.tests, Object.keys(TEST_FIELDS) as (keyof typeof TEST_FIELDS)[]),
  };
}

export interface FieldChange {
  field: string;
  label: string;
  before: string;
  after: string;
}
export interface ItemChange {
  id: string;
  kind: "added" | "removed" | "changed";
  /** 사람이 알아보는 이름(제목·시험명) */
  name: string;
  changes: FieldChange[];
}
export interface BaselineDiff {
  requirements: ItemChange[];
  tests: ItemChange[];
  summary: { added: number; removed: number; changed: number };
}

function diffRows<T extends { id: string }>(before: T[], after: T[], fields: Record<string, string>, nameOf: (r: T) => string): ItemChange[] {
  const old = new Map(before.map((r) => [r.id, r]));
  const cur = new Map(after.map((r) => [r.id, r]));
  const out: ItemChange[] = [];
  for (const r of after) {
    const o = old.get(r.id);
    if (!o) {
      out.push({ id: r.id, kind: "added", name: nameOf(r), changes: [] });
      continue;
    }
    const changes = Object.entries(fields)
      .filter(([f]) => (o as Record<string, string>)[f] !== (r as Record<string, string>)[f])
      .map(([field, label]) => ({ field, label, before: (o as Record<string, string>)[field] ?? "", after: (r as Record<string, string>)[field] ?? "" }));
    if (changes.length) out.push({ id: r.id, kind: "changed", name: nameOf(r), changes });
  }
  for (const o of before) if (!cur.has(o.id)) out.push({ id: o.id, kind: "removed", name: nameOf(o), changes: [] });
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

export function diffSnapshots(before: Snapshot, after: Snapshot): BaselineDiff {
  const requirements = diffRows(before.requirements, after.requirements, REQ_FIELDS, (r) => r.title || r.description.split("\n")[0] || "");
  const tests = diffRows(before.tests, after.tests, TEST_FIELDS, (t) => t.name);
  const all = [...requirements, ...tests];
  return { requirements, tests, summary: { added: all.filter((c) => c.kind === "added").length, removed: all.filter((c) => c.kind === "removed").length, changed: all.filter((c) => c.kind === "changed").length } };
}
