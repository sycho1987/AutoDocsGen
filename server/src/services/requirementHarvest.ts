import { canonicalChapterOf, canonicalDocOf, manualVersionOf } from "./manualVersions";
import { QueryableClient } from "../db";
import { isSafeId } from "../schemas";
import { deviceToken, FUNCTION_CODE_LIST, loadRules, parseId } from "./identifiers";
import { addParents } from "./requirementParents";
import { DECISION_SECTIONS, SUBCATEGORIES } from "./requirementSections";

// 문서에 손으로 적어 둔 표를 요구사항 자료로 읽어 들인다(요구사항 연계를 쓰기 전에 작성한 문서를 위한 것).
//   SRS  2장의 요구사항 표(목록, 절별 표, 세로 표), 3장 추적성 표
//   SDD  2.7.x 결정사항 표, 5장 추적성 표
//   STD  4.2 시험 목록, 9장 추적성 표
// 읽는 표: 사람이 고친 표만(양식 예시 그대로인 표와 자동 생성 표는 읽지 않는다). STD 7장 본문과 SDD 4.1은 읽지 않는다.
// 규칙: 덮어쓰지 않는다 — 없는 항목은 만들고, 있는 항목은 빈 칸만 채운다. 연결은 양쪽이 모두 있을 때만 더한다.
// 양식 예시 행(자리표시자)과 "추후결정"은 건너뛴다.

type Db = Pick<QueryableClient, "query">;
const q = async (db: Db, sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows as Record<string, any>[];

export interface HarvestReport {
  requirements: { added: number; filled: number; unchanged: number };
  tests: { added: number; filled: number; unchanged: number };
  links: { added: number };
  /** 읽은 표(반영 뒤 자동 생성 표로 바꿀 수 있는 것은 convertible) */
  tables: { blockId: string; document: string; chapterNo: string; caption: string; rows: number; convertible: boolean }[];
  skipped: { document: string; chapterNo: string; reason: string }[];
}

interface Table {
  blockId: string;
  docId: string;
  /** 2024 서식 기준 문서 종류·장절번호(읽는 규칙에 쓴다). 2022-6호 프로젝트는 services/manualVersions.ts로 바꾼 값 */
  docType: string;
  docLabel: string;
  deviceId: string | null;
  chapterNo: string;
  /** 문서 목차의 실제 장절번호(보고에 쓴다) */
  localChapterNo: string;
  caption: string;
  columns: string[];
  rows: string[][];
}

const PLACEHOLDER = /[[\]〔〕{}]|XXX|0XX|00[xz]|…/i;
const TBD = /^(추후\s*결정|"추후결정"|-|–|해당\s*(사항)?\s*없음|)$/;
const clean = (v: unknown) => String(v ?? "").trim();
/** 칸 하나에 적힌 식별자들(쉼표·줄바꿈으로 여러 개). 자리표시자와 "추후결정"은 뺀다. */
const idsIn = (cell: string) => cell.split(/[,\n;]/).map((s) => s.trim().replace(/^"|"$/g, "")).filter((s) => s && !TBD.test(s) && !PLACEHOLDER.test(s) && isSafeId(s) && s.length <= 100);
const col = (t: Table, test: (name: string) => boolean) => t.columns.findIndex((c) => test(c.replace(/\s/g, "")));

/** 사람이 고친 표 블록(최신 리비전에 자동 생성 표시가 없고, 저자가 있거나 리비전이 2 이상). */
async function loadTables(db: Db, projectId: string): Promise<Table[]> {
  const rows = await q(
    db,
    `SELECT cb.id AS "blockId", pd.id AS "docId", pd.document_type_code AS "docType", pd.device_id AS "deviceId", d.name AS "deviceName", ds.chapter_no AS "chapterNo",
            (SELECT MAX(r.revision_no) FROM content_block_revisions r WHERE r.block_id = cb.id) AS rev,
            (SELECT COUNT(*) FROM content_block_revisions r WHERE r.block_id = cb.id AND r.author_id IS NOT NULL) AS authored,
            (SELECT payload FROM content_block_revisions r WHERE r.block_id = cb.id ORDER BY r.revision_no DESC LIMIT 1) AS payload
     FROM project_documents pd
     LEFT JOIN devices d ON d.id = pd.device_id
     JOIN document_sections ds ON ds.project_document_id = pd.id
     JOIN section_block_bindings sbb ON sbb.section_id = ds.id
     JOIN content_blocks cb ON cb.id = sbb.block_id AND cb.block_type = 'TABLE'
     WHERE pd.project_id = $1 AND pd.status <> 'TAILORED_OUT' AND pd.document_type_code IN ('SRS','SDD','STD','STP','STR')
     ORDER BY pd.document_type_code, pd.device_id NULLS FIRST, ds.chapter_no, sbb.order_index`,
    [projectId]
  );
  const out: Table[] = [];
  const version = await manualVersionOf(db, projectId);
  for (const r of rows) {
    const p = r.payload as { columns?: unknown; rows?: unknown; caption?: unknown; generator?: unknown } | null;
    if (!p || p.generator || !Array.isArray(p.rows) || !Array.isArray(p.columns)) continue;
    if (Number(r.rev) <= 1 && Number(r.authored) === 0) continue; // 손대지 않은 양식 예시
    // 읽는 규칙은 2024 서식 번호로 적혀 있다. 2022-6호 문서는 번호를 되돌리고, 대응하는 2024 절이 없으면 그 번호 그대로 둔다(규칙에 걸리지 않는다).
    const localChapterNo = String(r.chapterNo);
    const docType = canonicalDocOf(version, r.docType);
    const chapterNo = canonicalChapterOf(version, r.docType, localChapterNo) ?? `~${localChapterNo}`;
    out.push({
      blockId: r.blockId, docId: r.docId, docType, deviceId: r.deviceId ?? null, chapterNo, localChapterNo, caption: clean(p.caption),
      docLabel: `${r.docType}${r.deviceName ? `(${r.deviceName})` : ""}`,
      columns: p.columns.map(clean),
      rows: (p.rows as unknown[]).filter(Array.isArray).map((row) => (row as unknown[]).map(clean)),
    });
  }
  return out;
}

interface ReqFound {
  id: string;
  title?: string;
  description?: string;
  source?: string;
  subcategory?: string;
  category?: string;
  designOverview?: string;
  designDecisions?: string;
  deviceId: string | null;
}
interface TestFound {
  id: string;
  name?: string;
  deviceId: string | null;
}
interface LinkFound {
  requirementId: string;
  designId?: string;
  testId?: string;
  parentId?: string;
  where: Table;
}

/** "[제목]\n본문" 모양의 칸을 제목과 본문으로 나눈다. */
function splitSpec(cell: string): { title?: string; description?: string } {
  const lines = cell.split("\n").map((l) => l.trim()).filter(Boolean);
  const m = lines[0]?.match(/^\[(.+)\]$/);
  if (m) return { title: m[1].trim(), description: lines.slice(1).join("\n") || undefined };
  return { description: lines.join("\n") || undefined };
}
/** SDD 2.7.x의 칸: [요구사항 : 제목] + 구현 개요 + [설계결정사항] + ○ 항목 */
function splitDecision(cell: string): { title?: string; overview?: string; decisions?: string } {
  const lines = cell.split("\n").map((l) => l.trim()).filter(Boolean);
  const out: { title?: string; overview: string[]; decisions: string[] } = { overview: [], decisions: [] };
  let inDecisions = false;
  for (const line of lines) {
    const title = line.match(/^\[\s*요구사항\s*[:：]\s*(.+?)\s*\]$/);
    if (title) out.title = title[1];
    else if (/^\[\s*설계\s*결정\s*사항\s*\]$/.test(line)) inDecisions = true;
    else if (inDecisions || /^[○◦•]/.test(line)) out.decisions.push(line.replace(/^[○◦•\-*]\s*/, ""));
    else out.overview.push(line);
  }
  return { title: out.title, overview: out.overview.join("\n") || undefined, decisions: out.decisions.join("\n") || undefined };
}

const srsSubcategory = (chapterNo: string) => SUBCATEGORIES.find((s) => s.srs && (chapterNo === s.srs || chapterNo.startsWith(`${s.srs}.`)));

function parseTables(tables: Table[]) {
  const reqs = new Map<string, ReqFound>();
  const tests = new Map<string, TestFound>();
  const links: LinkFound[] = [];
  const used = new Map<string, number>(); // blockId → 읽은 행 수
  const note = (t: Table, n = 1) => used.set(t.blockId, (used.get(t.blockId) ?? 0) + n);
  const req = (t: Table, id: string, patch: Partial<ReqFound>) => {
    const cur = reqs.get(id) ?? reqs.set(id, { id, deviceId: t.deviceId }).get(id)!;
    for (const [k, v] of Object.entries(patch)) if (v && !(cur as unknown as Record<string, unknown>)[k]) (cur as unknown as Record<string, unknown>)[k] = v;
    note(t);
  };

  for (const t of tables) {
    const inChapter = (n: string) => t.chapterNo === n || t.chapterNo.startsWith(`${n}.`);
    // 추적성 표
    if ((t.docType === "SRS" && t.chapterNo === "3") || (t.docType === "SDD" && t.chapterNo === "5") || (t.docType === "STD" && t.chapterNo === "9")) {
      const r = col(t, (c) => c.includes("요구사항") && !c.includes("체계"));
      const p = col(t, (c) => c.includes("체계") && c.includes("요구사항"));
      const d = col(t, (c) => c.includes("설계"));
      const s = col(t, (c) => c.includes("시험"));
      if (r < 0) continue;
      for (const row of t.rows) {
        for (const reqId of idsIn(row[r] ?? "")) {
          const designs = d >= 0 ? idsIn(row[d] ?? "") : [];
          const testIds = s >= 0 ? idsIn(row[s] ?? "") : [];
          const parents = p >= 0 ? idsIn(row[p] ?? "") : [];
          for (const designId of designs) links.push({ requirementId: reqId, designId, where: t });
          for (const testId of testIds) links.push({ requirementId: reqId, testId, where: t });
          for (const parentId of parents) links.push({ requirementId: reqId, parentId, where: t });
          if (designs.length + testIds.length + parents.length > 0) note(t);
        }
      }
      continue;
    }
    if (t.docType === "SRS" && inChapter("2")) {
      const sub = srsSubcategory(t.chapterNo);
      const base = { subcategory: sub?.code, category: sub?.category };
      // 세로 표(구분/내용): 식별자·요구사항·출처가 행으로 있다
      const label = (name: string) => t.rows.find((r) => r[0]?.replace(/\s/g, "") === name)?.[1] ?? "";
      const verticalId = idsIn(label("식별자"))[0];
      if (t.columns.length === 2 && verticalId) {
        req(t, verticalId, { ...base, ...splitSpec(label("요구사항")), source: TBD.test(label("출처")) ? undefined : label("출처") });
        continue;
      }
      const id = col(t, (c) => c.includes("식별자") && !c.includes("식별자명"));
      const spec = col(t, (c) => c === "요구사항");
      const name = col(t, (c) => c.includes("식별자명"));
      const source = col(t, (c) => c === "출처");
      if (id < 0 || (spec < 0 && name < 0)) continue;
      for (const row of t.rows) {
        const rid = idsIn(row[id] ?? "")[0];
        if (!rid) continue;
        const src = source >= 0 && !TBD.test(row[source] ?? "") && !PLACEHOLDER.test(row[source] ?? "") ? row[source] : undefined;
        if (spec >= 0) req(t, rid, { ...(t.chapterNo === "2" ? {} : base), ...splitSpec(row[spec] ?? ""), source: src });
        else if (!PLACEHOLDER.test(row[name] ?? "")) req(t, rid, { title: row[name] });
      }
      continue;
    }
    if (t.docType === "SDD" && inChapter("2.7")) {
      const id = col(t, (c) => c.includes("요구사항") && c.includes("식별자"));
      const dec = col(t, (c) => c.includes("설계결정사항"));
      if (id < 0 || dec < 0) continue;
      const category = Object.entries(DECISION_SECTIONS).find(([, ch]) => ch === t.chapterNo)?.[0];
      for (const row of t.rows) {
        const rid = idsIn(row[id] ?? "")[0];
        if (!rid) continue;
        const d = splitDecision(row[dec] ?? "");
        req(t, rid, { category, title: d.title && !PLACEHOLDER.test(d.title) ? d.title : undefined, designOverview: d.overview, designDecisions: d.decisions });
      }
      continue;
    }
    if (t.docType === "STD" && t.chapterNo === "4.2") {
      const id = col(t, (c) => c.includes("시험") && c.includes("식별자"));
      const name = col(t, (c) => c === "시험명");
      if (id < 0) continue;
      for (const row of t.rows) {
        const tid = idsIn(row[id] ?? "")[0];
        if (!tid) continue;
        const cur = tests.get(tid) ?? tests.set(tid, { id: tid, deviceId: t.deviceId }).get(tid)!;
        const n = name >= 0 ? row[name] ?? "" : "";
        if (n && !PLACEHOLDER.test(n) && !cur.name) cur.name = n;
        note(t);
      }
    }
  }
  return { reqs, tests, links, used };
}

/** 문서의 손글 표를 읽어 프로젝트 자료에 반영한다. 호출한 쪽이 트랜잭션을 연다(미리보기는 되돌린다). */
export async function harvestRequirements(db: Db, projectId: string): Promise<HarvestReport> {
  const report: HarvestReport = { requirements: { added: 0, filled: 0, unchanged: 0 }, tests: { added: 0, filled: 0, unchanged: 0 }, links: { added: 0 }, tables: [], skipped: [] };
  const tables = await loadTables(db, projectId);
  const { reqs, tests, links, used } = parseTables(tables);
  const skip = (t: Pick<Table, "docLabel" | "localChapterNo"> | null, reason: string) => {
    if (report.skipped.length < 200) report.skipped.push({ document: t?.docLabel ?? "-", chapterNo: t?.localChapterNo ?? "-", reason });
  };

  const { rules } = await loadRules(db, projectId);
  const devices = (await q(db, `SELECT id, id_code AS "idCode" FROM devices WHERE project_id = $1`, [projectId])) as { id: string; idCode: string | null }[];
  const deviceByToken = new Map(devices.map((d) => [deviceToken(d), d.id]));
  const where = async (table: string, id: string): Promise<"here" | "elsewhere" | null> => {
    const r = (await q(db, `SELECT project_id AS p FROM ${table} WHERE id = $1`, [id]))[0];
    return r ? (r.p === projectId ? "here" : "elsewhere") : null;
  };
  /** 빈 칸만 채운다. 채운 것이 있으면 true. */
  const fill = async (table: string, id: string, values: Record<string, unknown>) => {
    const cur = (await q(db, `SELECT * FROM ${table} WHERE id = $1`, [id]))[0];
    const empty = Object.entries(values).filter(([k, v]) => v != null && v !== "" && (cur[k] == null || cur[k] === ""));
    if (empty.length === 0) return false;
    await db.query(`UPDATE ${table} SET ${empty.map(([k], i) => `${k} = $${i + 2}`).join(", ")} WHERE id = $1`, [id, ...empty.map(([, v]) => v)]);
    return true;
  };

  for (const r of reqs.values()) {
    const at = await where("requirement_items", r.id);
    if (at === "elsewhere") {
      skip(null, `요구사항 ${r.id}은(는) 이 서버의 다른 프로젝트에서 사용 중`);
      continue;
    }
    const parsed = parseId(rules, r.id);
    const values = { title: r.title?.slice(0, 300), description: r.description?.slice(0, 20000), source: r.source?.slice(0, 300), design_overview: r.designOverview?.slice(0, 20000), design_decisions: r.designDecisions?.slice(0, 20000) };
    if (at === "here") {
      report.requirements[(await fill("requirement_items", r.id, values)) ? "filled" : "unchanged"]++;
      continue;
    }
    const category = parsed?.category ?? r.category;
    if (!category || !(FUNCTION_CODE_LIST as string[]).includes(category)) {
      skip(null, `요구사항 ${r.id}의 기능구분을 알 수 없음(식별자가 규칙의 형식이 아니고 절로도 정할 수 없음)`);
      continue;
    }
    // 담당 CSCI: CSCI 전용 문서면 그 CSCI, 아니면 식별자의 장비명이 가리키는 CSCI(없으면 체계 수준)
    const deviceId = r.deviceId ?? (parsed ? deviceByToken.get(parsed.token) ?? null : null);
    const sub = SUBCATEGORIES.find((s) => s.code === r.subcategory && s.category === category && !s.systemOnly);
    const subcategory = sub && SUBCATEGORIES.find((s) => s.category === category)!.code !== sub.code ? sub.code : null;
    await db.query(
      `INSERT INTO requirement_items (id, project_id, category, subcategory, device_id, title, description, source, design_overview, design_decisions) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [r.id, projectId, category, subcategory, deviceId, values.title ?? null, values.description ?? null, values.source ?? null, values.design_overview ?? null, values.design_decisions ?? null]
    );
    report.requirements.added++;
  }
  for (const t of tests.values()) {
    const at = await where("test_cases", t.id);
    if (at === "elsewhere") {
      skip(null, `시험 ${t.id}은(는) 이 서버의 다른 프로젝트에서 사용 중`);
      continue;
    }
    if (at === "here") {
      report.tests[(await fill("test_cases", t.id, { description: t.name?.slice(0, 300) })) ? "filled" : "unchanged"]++;
      continue;
    }
    const parsed = parseId(rules, t.id);
    await db.query(`INSERT INTO test_cases (id, project_id, category, device_id, description) VALUES ($1,$2,$3,$4,$5)`, [t.id, projectId, parsed?.category ?? null, t.deviceId ?? (parsed ? deviceByToken.get(parsed.token) ?? null : null), t.name?.slice(0, 300) ?? null]);
    report.tests.added++;
  }

  const seen = new Set<string>();
  for (const l of links) {
    const key = `${l.requirementId}|${l.designId ?? ""}|${l.testId ?? ""}|${l.parentId ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if ((await where("requirement_items", l.requirementId)) !== "here") {
      skip(l.where, `요구사항 ${l.requirementId}이(가) 이 프로젝트에 없어 연결하지 않음`);
      continue;
    }
    if (l.parentId) {
      if (l.parentId === l.requirementId || (await where("requirement_items", l.parentId)) !== "here") skip(l.where, `체계 요구사항 ${l.parentId}이(가) 등록되어 있지 않아 상위 요구사항으로 걸지 않음`);
      else if (!(await q(db, `SELECT 1 AS x FROM requirement_parents WHERE requirement_id = $1 AND parent_requirement_id = $2`, [l.requirementId, l.parentId]))[0]) {
        await addParents(db, projectId, l.requirementId, [l.parentId]);
        report.links.added++;
      }
      continue;
    }
    const [column, table, target, what] = l.designId ? ["design_id", "design_items", l.designId, "설계 식별자"] : ["test_id", "test_cases", l.testId!, "시험 식별자"];
    if ((await where(table, target)) !== "here") {
      skip(l.where, `${what} ${target}이(가) 등록되어 있지 않아 연결하지 않음`);
      continue;
    }
    if ((await q(db, `SELECT 1 AS x FROM traceability_links WHERE requirement_id = $1 AND ${column} = $2`, [l.requirementId, target]))[0]) continue;
    const owner = (await q(db, `SELECT device_id AS d, software_unit_id AS u FROM requirement_items WHERE id = $1`, [l.requirementId]))[0];
    await db.query(`INSERT INTO traceability_links (requirement_id, ${column}, device_id, software_unit_id) VALUES ($1,$2,$3,$4)`, [l.requirementId, target, owner?.d ?? null, owner?.u ?? null]);
    report.links.added++;
  }

  for (const t of tables) {
    const rows = used.get(t.blockId);
    // SRS 2.2의 표는 요구사항마다 하위 절이 만들어지므로 자동 생성 표로 바꿀 자리가 없다.
    if (rows) report.tables.push({ blockId: t.blockId, document: t.docLabel, chapterNo: t.localChapterNo, caption: t.caption, rows, convertible: !(t.docType === "SRS" && t.chapterNo === "2.2") });
  }
  return report;
}
