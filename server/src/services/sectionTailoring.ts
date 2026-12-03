import { pool, QueryableClient } from "../db";
import { conflict, notFound, unprocessable, withTransaction } from "../http";
import { getSubstitutionTokens, insertSectionFromTemplate, SectionTemplateRow } from "./documentSeeding";
import { assertSectionEditable, isSectionSnapshotted, SNAPSHOTTED_MESSAGE } from "./sectionGuards";

export const NOT_APPLICABLE_TEXT = "해당없음";

const isBlank = (s?: string | null) => !s || !s.trim();

interface SectionWithRule {
  id: string;
  chapterNo: string;
  title: string;
  templateSectionId: string | null;
  level: "REQUIRED" | "CONDITIONAL" | "OPTIONAL" | null; // null = 사용자가 직접 추가한 절
  naAllowed: boolean;
  ruleNote: string | null;
}

async function loadSection(db: Pick<QueryableClient, "query">, documentId: string, sectionId: string): Promise<SectionWithRule> {
  const { rows } = await db.query(
    `SELECT ds.id, ds.chapter_no AS "chapterNo", COALESCE(ds.title_override, ds.title) AS title,
            ds.template_section_id AS "templateSectionId",
            st.requirement_level AS level, st.na_allowed AS "naAllowed", st.rule_note AS "ruleNote"
     FROM document_sections ds
     LEFT JOIN section_templates st ON st.id = ds.template_section_id
     WHERE ds.id = $1 AND ds.project_document_id = $2`,
    [sectionId, documentId]
  );
  if (!rows[0]) throw notFound();
  return { ...rows[0], naAllowed: Boolean(rows[0].naAllowed), level: rows[0].level ?? null };
}

async function recordTailoring(
  db: Pick<QueryableClient, "query">,
  input: { documentId: string; section: SectionWithRule; action: "REMOVED" | "NOT_APPLICABLE"; reason?: string; actorId?: string }
) {
  await db.query(
    `INSERT INTO section_tailoring_records (project_document_id, template_section_id, chapter_no, title, action, reason, actor_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (project_document_id, chapter_no)
     DO UPDATE SET action = EXCLUDED.action, reason = EXCLUDED.reason, actor_id = EXCLUDED.actor_id,
                   template_section_id = EXCLUDED.template_section_id, title = EXCLUDED.title, created_at = now()`,
    [
      input.documentId,
      input.section.templateSectionId,
      input.section.chapterNo,
      input.section.title,
      input.action,
      input.reason?.trim() || null,
      input.actorId ?? null,
    ]
  );
}

/**
 * 절을 삭제한다. 직접 추가한 절은 자유롭게 삭제하고, 표준 목차의 절은 규칙에 따른다.
 *  - REQUIRED(필수): 삭제 불가 — 해당 사항이 없으면 "해당없음"으로 표시한다.
 *  - CONDITIONAL(조건부): 사유(조건 충족 근거)를 남겨야 삭제할 수 있다.
 *  - OPTIONAL(생략 가능): 사유 없이 삭제할 수 있다.
 * 삭제한 표준 절은 section_tailoring_records에 남고, restoreSection으로 되살릴 수 있다(하위 절 포함, 내용은 예시 상태로 복원).
 */
export async function removeSection(input: { documentId: string; sectionId: string; reason?: string; actorId?: string }) {
  const { documentId, sectionId, reason, actorId } = input;
  await assertSectionEditable(sectionId);
  const section = await loadSection(pool, documentId, sectionId);

  if (section.level === null) {
    await pool.query(`DELETE FROM document_sections WHERE id = $1`, [sectionId]);
    return;
  }
  if (section.level === "REQUIRED") {
    throw conflict(
      `${section.chapterNo} ${section.title}은(는) 표준 목차의 필수 절이라 삭제할 수 없습니다. 해당 사항이 없으면 '해당없음'으로 표시하세요.`
    );
  }
  if (section.level === "CONDITIONAL" && isBlank(reason)) {
    throw unprocessable(`이 절은 조건을 만족할 때만 삭제할 수 있습니다(${section.ruleNote ?? "조건 확인 필요"}). 삭제 사유를 입력하세요.`);
  }

  await withTransaction(async (client) => {
    const descendants = (
      await client.query(
        `SELECT id, template_section_id AS "templateSectionId", chapter_no AS "chapterNo" FROM document_sections
         WHERE project_document_id = $1 AND chapter_no LIKE $2`,
        [documentId, `${section.chapterNo}.%`]
      )
    ).rows;
    for (const d of descendants) {
      if (!d.templateSectionId) {
        throw conflict(`직접 추가한 하위 절(${d.chapterNo})이 있어 삭제할 수 없습니다. 먼저 하위 절을 정리하세요.`);
      }
      if (await isSectionSnapshotted(d.id)) throw conflict(`${d.chapterNo}: ${SNAPSHOTTED_MESSAGE}`);
    }
    await recordTailoring(client, { documentId, section, action: "REMOVED", reason, actorId });
    await client.query(`DELETE FROM document_sections WHERE id = $1`, [sectionId]);
  });
}

/** 삭제했던 표준 절(과 그 하위 절)을 템플릿 상태로 되살린다. */
export async function restoreSection(input: { projectId: string; documentId: string; chapterNo: string }) {
  const { projectId, documentId, chapterNo } = input;
  return withTransaction(async (client) => {
    const record = (
      await client.query(
        `SELECT template_section_id AS "templateSectionId" FROM section_tailoring_records
         WHERE project_document_id = $1 AND chapter_no = $2 AND action = 'REMOVED'`,
        [documentId, chapterNo]
      )
    ).rows[0];
    if (!record) throw notFound(undefined, "제외한 기록이 없는 절입니다.");
    if (!record.templateSectionId) throw conflict("원본 표준 절을 찾을 수 없어 복원할 수 없습니다.");

    const doc = (await client.query(`SELECT document_type_code AS code FROM project_documents WHERE id = $1`, [documentId])).rows[0];
    if ((await client.query(`SELECT 1 FROM document_sections WHERE project_document_id = $1 AND chapter_no = $2`, [documentId, chapterNo])).rowCount) {
      throw conflict(`${chapterNo} 절이 이미 있습니다.`);
    }

    const root = (
      await client.query(
        `SELECT id, parent_section_id, order_index, chapter_no, title, sample_content FROM section_templates WHERE id = $1`,
        [record.templateSectionId]
      )
    ).rows[0] as SectionTemplateRow | undefined;
    if (!root) throw conflict("원본 표준 절을 찾을 수 없어 복원할 수 없습니다.");

    let parentSectionId: string | null = null;
    if (root.parent_section_id) {
      const parent = (
        await client.query(`SELECT id FROM document_sections WHERE project_document_id = $1 AND template_section_id = $2`, [
          documentId,
          root.parent_section_id,
        ])
      ).rows[0];
      if (!parent) throw conflict("상위 절이 없어 복원할 수 없습니다. 상위 절을 먼저 복원하세요.");
      parentSectionId = parent.id;
    }

    const tokens = await getSubstitutionTokens(client, projectId);
    const idByTemplate = new Map<string, string>();
    idByTemplate.set(root.id, await insertSectionFromTemplate(client, documentId, root, parentSectionId, tokens));

    const descendants = (
      await client.query(
        `SELECT id, parent_section_id, order_index, chapter_no, title, sample_content FROM section_templates
         WHERE document_type_code = $1 AND chapter_no LIKE $2 AND manual_version = (SELECT manual_version FROM section_templates WHERE id = $3)
         ORDER BY chapter_sort_key(chapter_no)`,
        [doc.code, `${root.chapter_no}.%`, root.id]
      )
    ).rows as SectionTemplateRow[];
    for (const t of descendants) {
      const parent = t.parent_section_id ? idByTemplate.get(t.parent_section_id) ?? null : null;
      idByTemplate.set(t.id, await insertSectionFromTemplate(client, documentId, t, parent, tokens));
    }

    await client.query(`DELETE FROM section_tailoring_records WHERE project_document_id = $1 AND chapter_no = $2`, [documentId, chapterNo]);
    return { id: idByTemplate.get(root.id)!, chapterNo, restoredCount: idByTemplate.size };
  });
}

/**
 * 절을 "해당없음"으로 표시한다. 절(제목)은 표준 목차대로 유지하고 내용만 '해당없음'으로 대체한다.
 * 가이드가 해당없음을 허용하는 절(naAllowed)은 사유가 선택이고, 그 밖의 절은 사유가 필요하다.
 * 이미 손으로 작성한 내용이 있으면 덮어쓰지 않는다(예시 그대로인 블록만 대체).
 */
export async function markNotApplicable(input: { documentId: string; sectionId: string; reason?: string; actorId?: string }) {
  const { documentId, sectionId, reason, actorId } = input;
  await assertSectionEditable(sectionId);
  const section = await loadSection(pool, documentId, sectionId);
  if (section.level === null) throw unprocessable("직접 추가한 절은 '해당없음'으로 표시하지 않고 삭제하거나 내용을 작성하세요.");
  if (!section.naAllowed && isBlank(reason)) {
    throw unprocessable("이 절은 표준 목차의 필수 절입니다. '해당없음'으로 표시하려면 사유를 입력하세요.");
  }

  await withTransaction(async (client) => {
    const blocks = (
      await client.query(
        `SELECT cb.id, cb.scope, (SELECT MAX(revision_no) FROM content_block_revisions WHERE block_id = cb.id) AS "lastRevision",
                (SELECT payload FROM content_block_revisions WHERE block_id = cb.id ORDER BY revision_no DESC LIMIT 1) AS payload
         FROM section_block_bindings sbb JOIN content_blocks cb ON cb.id = sbb.block_id WHERE sbb.section_id = $1`,
        [sectionId]
      )
    ).rows;
    const alreadyNa = blocks.length === 1 && (blocks[0].payload as { markdown?: string } | null)?.markdown === NOT_APPLICABLE_TEXT;
    if (!alreadyNa) {
      if (blocks.some((b) => b.scope !== "LOCAL" || Number(b.lastRevision) > 1)) {
        throw conflict("이미 작성한 내용이 있어 '해당없음'으로 바꿀 수 없습니다. 내용을 직접 지우거나 수정하세요.");
      }
      for (const b of blocks) await client.query(`DELETE FROM content_blocks WHERE id = $1`, [b.id]);
      const block = await client.query(
        `INSERT INTO content_blocks (scope, block_type, owner_section_id) VALUES ('LOCAL','TEXT',$1) RETURNING id`,
        [sectionId]
      );
      await client.query(`INSERT INTO section_block_bindings (section_id, block_id, order_index) VALUES ($1,$2,0)`, [sectionId, block.rows[0].id]);
      await client.query(`INSERT INTO content_block_revisions (block_id, revision_no, payload) VALUES ($1,1,$2)`, [
        block.rows[0].id,
        { markdown: NOT_APPLICABLE_TEXT },
      ]);
    }
    await recordTailoring(client, { documentId, section, action: "NOT_APPLICABLE", reason, actorId });
  });
}

/** '해당없음' 표시 기록을 지운다(내용은 그대로 두므로 이후 직접 작성하면 된다). */
export async function clearNotApplicable(input: { documentId: string; sectionId: string }) {
  const section = await loadSection(pool, input.documentId, input.sectionId);
  await pool.query(
    `DELETE FROM section_tailoring_records WHERE project_document_id = $1 AND chapter_no = $2 AND action = 'NOT_APPLICABLE'`,
    [input.documentId, section.chapterNo]
  );
}
