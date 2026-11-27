import { withTransaction } from "../http";

export const DOCUMENT_VERSION_COLUMNS = `id, project_document_id AS "projectDocumentId", version_no AS "versionNo",
  revision_date AS "revisionDate", change_summary AS "changeSummary", related_basis AS "relatedBasis"`;

// 문서의 현재 절/블록 상태를 스냅샷으로 확정해 새 버전(Ver 1.N)을 만든다.
// 문서의 작성자·검토자·승인자 명단(document_signers)을 그 버전에 복사해 고정한다(나중에 명단을 바꿔도 이 버전의 표지는 그대로).
// 승인 절차는 없다(2026-11-26 사용자 결정): 확정한 버전이 곧 공식 개정본이다.
export function createDocumentVersion(input: { documentId: string; changeSummary: string; relatedBasis?: string; userId: string | null }) {
  const { documentId, changeSummary } = input;
  return withTransaction(async (client) => {
    const existing = await client.query(`SELECT count(*)::int AS n FROM document_versions WHERE project_document_id = $1`, [documentId]);
    const versionNo = `Ver 1.${existing.rows[0].n}`;

    const version = (
      await client.query(
        `INSERT INTO document_versions (project_document_id, version_no, change_summary, related_basis)
         VALUES ($1,$2,$3,$4) RETURNING ${DOCUMENT_VERSION_COLUMNS}`,
        [documentId, versionNo, changeSummary, input.relatedBasis?.trim() || null]
      )
    ).rows[0];

    const bindings = await client.query(
      `SELECT sbb.section_id AS "sectionId", sbb.block_id AS "blockId", sbb.order_index AS "orderIndex",
              (SELECT id FROM content_block_revisions WHERE block_id = sbb.block_id ORDER BY revision_no DESC LIMIT 1) AS "blockRevisionId"
       FROM section_block_bindings sbb
       JOIN document_sections ds ON ds.id = sbb.section_id
       WHERE ds.project_document_id = $1`,
      [documentId]
    );
    for (const b of bindings.rows) {
      if (!b.blockRevisionId) continue; // 아직 리비전이 없는 블록은 스냅샷에서 제외
      await client.query(
        `INSERT INTO document_version_snapshots (document_version_id, section_id, block_id, block_revision_id, order_index)
         VALUES ($1,$2,$3,$4,$5)`,
        [version.id, b.sectionId, b.blockId, b.blockRevisionId, b.orderIndex]
      );
    }

    await client.query(
      `INSERT INTO document_version_signers (document_version_id, role, order_index, org, dept, title, name)
       SELECT $1, role, order_index, org, dept, title, name FROM document_signers WHERE project_document_id = $2`,
      [version.id, documentId]
    );
    // 계획 상태였던 문서는 확정하면 작성 중으로 본다(문서 상태는 계획·작성 중·제외뿐이다).
    await client.query(`UPDATE project_documents SET status = 'DRAFTING', updated_at = now() WHERE id = $1 AND status = 'PLANNED'`, [documentId]);
    return version;
  });
}
