import { QueryableClient } from "../db";
import { conflict, unprocessable } from "../http";
import { createSerial } from "./concurrency";

// 요구사항·설계·시험 식별자의 부여 규칙(SRS 1.2.3.1, SDD 1.2.3.1, STD 1.2.3.1의 "식별자 형식")을 한곳에 둔다.
//
//   식별자  = {종류 접두어}-{장비명}-{기능구분}-{일련번호 3자리}        예) R-SRV-SFR-101, D-SRV-SFR-100, T-SRV-SFR-101
//   종류    = 요구사항 R · 설계 D · 시험 T (프로젝트 규칙에서 바꿀 수 있다)
//   장비명  = CSCI 식별용 약어(devices.id_code). CSCI를 지정하지 않은(체계 수준) 항목은 프로젝트 장비약어
//   기능구분 = 세 문서가 공통으로 쓰는 7종(SFR·IEIR·IDR·SSR·ECRR·SQR·ETR)
//   일련번호 = CSCI(장비)별 세 자리. 백자리 = CSC 순번(1~9, CSCI 직속·체계 수준은 0), 십·일자리 = 그 안의 일련(01~99)
//              구조 설계: CSC = k00, CSU = k00 + j. 한 구간이 차면 같은 CSCI의 빈 번호를 쓰고, 그래도 없으면 409.

export type Kind = "requirement" | "design" | "test";
export const KINDS: readonly Kind[] = ["requirement", "design", "test"];
export const KIND_LABELS: Record<Kind, string> = { requirement: "요구사항", design: "설계", test: "시험" };

export const FUNCTION_CODES = [
  { code: "SFR", label: "소프트웨어기능", note: "Software Functional Requirement" },
  { code: "IEIR", label: "내·외부 인터페이스", note: "Internal & Extend Interface Requirement" },
  { code: "IDR", label: "내부 데이터처리", note: "Internal Data Requirement" },
  { code: "SSR", label: "안전 및 보안", note: "Safety & Security Requirement" },
  { code: "ECRR", label: "환경 및 컴퓨터자원", note: "Environment & Computer Resource Requirement" },
  { code: "SQR", label: "소프트웨어품질(신뢰성 포함)", note: "Software Quality Requirement" },
  { code: "ETR", label: "기타(인원, 교육, 군수 등)", note: "Etc Requirement" },
] as const;
export type FunctionCode = (typeof FUNCTION_CODES)[number]["code"];
export const FUNCTION_CODE_LIST = FUNCTION_CODES.map((f) => f.code) as [FunctionCode, ...FunctionCode[]];
export const DEFAULT_CATEGORY: FunctionCode = "SFR";

export interface IdRules {
  prefixes: Record<Kind, string>;
  separator: "-" | "_";
}
export const DEFAULT_RULES: IdRules = { prefixes: { requirement: "R", design: "D", test: "T" }, separator: "-" };

export function normalizeRules(raw: unknown): IdRules {
  const r = (typeof raw === "string" ? safeJson(raw) : raw) as Partial<IdRules> | null | undefined;
  return {
    prefixes: { ...DEFAULT_RULES.prefixes, ...r?.prefixes },
    separator: r?.separator === "_" ? "_" : "-",
  };
}
const safeJson = (s: string) => {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};

/** 규칙 검증: 접두어는 영문 대문자 1~4자이고 서로 달라야 한다. */
export function validateRules(rules: IdRules): void {
  const list = KINDS.map((k) => rules.prefixes[k]);
  if (list.some((p) => !/^[A-Z]{1,4}$/.test(p))) throw unprocessable("식별자 접두어는 영문 대문자 1~4자여야 합니다.");
  if (new Set(list).size !== list.length) throw unprocessable("요구사항·설계·시험의 접두어는 서로 달라야 합니다.");
}

export const CODE_PATTERN = /^[A-Z0-9]{1,10}$/;

/** 체계 수준 장비명: 프로젝트 장비약어에서 괄호 앞 영문·숫자만("VCS(Validation C2 System)" → "VCS"). 없으면 SYS. */
export function systemToken(deviceAbbr: string | null | undefined): string {
  const head = String(deviceAbbr ?? "").split("(")[0].replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 10);
  return head || "SYS";
}
/** 약어를 정하지 않았을 때의 CSCI 장비명: 장비 식별자의 첫 마디("VAL-HW-001" → "VAL"). */
export function autoDeviceToken(deviceId: string): string {
  return deviceId.split(/[^A-Za-z0-9]+/).find(Boolean)?.toUpperCase().slice(0, 10) || "DEV";
}
/** CSCI 장비명: 지정한 약어, 없으면 장비 식별자의 첫 마디. 화면은 장비 응답의 code·autoCode로 받는다(규칙은 여기 하나). */
export function deviceToken(dev: { id: string; idCode?: string | null }): string {
  return dev.idCode || autoDeviceToken(dev.id);
}

export const formatId = (rules: IdRules, kind: Kind, token: string, category: string, n: number) =>
  [rules.prefixes[kind], token, category, String(n).padStart(3, "0")].join(rules.separator);

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export interface ParsedId {
  prefix: string;
  token: string;
  category: string;
  n: number;
}
/** 식별자를 규칙의 형식으로 해석한다. 형식에 맞지 않으면 null. */
export function parseId(rules: IdRules, id: string): ParsedId | null {
  const s = esc(rules.separator);
  const m = new RegExp(`^([A-Z]{1,4})${s}([A-Z0-9]{1,10})${s}(${FUNCTION_CODE_LIST.join("|")})${s}(\\d{3,})$`).exec(id);
  return m ? { prefix: m[1], token: m[2], category: m[3], n: Number(m[4]) } : null;
}

type Db = Pick<QueryableClient, "query">;
const q = async (db: Db, sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows as Record<string, any>[];

export const TABLES: Record<Kind, string> = { requirement: "requirement_items", design: "design_items", test: "test_cases" };

export async function loadRules(db: Db, projectId: string): Promise<{ rules: IdRules; system: string; projectName: string }> {
  const p = (await q(db, `SELECT id_rules, device_abbr, name FROM projects WHERE id = $1`, [projectId]))[0];
  return { rules: normalizeRules(p?.id_rules), system: systemToken(p?.device_abbr), projectName: String(p?.name ?? "") };
}

export interface UnitRow {
  id: string;
  deviceId: string;
  parentUnitId: string | null;
  level: "CSC" | "CSU";
  name: string;
  designIdentifier: string | null;
}
export async function loadUnits(db: Db, projectId: string): Promise<UnitRow[]> {
  return (await q(
    db,
    `SELECT su.id, su.device_id AS "deviceId", su.parent_unit_id AS "parentUnitId", su.level, su.name, su.design_identifier AS "designIdentifier"
     FROM software_units su JOIN devices d ON d.id = su.device_id WHERE d.project_id = $1
     ORDER BY su.device_id, su.order_index, su.created_at, su.name`,
    [projectId]
  )) as UnitRow[];
}

/** 구성 항목(CSC 또는 CSU)이 속한 CSC의 백자리(1~9). 설계식별자가 규칙에 맞으면 그 번호의 백자리, 아니면 같은 CSCI에서의 CSC 순번. 정할 수 없으면 0. */
export function bucketOfUnit(rules: IdRules, units: UnitRow[], unitId: string | null | undefined): number {
  if (!unitId) return 0;
  const unit = units.find((u) => u.id === unitId);
  if (!unit) return 0;
  const csc = unit.level === "CSC" ? unit : units.find((u) => u.id === unit.parentUnitId);
  if (!csc) return 0;
  const parsed = csc.designIdentifier ? parseId(rules, csc.designIdentifier) : null;
  if (parsed && parsed.n >= 100 && parsed.n <= 999) return Math.floor(parsed.n / 100);
  const rank = units.filter((u) => u.deviceId === csc.deviceId && u.level === "CSC").findIndex((u) => u.id === csc.id) + 1;
  return rank >= 1 && rank <= 9 ? rank : 0;
}

/** 이미 쓰인 일련번호들(전체 프로젝트: 식별자는 서버 전체에서 유일하다). */
export async function usedNumbers(db: Db, rules: IdRules, kind: Kind, token: string, category: string): Promise<Set<number>> {
  const prefix = [rules.prefixes[kind], token, category, ""].join(rules.separator);
  // LIKE는 구분 기호("_")가 와일드카드라서 접두어 비교(substr)로 찾는다.
  const rows = await q(db, `SELECT id FROM ${TABLES[kind]} WHERE substr(id, 1, ${prefix.length}) = $1`, [prefix]);
  const out = new Set<number>();
  for (const r of rows) {
    const tail = String(r.id).slice(prefix.length);
    if (/^\d{3,}$/.test(tail)) out.add(Number(tail));
  }
  return out;
}

/** 구간(백자리 bucket)에서 가장 작은 빈 번호. 구간이 가득 차면 001~999에서 빈 번호, 그래도 없으면 409. */
export function pickNumber(used: Set<number>, bucket: number): number {
  const lo = bucket * 100 + 1;
  for (let n = lo; n <= bucket * 100 + 99; n++) if (!used.has(n)) return n;
  for (let n = 1; n <= 999; n++) if (!used.has(n)) return n;
  throw conflict("이 장비·기능구분에서 쓸 수 있는 일련번호(001~999)가 모두 사용 중입니다. 다른 기능구분이나 CSCI를 선택하세요.");
}

export interface Assignment {
  category?: string | null;
  deviceId?: string | null;
  unitId?: string | null;
}

/** 다음 식별자(저장하지 않는다). */
// 번호를 고르고 행을 넣기까지를 프로젝트마다 하나씩 한다(동시에 만들면 같은 번호를 고른다). 서버 한 대 전제.
const serialByProject = createSerial();
/** 새 식별자를 매기는 일(nextId → INSERT)을 이 안에서 한다. 식별자를 받은 요청(given)은 기다리지 않는다. */
export const assigningIds = <T>(projectId: string, given: string | undefined | null, fn: () => Promise<T>): Promise<T> =>
  given ? fn() : serialByProject(projectId, fn);

export async function nextId(db: Db, projectId: string, kind: Kind, a: Assignment): Promise<string> {
  const { rules, system } = await loadRules(db, projectId);
  const category = a.category || DEFAULT_CATEGORY;
  const units = a.unitId ? await loadUnits(db, projectId) : [];
  const unit = a.unitId ? units.find((u) => u.id === a.unitId) : undefined;
  const deviceId = unit?.deviceId ?? a.deviceId ?? null;
  let token = system;
  if (deviceId) {
    const dev = (await q(db, `SELECT id, id_code AS "idCode" FROM devices WHERE id = $1 AND project_id = $2`, [deviceId, projectId]))[0];
    if (dev) token = deviceToken(dev as { id: string; idCode: string | null });
  }
  const used = await usedNumbers(db, rules, kind, token, category);
  // 요구사항 기준선에 든 식별자는 지금 지워졌어도 다시 쓰지 않는다(기준선 비교에서 다른 항목이 "변경"으로 보이지 않게).
  if (kind !== "design") {
    const prefix = [rules.prefixes[kind], token, category, ""].join(rules.separator);
    for (const id of await baselineIds(db, projectId, kind)) {
      const tail = id.startsWith(prefix) ? id.slice(prefix.length) : "";
      if (/^\d{3,}$/.test(tail)) used.add(Number(tail));
    }
  }
  return formatId(rules, kind, token, category, pickNumber(used, bucketOfUnit(rules, units, a.unitId)));
}

// 기준선은 고치거나 지우지 않는 기록이라 기준선 id별로 식별자 목록을 기억해 둔다(엑셀 올리기처럼 nextId를 여러 번 불러도 스냅숏을 한 번만 읽는다).
const baselineIdCache = new Map<string, { requirement: string[]; test: string[] }>();

/** 이 프로젝트의 요구사항 기준선에 든 요구사항·시험 식별자. */
async function baselineIds(db: Db, projectId: string, kind: "requirement" | "test"): Promise<string[]> {
  const ids = (await q(db, `SELECT id FROM requirement_baselines WHERE project_id = $1`, [projectId])).map((r) => String(r.id));
  const out: string[] = [];
  for (const bid of ids) {
    let hit = baselineIdCache.get(bid);
    if (!hit) {
      const raw = (await q(db, `SELECT snapshot FROM requirement_baselines WHERE id = $1`, [bid]))[0]?.snapshot;
      const snap = (typeof raw === "string" ? JSON.parse(raw) : raw) as { requirements?: { id?: unknown }[]; tests?: { id?: unknown }[] } | null;
      const idsOf = (list: unknown) => (Array.isArray(list) ? list.map((x) => String((x as { id?: unknown })?.id ?? "")).filter(Boolean) : []);
      hit = { requirement: idsOf(snap?.requirements), test: idsOf(snap?.tests) };
      if (baselineIdCache.size > 1000) baselineIdCache.clear();
      baselineIdCache.set(bid, hit);
    }
    out.push(...hit[kind]);
  }
  return out;
}

/** 새 CSC/CSU의 설계식별자(구조 설계, 기능구분 SFR): CSC = k00, CSU = k00 + j. */
export async function nextUnitDesignId(db: Db, projectId: string, unit: { deviceId: string; level: "CSC" | "CSU"; parentUnitId: string | null }): Promise<string> {
  const { rules } = await loadRules(db, projectId);
  const dev = (await q(db, `SELECT id, id_code AS "idCode" FROM devices WHERE id = $1`, [unit.deviceId]))[0] as { id: string; idCode: string | null };
  const token = deviceToken(dev);
  const used = await usedNumbers(db, rules, "design", token, DEFAULT_CATEGORY);
  if (unit.level === "CSC") {
    for (let h = 1; h <= 9; h++) if (!used.has(h * 100)) return formatId(rules, "design", token, DEFAULT_CATEGORY, h * 100);
    return formatId(rules, "design", token, DEFAULT_CATEGORY, pickNumber(used, 0));
  }
  const parent = (await q(db, `SELECT design_identifier AS d FROM software_units WHERE id = $1`, [unit.parentUnitId]))[0];
  const parsed = parent?.d ? parseId(rules, String(parent.d)) : null;
  const h = parsed && parsed.n >= 100 && parsed.n <= 999 && parsed.n % 100 === 0 ? parsed.n / 100 : 0;
  return formatId(rules, "design", token, DEFAULT_CATEGORY, pickNumber(used, h));
}

// ───────────── 식별자 바꾸기(참조를 함께 옮긴다) ─────────────

const COPY_COLUMNS: Record<Kind, string> = {
  requirement: "project_id, category, description, device_id, software_unit_id, created_at, title, source, subcategory, design_overview, design_decisions, source_ref, verification_methods",
  design: "project_id, type, description, category, device_id, software_unit_id, created_at",
  test: "project_id, status, description, category, device_id, software_unit_id, created_at, purpose, assumptions, problems, test_date, test_place, tester, witness, result_summary, test_spec",
};
const LINK_COLUMN: Record<Kind, string> = { requirement: "requirement_id", design: "design_id", test: "test_id" };

/** 기본키(식별자)를 바꾼다: 새 행을 만들고 연결·하위 요구사항을 옮긴 뒤 옛 행을 지운다. 새 식별자가 이미 있으면 409. */
export async function renameItem(db: Db, kind: Kind, projectId: string, oldId: string, newId: string): Promise<void> {
  if (oldId === newId) return;
  const t = TABLES[kind];
  if (!(await q(db, `SELECT 1 AS x FROM ${t} WHERE id = $1 AND project_id = $2`, [oldId, projectId]))[0]) throw unprocessable(`바꿀 식별자를 찾을 수 없습니다: ${oldId}`);
  if ((await q(db, `SELECT 1 AS x FROM ${t} WHERE id = $1`, [newId]))[0]) throw conflict(`이미 있는 식별자입니다: ${newId}`);
  const parent = kind === "requirement" ? (await q(db, `SELECT parent_requirement_id AS p FROM requirement_items WHERE id = $1`, [oldId]))[0]?.p ?? null : null;
  await db.query(`INSERT INTO ${t} (id, ${COPY_COLUMNS[kind]}) SELECT $1, ${COPY_COLUMNS[kind]} FROM ${t} WHERE id = $2`, [newId, oldId]);
  if (kind === "requirement") await db.query(`UPDATE requirement_items SET parent_requirement_id = $1 WHERE parent_requirement_id = $2`, [newId, oldId]);
  await db.query(`UPDATE traceability_links SET ${LINK_COLUMN[kind]} = $1 WHERE ${LINK_COLUMN[kind]} = $2`, [newId, oldId]);
  if (kind === "requirement") {
    await db.query(`UPDATE requirement_use_cases SET requirement_id = $1 WHERE requirement_id = $2`, [newId, oldId]);
    // 상위 요구사항 목록(여러 개)의 양쪽 참조
    await db.query(`UPDATE requirement_parents SET requirement_id = $1 WHERE requirement_id = $2`, [newId, oldId]);
    await db.query(`UPDATE requirement_parents SET parent_requirement_id = $1 WHERE parent_requirement_id = $2`, [newId, oldId]);
  }
  // 이 항목에서 자동으로 만든 문서 절(SRS 2.2.n, STD 7.n)도 새 식별자를 따라간다.
  if (kind !== "design") {
    await db.query(
      `UPDATE document_sections SET generated_key = $1 WHERE generated_key = $2 AND generated_kind LIKE $3 AND project_document_id IN (SELECT id FROM project_documents WHERE project_id = $4)`,
      [newId, oldId, kind === "requirement" ? "req-%" : "test-%", projectId]
    );
  }
  await db.query(`DELETE FROM ${t} WHERE id = $1`, [oldId]);
  if (kind === "requirement" && parent) await db.query(`UPDATE requirement_items SET parent_requirement_id = $1 WHERE id = $2`, [parent === oldId ? newId : parent, newId]);
}

// ───────────── 점검 · 일괄 재부여 ─────────────

interface ItemRow {
  id: string;
  kind: Kind;
  category: string | null;
  deviceId: string | null;
  unitId: string | null;
  createdAt: unknown;
  parent?: string | null;
}

async function loadItems(db: Db, projectId: string): Promise<ItemRow[]> {
  const out: ItemRow[] = [];
  for (const kind of KINDS) {
    const rows = await q(
      db,
      `SELECT id, category, device_id AS "deviceId", software_unit_id AS "unitId", created_at AS "createdAt" FROM ${TABLES[kind]} WHERE project_id = $1 ORDER BY created_at, id`,
      [projectId]
    );
    for (const r of rows) out.push({ ...(r as Omit<ItemRow, "kind">), kind });
  }
  return out;
}

export interface Violation {
  kind: Kind;
  id: string;
  reason: string;
  expected?: string;
}

/** 지금 식별자가 규칙에 맞는지 점검한다(형식, 종류 접두어, 장비명, 기능구분). */
export async function checkIdentifiers(db: Db, projectId: string) {
  const { rules, system } = await loadRules(db, projectId);
  const devices = (await q(db, `SELECT id, id_code AS "idCode", name FROM devices WHERE project_id = $1`, [projectId])) as { id: string; idCode: string | null; name: string }[];
  const tokenOf = new Map(devices.map((d) => [d.id, deviceToken(d)]));
  const items = await loadItems(db, projectId);
  const violations: Violation[] = [];
  for (const it of items) {
    const p = parseId(rules, it.id);
    if (!p) {
      violations.push({ kind: it.kind, id: it.id, reason: `형식이 맞지 않습니다(${rules.prefixes[it.kind]}${rules.separator}장비명${rules.separator}기능구분${rules.separator}000)` });
      continue;
    }
    if (p.prefix !== rules.prefixes[it.kind]) violations.push({ kind: it.kind, id: it.id, reason: `${KIND_LABELS[it.kind]} 식별자의 접두어는 ${rules.prefixes[it.kind]}입니다` });
    const token = it.deviceId ? tokenOf.get(it.deviceId) ?? system : system;
    if (p.token !== token) violations.push({ kind: it.kind, id: it.id, reason: `장비명이 ${token}이어야 합니다(${it.deviceId ? "지정한 CSCI" : "체계 수준"})` });
    if (it.category && p.category !== it.category) violations.push({ kind: it.kind, id: it.id, reason: `기능구분이 ${it.category}이어야 합니다` });
  }
  const dupTokens = [...new Map([...tokenOf.entries()].map(([, t]) => [t, devices.filter((d) => tokenOf.get(d.id) === t)])).values()].filter((g) => g.length > 1);
  return {
    total: items.length,
    violations,
    duplicateDeviceCodes: dupTokens.map((g) => ({ code: tokenOf.get(g[0].id)!, devices: g.map((d) => d.name) })),
  };
}

export interface RenumberChange {
  kind: Kind | "unit";
  oldId: string;
  newId: string;
  label?: string;
}

/**
 * 모든 식별자를 규칙대로 다시 매긴 계획. 구조 설계(CSC/CSU)는 설계식별자와 설계 항목을 만들거나 맞추고,
 * 나머지는 CSCI·기능구분별로 구간(CSC)에 맞춰 번호를 붙인다(기존 순서 유지).
 */
export async function planRenumber(db: Db, projectId: string) {
  const { rules, system } = await loadRules(db, projectId);
  const devices = (await q(db, `SELECT id, id_code AS "idCode" FROM devices WHERE project_id = $1`, [projectId])) as { id: string; idCode: string | null }[];
  const tokenOf = new Map(devices.map((d) => [d.id, deviceToken(d)]));
  const units = await loadUnits(db, projectId);
  const items = await loadItems(db, projectId);
  const ownIds = new Set(items.map((i) => i.id));
  // 다른 프로젝트가 쓰는 식별자는 피한다(서버 전체에서 유일)
  const foreign = new Set<string>();
  for (const kind of KINDS) for (const r of await q(db, `SELECT id FROM ${TABLES[kind]} WHERE project_id <> $1`, [projectId])) foreign.add(String(r.id));

  const taken = new Set<string>(); // 이번 계획에서 이미 배정한 새 식별자
  const assign = (kind: Kind, token: string, category: string, preferred: number): string => {
    const used = new Set<number>();
    const prefix = [rules.prefixes[kind], token, category, ""].join(rules.separator);
    for (const id of [...taken, ...foreign]) if (id.startsWith(prefix) && /^\d{3,}$/.test(id.slice(prefix.length))) used.add(Number(id.slice(prefix.length)));
    const id = formatId(rules, kind, token, category, pickNumber(used, preferred));
    taken.add(id);
    return id;
  };

  const changes: RenumberChange[] = [];
  const unitDesign = new Map<string, string>(); // 구성 단위 id → 새 설계식별자
  // 1) 구조 설계: CSCI별로 CSC k00, CSU k00+j
  for (const dev of devices) {
    const token = tokenOf.get(dev.id)!;
    const cscs = units.filter((u) => u.deviceId === dev.id && u.level === "CSC");
    for (const [i, csc] of cscs.entries()) {
      const h = i < 9 ? i + 1 : 0;
      const id = h ? (taken.add(formatId(rules, "design", token, DEFAULT_CATEGORY, h * 100)), formatId(rules, "design", token, DEFAULT_CATEGORY, h * 100)) : assign("design", token, DEFAULT_CATEGORY, 0);
      unitDesign.set(csc.id, id);
      for (const csu of units.filter((u) => u.parentUnitId === csc.id)) unitDesign.set(csu.id, assign("design", token, DEFAULT_CATEGORY, h));
    }
  }
  // 2) 나머지 식별자(구조 설계 항목은 위에서 정한 번호를 쓴다)
  const designByUnit = new Map(items.filter((i) => i.kind === "design" && i.unitId).map((i) => [i.unitId!, i]));
  const reqCategory = new Map<string, string>();
  const linkRows = await q(db, `SELECT tl.requirement_id AS r, tl.test_id AS t FROM traceability_links tl JOIN requirement_items ri ON ri.id = tl.requirement_id WHERE ri.project_id = $1 AND tl.test_id IS NOT NULL`, [projectId]);
  for (const it of items.filter((i) => i.kind === "requirement")) reqCategory.set(it.id, it.category ?? DEFAULT_CATEGORY);
  const testCategory = new Map<string, string>();
  for (const l of linkRows) if (!testCategory.has(String(l.t))) testCategory.set(String(l.t), reqCategory.get(String(l.r)) ?? DEFAULT_CATEGORY);

  const renames = new Map<string, string>(); // `${kind}:${old}` → new
  for (const it of items) {
    const key = `${it.kind}:${it.id}`;
    const category = (it.kind === "test" ? it.category ?? testCategory.get(it.id) : it.category) || DEFAULT_CATEGORY;
    const devId = it.deviceId ?? (it.unitId ? units.find((u) => u.id === it.unitId)?.deviceId ?? null : null);
    if (it.kind === "design" && it.unitId && unitDesign.has(it.unitId)) {
      renames.set(key, unitDesign.get(it.unitId)!);
      continue;
    }
    const token = devId ? tokenOf.get(devId) ?? system : system;
    renames.set(key, assign(it.kind, token, category, bucketOfUnit(rules, units.map((u) => ({ ...u, designIdentifier: unitDesign.get(u.id) ?? u.designIdentifier })), it.unitId)));
  }
  for (const it of items) {
    const next = renames.get(`${it.kind}:${it.id}`)!;
    if (next !== it.id) changes.push({ kind: it.kind, oldId: it.id, newId: next });
  }
  // 설계 항목이 없는 구성 단위는 새 설계 항목을 만든다(구조 설계 식별자).
  const creates = units.filter((u) => !designByUnit.has(u.id) && unitDesign.has(u.id)).map((u) => ({ unit: u, id: unitDesign.get(u.id)! }));
  for (const c of creates) changes.push({ kind: "design", oldId: "(새로 만듦)", newId: c.id, label: `${c.unit.level} ${c.unit.name}` });
  for (const u of units) {
    const next = unitDesign.get(u.id);
    if (next && u.designIdentifier !== next) changes.push({ kind: "unit", oldId: u.designIdentifier ?? "(없음)", newId: next, label: `${u.level} ${u.name}` });
  }
  return { rules, changes, renames, unitDesign, creates, ownIds };
}

/** 계획을 실행한다. 이름이 겹치는 교환이 있어도 되도록 임시 식별자를 거쳐 두 단계로 옮긴다. 호출한 쪽이 트랜잭션을 연다. */
export async function applyRenumber(db: Db, projectId: string, plan: Awaited<ReturnType<typeof planRenumber>>): Promise<void> {
  const moves = [...plan.renames.entries()].map(([key, next]) => ({ kind: key.slice(0, key.indexOf(":")) as Kind, old: key.slice(key.indexOf(":") + 1), next })).filter((m) => m.old !== m.next);
  const stamp = Date.now();
  const tmp = (i: number) => `~tmp~${i}~${stamp}`;
  for (const [i, m] of moves.entries()) await renameItem(db, m.kind, projectId, m.old, tmp(i));
  for (const [i, m] of moves.entries()) await renameItem(db, m.kind, projectId, tmp(i), m.next);
  for (const [unitId, id] of plan.unitDesign) await db.query(`UPDATE software_units SET design_identifier = $1 WHERE id = $2`, [id, unitId]);
  for (const c of plan.creates) {
    await db.query(`INSERT INTO design_items (id, project_id, type, description, category, device_id, software_unit_id) VALUES ($1,$2,'STRUCTURE',$3,$4,$5,$6)`, [c.id, projectId, c.unit.name, DEFAULT_CATEGORY, c.unit.deviceId, c.unit.id]);
  }
}

// ───────────── Use Case 식별자 ─────────────

export const USE_CASE_PREFIX = "UC";

/** 다음 Use Case 식별자: UC-{CSCI 약어}-{기능구분}-{NNN}. 프로젝트 안에서 빈 번호 가운데 가장 작은 것(Use Case 식별자는 프로젝트 안에서만 유일하다). */
export async function nextUseCaseCode(db: Db, projectId: string, a: { category?: string | null; deviceId?: string | null }): Promise<string> {
  const { rules, system } = await loadRules(db, projectId);
  let token = system;
  if (a.deviceId) {
    const dev = (await q(db, `SELECT id, id_code AS "idCode" FROM devices WHERE id = $1 AND project_id = $2`, [a.deviceId, projectId]))[0];
    if (dev) token = deviceToken(dev as { id: string; idCode: string | null });
  }
  const prefix = [USE_CASE_PREFIX, token, a.category || DEFAULT_CATEGORY, ""].join(rules.separator);
  const used = new Set<number>();
  for (const r of await q(db, `SELECT code FROM use_cases WHERE project_id = $1`, [projectId])) {
    const code = String(r.code);
    if (code.startsWith(prefix) && /^\d{3,}$/.test(code.slice(prefix.length))) used.add(Number(code.slice(prefix.length)));
  }
  return prefix + String(pickNumber(used, 0)).padStart(3, "0");
}
