import type { Queryable } from "./generatedBlocks";
import { conflict, notFound, unprocessable } from "../http";
import { canonicalDocOf, chapterIn, ManualVersion, manualVersionOf } from "./manualVersions";
import { testSectionParent } from "./requirementDocs";
import { desiredUnitSections } from "./unitSections";

// 목차 구조 규칙(별첨1-2 "특별한 사유가 없는 한 서식을 준수"):
// - 표준 목차(서식에 있는 장·절)의 장절번호와 제목은 고정이다. 해당 사항이 없으면 지우지 말고 "해당없음"으로 둔다(지울 수 있는 것은 서식이 조건부·선택으로 적은 절뿐, sectionTailoring.ts).
// - 사람은 이미 있는 장 아래에 절(어느 깊이든)을, 또는 새 부록(부록B 등)을 더할 수 있다. 새 장은 만들 수 없다.
// - 자료에서 만드는 절(SDD CSC/CSU, SRS 2.2 요구사항, 시험 케이스)의 자리 아래에는 더할 수 없다(자동 절과 번호가 겹치면 자동 절이 빠진다).
// 결정과 근거는 docs/rules/tailoring-rules.md "목차 구조".

export const FIXED_SECTION_MESSAGE = "표준 목차의 장절번호와 제목은 서식대로 고정입니다. 직접 추가한 절만 바꿀 수 있습니다.";

/** 서식의 제목이 "ooo 기능", "[개발체계] 책임 범위"처럼 사업에 맞게 적으라는 자리인지. 이런 절은 제목만 고칠 수 있다(번호는 고정). */
export const isPlaceholderTitle = (title: string): boolean => /ooo|\[[^\]]+\]/i.test(title);

/** 새 부록의 장절번호: "부록" + 영문 대문자 하나(부록A~부록Z) */
export const APPENDIX_CHAPTER = /^부록[A-Z]$/;

/** 장절번호에서 상위 번호("3.5.1" → "3.5", "부록B.1" → "부록B"). 최상위면 null */
export function parentChapterOf(chapterNo: string): string | null {
  const i = chapterNo.lastIndexOf(".");
  return i > 0 ? chapterNo.slice(0, i) : null;
}

/** 이 문서에서 자료가 하위 절을 만드는 장절번호(사람이 그 아래에 절을 더할 수 없는 곳) */
export function autoParentChapters(version: ManualVersion, docCode: string): Set<string> {
  const out = new Set<string>();
  const canonical = canonicalDocOf(version, docCode);
  if (docCode === "SDD") {
    // 구성 하나로 그려 보면 자동 절이 붙는 상위 장이 모두 나온다(번호는 규정에 맞게 바뀌어 있다).
    const csc = { id: "csc", level: "CSC" as const, parentUnitId: null, name: "CSC" };
    const csu = { id: "csu", level: "CSU" as const, parentUnitId: "csc", name: "CSU" };
    for (const d of desiredUnitSections([{ csc, csus: [csu] }], version)) out.add(d.parentChapterNo);
  }
  if (canonical === "SRS") {
    const ch = chapterIn(version, docCode, "SRS", "2.2");
    if (ch) out.add(ch);
  }
  const tests = testSectionParent(version, docCode);
  if (tests) out.add(tests);
  return out;
}

interface SectionRow {
  id: string;
  chapterNo: string;
  generatedKind: string | null;
}

/** 새 절의 자리를 확인하고 상위 절 id를 돌려준다(부록이면 null). 규칙에 맞지 않으면 422. */
export async function placeNewSection(db: Queryable, doc: { id: string; projectId: string; documentTypeCode: string }, chapterNo: string, parentSectionId?: string): Promise<string | null> {
  const parentNo = parentChapterOf(chapterNo);
  if (!parentNo) {
    if (parentSectionId || !APPENDIX_CHAPTER.test(chapterNo)) {
      throw unprocessable("새 장은 만들 수 없습니다. 있는 장 아래에 절(예: 3.5, 3.5.1)을 추가하거나 새 부록(예: 부록B)을 추가하세요.");
    }
    return null;
  }
  const parent = (
    await db.query(`SELECT id, chapter_no AS "chapterNo", generated_kind AS "generatedKind" FROM document_sections WHERE project_document_id = $1 AND chapter_no = $2`, [doc.id, parentNo])
  ).rows[0] as SectionRow | undefined;
  if (!parent) throw unprocessable(`상위 절 ${parentNo}이(가) 이 문서에 없습니다. 있는 장 아래 번호로 추가하세요.`);
  if (parentSectionId && parentSectionId !== parent.id) throw unprocessable(`장절번호 ${chapterNo}의 상위 절은 ${parentNo}입니다.`);
  const version = await manualVersionOf(db, doc.projectId);
  if (parent.generatedKind || autoParentChapters(version, doc.documentTypeCode).has(parent.chapterNo)) {
    throw unprocessable(`${parentNo} 아래의 절은 등록한 자료(CSC/CSU 구성, 요구사항, 시험)에서 자동으로 만들어져 직접 추가할 수 없습니다.`);
  }
  return parent.id;
}

/** 표준 목차의 절이면 409(장절번호·제목 고정). 직접 추가한 절과, 제목이 자리표시자인 절의 제목만 바꾸는 것은 통과 */
export async function assertSectionRenamable(db: Queryable, sectionId: string, chapterNo?: string): Promise<void> {
  const row = (await db.query(`SELECT template_section_id AS t, title, chapter_no AS "chapterNo" FROM document_sections WHERE id = $1`, [sectionId])).rows[0] as { t: string | null; title: string; chapterNo: string } | undefined;
  if (row?.t && !(isPlaceholderTitle(row.title) && (!chapterNo || chapterNo === row.chapterNo))) throw conflict(FIXED_SECTION_MESSAGE);
}

/**
 * 직접 추가한 절의 장절번호를 바꿀 때 새 자리를 확인하고 상위 절 id를 돌려준다(추가할 때와 같은 규칙). 번호가 그대로면 undefined(자리를 바꾸지 않음).
 * 하위 절이 있으면 하위 절의 번호가 어긋나므로 409.
 */
export async function placeMovedSection(db: Queryable, doc: { id: string; projectId: string; documentTypeCode: string }, sectionId: string, chapterNo: string): Promise<string | null | undefined> {
  const rows = (await db.query(`SELECT id, chapter_no AS "chapterNo", parent_section_id AS "parentId" FROM document_sections WHERE project_document_id = $1`, [doc.id])).rows as { id: string; chapterNo: string; parentId: string | null }[];
  const current = rows.find((r) => r.id === sectionId);
  if (!current) throw notFound();
  if (current.chapterNo === chapterNo) return undefined;
  if (rows.some((r) => r.parentId === sectionId || r.chapterNo.startsWith(`${current.chapterNo}.`))) {
    throw conflict("하위 절이 있는 절의 장절번호는 바꿀 수 없습니다. 하위 절을 먼저 옮기거나 지우세요.");
  }
  const parentId = await placeNewSection(db, doc, chapterNo);
  if (parentId === sectionId) throw unprocessable("절을 자기 자신의 아래로 옮길 수 없습니다.");
  return parentId;
}

export interface RestoreResult {
  restored: number;
  /** 확정 버전에 들었거나 서식 번호를 다른 절이 쓰고 있어 되돌리지 못한 절 */
  skipped: { documentId: string; chapterNo: string; reason: string }[];
}

/**
 * 표준 목차 절의 장절번호·제목을 서식 값으로 되돌린다(규칙이 생기기 전에 사람이 바꾼 것). `npm run seed`와 프로젝트 가져오기가 부른다.
 * 확정 버전에 든 절은 기록이라 두고, 서식 번호를 다른 절(직접 추가한 절 등)이 쓰고 있으면 그 절도 둔다.
 */
export async function restoreStandardSections(db: Queryable, projectId?: string): Promise<RestoreResult> {
  const rows = (
    await db.query(
      `SELECT ds.id, ds.project_document_id AS "docId", ds.chapter_no AS "chapterNo", st.chapter_no AS "standardNo", ds.title, ds.title_override AS "override",
              EXISTS (SELECT 1 FROM document_version_snapshots s WHERE s.section_id = ds.id) AS snapshotted
       FROM document_sections ds
       JOIN section_templates st ON st.id = ds.template_section_id
       JOIN project_documents pd ON pd.id = ds.project_document_id
       WHERE (ds.title_override IS NOT NULL OR ds.chapter_no <> st.chapter_no) ${projectId ? "AND pd.project_id = $1" : ""}
       ORDER BY ds.project_document_id`,
      projectId ? [projectId] : []
    )
  ).rows as { id: string; docId: string; chapterNo: string; standardNo: string; title: string; override: string | null; snapshotted: boolean | number }[];
  const result: RestoreResult = { restored: 0, skipped: [] };
  const byDoc = new Map<string, typeof rows>();
  for (const r of rows) {
    if (isPlaceholderTitle(r.title) && r.chapterNo === r.standardNo) continue; // 사업에 맞게 적은 제목은 둔다
    (byDoc.get(r.docId) ?? byDoc.set(r.docId, []).get(r.docId)!).push(r);
  }
  for (const [docId, list] of byDoc) {
    const fix = list.filter((r) => {
      if (!r.snapshotted) return true;
      result.skipped.push({ documentId: docId, chapterNo: r.chapterNo, reason: "확정 버전에 포함" });
      return false;
    });
    const moving = new Set(fix.filter((r) => r.chapterNo !== r.standardNo).map((r) => r.id));
    // 서식 번호를 움직이지 않는 다른 절이 쓰고 있으면 되돌릴 수 없다.
    const holders = new Map(
      ((await db.query(`SELECT id, chapter_no AS c FROM document_sections WHERE project_document_id = $1`, [docId])).rows as { id: string; c: string }[]).map((h) => [h.c, h.id])
    );
    // 하나를 빼면 그 절의 번호가 그대로 남아 다른 절을 막을 수 있으므로, 더 뺄 것이 없을 때까지 되풀이한다.
    let plan = fix;
    for (let changed = true; changed; ) {
      changed = false;
      plan = plan.filter((r) => {
        const holder = holders.get(r.standardNo);
        if (r.chapterNo === r.standardNo || !holder || holder === r.id || moving.has(holder)) return true;
        result.skipped.push({ documentId: docId, chapterNo: r.chapterNo, reason: `서식 번호 ${r.standardNo}를 다른 절이 쓰고 있음` });
        moving.delete(r.id);
        changed = true;
        return false;
      });
    }
    // 번호를 서로 바꾼 경우에도 UNIQUE에 걸리지 않게 임시 번호를 거친다.
    for (const r of plan) if (r.chapterNo !== r.standardNo) await db.query(`UPDATE document_sections SET chapter_no = $1 WHERE id = $2`, [`~${r.id}`, r.id]);
    for (const r of plan) {
      await db.query(`UPDATE document_sections SET chapter_no = $1, title_override = $3 WHERE id = $2`, [r.standardNo, r.id, isPlaceholderTitle(r.title) ? r.override : null]);
      result.restored += 1;
    }
  }
  return result;
}
