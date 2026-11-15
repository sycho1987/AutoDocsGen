import { pool } from "../db";
import { GeneratedDoc, GeneratorDef, Queryable, upsertGeneratedBlock } from "./generatedBlocks";
import { DesiredSection, keyOf, syncSections } from "./generatedSections";
import { DECISION_SECTIONS, subcategoryOf, SUBCATEGORIES } from "./requirementSections";

// 요구사항 자료(명세·설계 결정사항·시험·추적 연결)를 문서의 해당 장절에 반영한다.
//   SRS  2장 머리 "요구사항 목록", 2.1·2.3~2.12 절별 요구사항 표, 2.2.n 기능 요구사항마다 하위 절, 3장 추적성 표
//   SDD  2.7.1~2.7.5 요구사항에 대한 결정사항(기능구분별 표, 결정사항을 적은 요구사항만), 5장 추적성 표
// 표는 자동 생성 블록의 공통 규칙을 따른다(services/generatedBlocks.ts): 사람이 표를 직접 고치면 그 표는 더 이상 덮어쓰지 않는다.
// 절은 services/generatedSections.ts의 규칙을 따른다(확정본이 있으면 번호 고정, 사람이 쓴 절은 지우지 않음).

export const REQ_SECTION_KIND = "req-item";
const DOC_TYPES = ["SRS", "SDD"];
const NONE = "해당 사항 없음";
const TBD = "추후결정";

interface Req {
  id: string;
  category: string;
  subcategory: string | null;
  title: string | null;
  description: string | null;
  source: string | null;
  parentId: string | null;
  deviceId: string | null;
  designOverview: string | null;
  designDecisions: string | null;
}

const nameOf = (r: Req) => (r.title || (r.description ?? "").split("\n")[0] || "").trim();
/** SRS 표의 "요구사항" 칸: [제목] 다음 줄에 본문 */
const specText = (r: Req) => [r.title ? `[${r.title.trim()}]` : "", (r.description ?? "").trim()].filter(Boolean).join("\n");
const srsChapterOf = (r: Req) => subcategoryOf(r.category, r.subcategory).srs ?? "2.12";

/** 이 문서가 다루는 요구사항: CSCI 전용 문서는 그 CSCI의 것, 공통 문서는 CSCI가 정해진 것 전부(CSCI를 등록하지 않은 프로젝트는 전부). */
async function loadRequirements(db: Queryable, doc: GeneratedDoc): Promise<Req[]> {
  const columns = `id, category, subcategory, title, description, source, parent_requirement_id AS "parentId", device_id AS "deviceId", design_overview AS "designOverview", design_decisions AS "designDecisions"`;
  if (doc.deviceId) return (await db.query(`SELECT ${columns} FROM requirement_items WHERE project_id = $1 AND device_id = $2 ORDER BY id`, [doc.projectId, doc.deviceId])).rows as Req[];
  const all = (await db.query(`SELECT ${columns} FROM requirement_items WHERE project_id = $1 ORDER BY id`, [doc.projectId])).rows as Req[];
  const hasDevices = Boolean((await db.query(`SELECT 1 AS x FROM devices WHERE project_id = $1 LIMIT 1`, [doc.projectId])).rows[0]);
  return hasDevices ? all.filter((r) => r.deviceId) : all;
}

/** 요구사항별 연결된 설계·시험 식별자 */
async function loadLinks(db: Queryable, projectId: string) {
  const rows = (
    await db.query(
      `SELECT tl.requirement_id AS r, tl.design_id AS d, tl.test_id AS t FROM traceability_links tl JOIN requirement_items ri ON ri.id = tl.requirement_id WHERE ri.project_id = $1 ORDER BY tl.design_id, tl.test_id`,
      [projectId]
    )
  ).rows as { r: string; d: string | null; t: string | null }[];
  const design = new Map<string, string[]>();
  const test = new Map<string, string[]>();
  const push = (m: Map<string, string[]>, k: string, v: string | null) => {
    if (!v) return;
    const list = m.get(k) ?? m.set(k, []).get(k)!;
    if (!list.includes(v)) list.push(v);
  };
  for (const l of rows) {
    push(design, l.r, l.d);
    push(test, l.r, l.t);
  }
  return { design, test };
}

interface Planned {
  def: GeneratorDef;
  /** 원천 자료가 없어 "해당 사항 없음"만 적는 표: 이미 자동 생성해 둔 표만 고친다(양식 예시는 그대로 둔다) */
  emptyOnly: boolean;
}

const tableDef = (docType: string, chapterNo: string, kind: string, caption: string, columns: string[], rows: string[][]): GeneratorDef => ({
  kind, docType, chapterNo, blockType: "TABLE", caption, trigger: "requirements",
  build: async () => ({ payload: { columns, rows } }),
});

const SRS_SPEC_COLUMNS = ["식별자", "요구사항", "출처"];
/** SRS 2장에서 절마다 표 하나로 적는 절(2.2는 요구사항마다 하위 절을 만든다) */
const SRS_TABLE_SECTIONS = [...new Map(SUBCATEGORIES.filter((s) => s.srs && s.srs !== "2.2").map((s) => [s.srs!, s.label])).entries()];

function srsPlan(reqs: Req[], links: Awaited<ReturnType<typeof loadLinks>>, itemChapters: Map<string, string>): Planned[] {
  const plan: Planned[] = [];
  const add = (chapterNo: string, kind: string, caption: string, columns: string[], rows: string[][], emptyRow: string[]) =>
    plan.push({ def: tableDef("SRS", chapterNo, kind, caption, columns, rows.length ? rows : [emptyRow]), emptyOnly: rows.length === 0 });

  add("2", "req-list", "요구사항 목록", ["요구사항 식별자", "요구사항 식별자명"], reqs.map((r) => [r.id, nameOf(r)]), [NONE, ""]);
  for (const [chapterNo, label] of SRS_TABLE_SECTIONS) {
    const rows = reqs.filter((r) => srsChapterOf(r) === chapterNo).map((r) => [r.id, specText(r), r.source ?? ""]);
    add(chapterNo, `req-spec:${chapterNo}`, `${label} 요구사항`, SRS_SPEC_COLUMNS, rows, [NONE, "", ""]);
  }
  for (const r of reqs) {
    const chapterNo = itemChapters.get(r.id);
    if (!chapterNo) continue;
    plan.push({ def: tableDef("SRS", chapterNo, "req-item-spec", nameOf(r) || r.id, ["구분", "내용"], [["식별자", r.id], ["요구사항", specText(r)], ["출처", r.source ?? ""]]), emptyOnly: false });
  }
  const trace = reqs.map((r) => [r.id, r.parentId ?? "-", links.design.get(r.id)?.join(", ") || TBD, links.test.get(r.id)?.join(", ") || TBD]);
  add("3", "req-trace", "요구사항 추적성", ["SW 요구사항 식별자", "체계 요구사항 식별자", "SW 설계 식별자", "SW 시험 식별자"], trace, [NONE, "", "", ""]);
  return plan;
}

const DECISION_CAPTIONS: Record<string, string> = { "2.7.1": "기능요구 결정사항", "2.7.2": "내·외부 인터페이스 요구 결정사항", "2.7.3": "데이터 처리 요구 결정사항", "2.7.4": "안전·보안 요구 결정사항", "2.7.5": "환경·컴퓨터자원 요구 결정사항" };

/** SDD 2.7.x 표의 "설계결정사항" 칸: [요구사항 : 제목] + 구현 개요, [설계결정사항] + ○ 항목들(양식의 모양). */
export function decisionText(r: Pick<Req, "title" | "description" | "designOverview" | "designDecisions">): string {
  const items = (r.designDecisions ?? "").split("\n").map((l) => l.trim().replace(/^[○◦\-•*]\s*/, "")).filter(Boolean);
  return [
    `[요구사항 : ${nameOf(r as Req) || "-"}]`,
    (r.designOverview ?? "").trim(),
    items.length ? "[설계결정사항]" : "",
    ...items.map((i) => `○ ${i}`),
  ].filter(Boolean).join("\n");
}
const hasDecision = (r: Req) => Boolean((r.designOverview ?? "").trim() || (r.designDecisions ?? "").trim());

function sddPlan(reqs: Req[], links: Awaited<ReturnType<typeof loadLinks>>): Planned[] {
  const plan: Planned[] = [];
  const add = (chapterNo: string, kind: string, caption: string, columns: string[], rows: string[][], emptyRow: string[]) =>
    plan.push({ def: tableDef("SDD", chapterNo, kind, caption, columns, rows.length ? rows : [emptyRow]), emptyOnly: rows.length === 0 });
  for (const [category, chapterNo] of Object.entries(DECISION_SECTIONS)) {
    const rows = reqs.filter((r) => r.category === category && hasDecision(r)).map((r) => [r.id, decisionText(r)]);
    add(chapterNo, `req-decision:${chapterNo}`, DECISION_CAPTIONS[chapterNo], ["요구사항 식별자", "설계결정사항"], rows, [NONE, ""]);
  }
  // 5장: 설계 식별자 기준. 설계가 아직 연결되지 않은 요구사항은 "추후결정"으로 맨 뒤에 둔다.
  const rows: string[][] = [];
  for (const r of reqs) for (const d of links.design.get(r.id) ?? []) rows.push([d, r.id, links.test.get(r.id)?.join(", ") || TBD]);
  rows.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
  for (const r of reqs) if (!links.design.get(r.id)?.length) rows.push([TBD, r.id, links.test.get(r.id)?.join(", ") || TBD]);
  add("5", "req-trace", "요구사항 추적성", ["SW 설계 식별자", "SW 요구사항 식별자", "SW 시험 식별자"], rows, [NONE, "", ""]);
  return plan;
}

/** 요구사항마다 절을 만드는 절(SRS 2.2)에 남아 있는, 손대지 않은 양식 예시 표는 지운다 — 하위 절이 그 내용을 대신한다. */
async function removeUntouchedSample(db: Queryable, docId: string, chapterNo: string) {
  const rows = (
    await db.query(
      `SELECT cb.id FROM document_sections ds JOIN section_block_bindings sbb ON sbb.section_id = ds.id JOIN content_blocks cb ON cb.id = sbb.block_id
       WHERE ds.project_document_id = $1 AND ds.chapter_no = $2 AND cb.block_type = 'TABLE'
         AND NOT EXISTS (SELECT 1 FROM content_block_revisions r WHERE r.block_id = cb.id AND (r.revision_no > 1 OR r.author_id IS NOT NULL))
         AND NOT EXISTS (SELECT 1 FROM document_version_snapshots s WHERE s.section_id = ds.id)`,
      [docId, chapterNo]
    )
  ).rows as { id: string }[];
  for (const r of rows) await db.query(`DELETE FROM content_blocks WHERE id = $1`, [r.id]);
}

async function plan(db: Queryable, doc: GeneratedDoc, opts: { syncSections: boolean }): Promise<Planned[]> {
  if (!DOC_TYPES.includes(doc.documentTypeCode)) return [];
  const reqs = await loadRequirements(db, doc);
  if (doc.documentTypeCode === "SDD") {
    // 2.7 머리에 남은 양식 예시 표는 하위 절(2.7.x)의 표가 대신한다.
    if (opts.syncSections && reqs.some(hasDecision)) await removeUntouchedSample(db, doc.id, "2.7");
    return sddPlan(reqs, await loadLinks(db, doc.projectId));
  }
  const items = reqs.filter((r) => srsChapterOf(r) === "2.2");
  const itemChapters = new Map<string, string>();
  if (opts.syncSections) {
    const desired: DesiredSection[] = items.map((r, i) => ({
      key: keyOf(REQ_SECTION_KIND, r.id), kind: REQ_SECTION_KIND, unitId: null, itemKey: r.id,
      chapterNo: `2.2.${i + 1}`, title: `${nameOf(r) || "요구사항"}(${r.id})`, parentChapterNo: "2.2", blocks: [],
    }));
    const synced = await syncSections(db, doc.id, desired, (kind) => kind === REQ_SECTION_KIND);
    for (const r of items) {
      const placed = synced.placed.get(keyOf(REQ_SECTION_KIND, r.id));
      if (placed) itemChapters.set(r.id, placed.chapterNo);
    }
    if (items.length > 0) await removeUntouchedSample(db, doc.id, "2.2");
  } else {
    const rows = (await db.query(`SELECT generated_key AS k, chapter_no AS c FROM document_sections WHERE project_document_id = $1 AND generated_kind = $2`, [doc.id, REQ_SECTION_KIND])).rows as { k: string; c: string }[];
    for (const r of rows) itemChapters.set(r.k, r.c);
  }
  return srsPlan(reqs, await loadLinks(db, doc.projectId), itemChapters);
}

/** 문서 하나를 요구사항 자료에 맞춘다(절을 맞추고 표를 갱신한다). 쓴 표의 수를 돌려준다. */
export async function syncRequirementDocs(db: Queryable, doc: GeneratedDoc): Promise<number> {
  let written = 0;
  for (const p of await plan(db, doc, { syncSections: true })) {
    try {
      if (await upsertGeneratedBlock(db, doc, p.def, { onlyAuto: p.emptyOnly })) written += 1;
    } catch (err) {
      console.warn(`[requirements] ${doc.documentTypeCode} ${p.def.chapterNo} (${p.def.kind}) 실패:`, err instanceof Error ? err.message : err);
    }
  }
  return written;
}

/** 사용자가 "다시 생성"을 누른 표를 요구사항 자료에서 다시 만든다. 이 모듈의 표가 아니면 null. */
export async function regenerateRequirementBlock(db: Queryable, doc: GeneratedDoc, kind: string, blockId: string): Promise<boolean | null> {
  if (!kind.startsWith("req-")) return null;
  const chapterNo = (
    await db.query(`SELECT ds.chapter_no AS c FROM section_block_bindings sbb JOIN document_sections ds ON ds.id = sbb.section_id WHERE sbb.block_id = $1 AND ds.project_document_id = $2`, [blockId, doc.id])
  ).rows[0]?.c as string | undefined;
  const found = (await plan(db, doc, { syncSections: false })).find((p) => p.def.kind === kind && p.def.chapterNo === chapterNo);
  return found ? upsertGeneratedBlock(db, doc, found.def, { force: true, blockId }) : false;
}

/** 요구사항·설계·시험·추적 연결이 바뀌었을 때 프로젝트의 관련 문서를 맞춘다. 실패해도 호출한 요청은 막지 않는다. */
export async function refreshRequirementDocs(projectId: string): Promise<void> {
  try {
    const docs = (
      await pool.query(
        `SELECT pd.id, pd.project_id AS "projectId", pd.document_type_code AS "documentTypeCode", pd.device_id AS "deviceId" FROM project_documents pd
         WHERE pd.project_id = $1 AND pd.status <> 'TAILORED_OUT' AND pd.document_type_code IN (${DOC_TYPES.map((_, i) => `$${i + 2}`).join(",")})`,
        [projectId, ...DOC_TYPES]
      )
    ).rows as GeneratedDoc[];
    for (const doc of docs) await syncRequirementDocs(pool, doc);
  } catch (err) {
    console.warn("[requirements] 문서 반영 실패:", err instanceof Error ? err.message : err);
  }
}
