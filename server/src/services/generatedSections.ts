import { Queryable } from "./generatedBlocks";
import { log } from "../logger";

// 다른 자료(CSC/CSU 구성, 요구사항, 시험 케이스)에서 문서 목차의 절을 자동으로 만드는 공통 규칙.
// 자동 생성한 절은 document_sections.generated_kind가 표시되고(목차에서 직접 고칠 수 없다), 대상은
// generated_unit_id(구성 단위) 또는 generated_key(요구사항·시험 식별자)로 기억한다.
// 무엇을 만들지는 호출한 쪽이 정한다: services/unitSections.ts(SDD), services/requirementDocs.ts(SRS·STD).

export interface DesiredSection {
  key: string;
  kind: string;
  /** 대상 구성 단위(CSC/CSU) */
  unitId: string | null;
  /** 대상 항목의 식별자(요구사항·시험). 구성 단위가 아닌 대상에 쓴다 */
  itemKey?: string | null;
  chapterNo: string;
  title: string;
  /** 부모 절의 장번호(표준 목차의 절 또는 같은 목록 안의 절) */
  parentChapterNo: string;
  /** 절을 처음 만들 때 넣는 블록 */
  blocks: { blockType: "TEXT" | "TABLE" | "DIAGRAM"; payload: Record<string, unknown> }[];
}

export const keyOf = (kind: string, target: string | null | undefined) => `${kind}:${target ?? ""}`;

interface ExistingRow {
  id: string;
  parentId: string | null;
  chapterNo: string;
  title: string;
  kind: string;
  unitId: string | null;
  itemKey: string | null;
  snapshotted: boolean;
  /** 사람이 고친 블록이 있는지(있으면 지우지 않고 직접 추가한 절로 남긴다) */
  touched: boolean;
}

export interface SyncResult {
  created: number;
  updated: number;
  removed: number;
  kept: number;
  /** 만들었거나 이미 있던 절: 키(종류:대상) → 절 id와 실제 장번호 */
  placed: Map<string, { id: string; chapterNo: string }>;
}

/**
 * 문서의 자동 생성 절을 원하는 목록(allDesired)에 맞춘다. owns가 참인 종류의 자동 절만 다룬다.
 *  - 확정한 버전(스냅샷)에 들어간 절이 하나라도 있으면 "고정 번호 모드": 이미 있는 절의 번호·제목은 건드리지 않고(확정본이 달라지지 않게), 새 절은 남는 번호에 덧붙인다.
 *  - 없으면 목록 순서대로 번호를 다시 매기고 제목을 맞춘다.
 *  - 대상이 사라진 절은, 사람이 고친 내용이 없고 확정본에도 없으면 지우고, 아니면 직접 추가한 절로 남긴다(내용 보존).
 */
export async function syncSections(db: Queryable, docId: string, allDesired: DesiredSection[], owns: (kind: string) => boolean): Promise<SyncResult> {
  const result: SyncResult = { created: 0, updated: 0, removed: 0, kept: 0, placed: new Map() };

  // 1) 지금 있는 절
  const sections = (
    await db.query(
      `SELECT ds.id, ds.parent_section_id AS "parentId", ds.chapter_no AS "chapterNo", ds.title, ds.generated_kind AS kind, ds.generated_unit_id AS "unitId", ds.generated_key AS "itemKey",
              EXISTS (SELECT 1 FROM document_version_snapshots s WHERE s.section_id = ds.id) AS snapshotted,
              EXISTS (SELECT 1 FROM section_block_bindings sbb JOIN content_block_revisions r ON r.block_id = sbb.block_id
                      WHERE sbb.section_id = ds.id AND (r.author_id IS NOT NULL OR r.revision_no > 1)) AS touched
       FROM document_sections ds WHERE ds.project_document_id = $1`,
      [docId]
    )
  ).rows as (ExistingRow & { kind: string | null })[];
  const byChapter = new Map(sections.map((s) => [s.chapterNo, s]));
  const generated = sections.filter((s): s is ExistingRow => !!s.kind && owns(s.kind));
  const existingByKey = new Map(generated.map((s) => [keyOf(s.kind, s.unitId ?? s.itemKey), s]));
  const hasParent = (n: string) => byChapter.has(n);

  // 2) 부모가 될 표준 절(3.2, 4.1 등 — 이 함수가 만들지 않는 절)이 지워졌으면 그 가지는 만들지 않는다.
  const ownChapters = new Set(allDesired.map((d) => d.chapterNo));
  const desired = allDesired.filter((d) => ownChapters.has(d.parentChapterNo) || hasParent(d.parentChapterNo));
  const desiredKeys = new Set(allDesired.map((d) => d.key));
  const obsolete = generated.filter((s) => !desiredKeys.has(keyOf(s.kind, s.unitId ?? s.itemKey)));
  // 자동 생성 표가 원천 자료를 따라 다시 쓰이면 리비전이 2 이상이 된다. 그것은 사람이 고친 것이 아니므로 다시 가려낸다:
  // 사람이 저장한 리비전(author_id)이 있거나, 자동 생성 표시가 한 번도 없던 블록이 고쳐졌을 때만 "사람이 고친 절"이다.
  for (const sec of obsolete.filter((o) => o.touched)) {
    const revs = (
      await db.query(
        `SELECT r.block_id AS b, r.revision_no AS n, r.author_id AS a, r.payload FROM section_block_bindings sbb JOIN content_block_revisions r ON r.block_id = sbb.block_id WHERE sbb.section_id = $1`,
        [sec.id]
      )
    ).rows as { b: string; n: number; a: string | null; payload: { generator?: unknown } | null }[]; // 열 이름은 payload 그대로(SQLite 계층이 이름으로 JSON을 푼다)
    const auto = new Set(revs.filter((r) => r.payload?.generator).map((r) => r.b));
    sec.touched = revs.some((r) => r.a != null || (Number(r.n) > 1 && !auto.has(r.b)));
  }
  // 사람이 고쳤거나 확정본에 든 절은 지우지 않는다. 그 절의 부모(구성에서 만든 묶음 절)도 함께 남긴다 — 부모를 지우면 하위 절이 따라 지워진다.
  const protectedIds = new Set(obsolete.filter((s) => s.touched || s.snapshotted).map((s) => s.id));
  const byId = new Map(sections.map((s) => [s.id, s]));
  // oxlint-disable-next-line unicorn/no-useless-spread -- 도는 동안 같은 Set에 부모를 더하므로 처음 목록을 복사해서 돈다
  for (const id of [...protectedIds]) {
    for (let p = byId.get(id)?.parentId; p; p = byId.get(p)?.parentId ?? null) protectedIds.add(p);
  }
  // 지울 절의 번호는 다시 쓸 수 있다.
  const removable = obsolete.filter((s) => !protectedIds.has(s.id));
  // 확정본에 든 절이 있거나 사람이 고친 절이 사라진 구성에 남게 되면, 번호를 다시 매기지 않고 덧붙이기만 한다(그 절들의 번호를 지키려고).
  const frozen = generated.some((s) => s.snapshotted) || protectedIds.size > 0;

  // 3) 번호 배정
  const used = new Set(sections.filter((s) => !removable.some((r) => r.id === s.id)).map((s) => s.chapterNo));
  const assigned = new Map<string, string>(); // desired 장번호(원래) → 실제 장번호
  const parentOf = (d: DesiredSection) => assigned.get(d.parentChapterNo) ?? d.parentChapterNo;
  const plan: { d: DesiredSection; chapterNo: string; existing?: ExistingRow }[] = [];
  for (const d of desired) {
    if (ownChapters.has(d.parentChapterNo) && !assigned.has(d.parentChapterNo)) continue; // 상위 절을 건너뛰었으면 하위 절도 만들지 않는다
    const existing = existingByKey.get(d.key);
    let chapterNo = d.chapterNo;
    if (frozen) {
      if (existing) chapterNo = existing.chapterNo;
      else {
        const parent = parentOf(d);
        let n = 1;
        while (used.has(`${parent}.${n}`)) n += 1;
        chapterNo = `${parent}.${n}`;
      }
    } else {
      const holder = byChapter.get(chapterNo);
      const holderWillMove = holder?.kind && !removable.some((r) => r.id === holder.id) && desiredKeys.has(keyOf(holder.kind, holder.unitId ?? holder.itemKey));
      if (holder && holder.id !== existing?.id && !holderWillMove && !removable.some((r) => r.id === holder.id)) {
        // 직접 추가한 절이 이 번호를 쓰고 있으면 건너뛴다(사용자 내용을 옮기지 않는다).
        log.warn(`[sections] ${chapterNo}는 직접 추가한 절이 쓰고 있어 건너뜁니다.`);
        continue;
      }
    }
    assigned.set(d.chapterNo, chapterNo);
    used.add(chapterNo);
    plan.push({ d, chapterNo, existing });
  }

  // 4) 사라진 구성의 절은 위에서 가려 두었다(obsolete).

  // 5) 적용: 번호가 바뀌는 절은 임시 번호로 옮긴 뒤 최종 번호를 준다(UNIQUE 충돌 방지).
  for (const p of plan) {
    if (p.existing && p.existing.chapterNo !== p.chapterNo && !p.existing.snapshotted) {
      await db.query(`UPDATE document_sections SET chapter_no = $1 WHERE id = $2`, [`~${p.existing.id}`, p.existing.id]);
    }
  }
  for (const s of obsolete) {
    if (!protectedIds.has(s.id)) {
      await db.query(`DELETE FROM document_sections WHERE id = $1`, [s.id]);
      result.removed += 1;
    } else {
      await db.query(`UPDATE document_sections SET generated_kind = NULL, generated_unit_id = NULL, generated_key = NULL WHERE id = $1`, [s.id]);
      result.kept += 1;
    }
  }
  const idByChapter = new Map<string, string>(sections.filter((s) => !obsolete.some((o) => o.id === s.id)).map((s) => [s.chapterNo, s.id]));
  const idOfPlanned = new Map<string, string>(); // 실제 장번호 → 절 id
  let order = Number((await db.query(`SELECT COALESCE(MAX(order_index), -1) + 1 AS next FROM document_sections WHERE project_document_id = $1`, [docId])).rows[0].next);
  for (const p of plan) {
    const parentNo = ownChapters.has(p.d.parentChapterNo) ? assigned.get(p.d.parentChapterNo) : p.d.parentChapterNo;
    const parentId = (parentNo && (idOfPlanned.get(parentNo) ?? idByChapter.get(parentNo))) ?? null;
    if (p.existing) {
      const frozenRow = p.existing.snapshotted;
      if (!frozenRow && (p.existing.chapterNo !== p.chapterNo || p.existing.title !== p.d.title)) {
        await db.query(`UPDATE document_sections SET chapter_no = $1, title = $2, title_override = NULL, parent_section_id = $3 WHERE id = $4`, [p.chapterNo, p.d.title, parentId, p.existing.id]);
        result.updated += 1;
      }
      idOfPlanned.set(p.chapterNo, p.existing.id);
      result.placed.set(p.d.key, { id: p.existing.id, chapterNo: p.existing.snapshotted ? p.existing.chapterNo : p.chapterNo });
      continue;
    }
    const inserted = await db.query(
      `INSERT INTO document_sections (project_document_id, template_section_id, parent_section_id, chapter_no, title, order_index, generated_kind, generated_unit_id, generated_key)
       VALUES ($1, NULL, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [docId, parentId, p.chapterNo, p.d.title, order++, p.d.kind, p.d.unitId, p.d.itemKey ?? null]
    );
    const sectionId = inserted.rows[0].id as string;
    idOfPlanned.set(p.chapterNo, sectionId);
    result.placed.set(p.d.key, { id: sectionId, chapterNo: p.chapterNo });
    result.created += 1;
    for (let i = 0; i < p.d.blocks.length; i++) {
      const b = p.d.blocks[i];
      const block = await db.query(`INSERT INTO content_blocks (scope, block_type, owner_section_id) VALUES ('LOCAL', $1, $2) RETURNING id`, [b.blockType, sectionId]);
      await db.query(`INSERT INTO section_block_bindings (section_id, block_id, order_index) VALUES ($1,$2,$3)`, [sectionId, block.rows[0].id, i]);
      await db.query(`INSERT INTO content_block_revisions (block_id, revision_no, payload) VALUES ($1,1,$2)`, [block.rows[0].id, b.payload]);
    }
  }
  return result;
}
