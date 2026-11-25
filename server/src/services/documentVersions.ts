import { withTransaction } from "../http";
import { refreshReflected, validateVersionChangeRequests } from "./changeRequests";

export const DOCUMENT_VERSION_COLUMNS = `id, project_document_id AS "projectDocumentId", version_no AS "versionNo",
  revision_date AS "revisionDate", change_summary AS "changeSummary", related_basis AS "relatedBasis", status`;

// 문서의 현재 절/블록 상태를 스냅샷으로 확정해 새 버전(Ver 1.N)을 만들고, 검토 워크플로우를 DRAFTING으로 시작한다.
// changeRequestNos: 이 버전의 근거가 된 변경요청(services/changeRequests.ts). 엄격 프로젝트의 기준선 문서는 필수이고,
// 번호는 제개정 이력의 "관련 근거"에 들어가며, 대상 문서가 모두 확정된 변경요청은 '반영'이 된다.
export function createDocumentVersion(input: {
  documentId: string;
  changeSummary: string;
  relatedBasis?: string;
  changeRequestNos?: string[];
  userId: string | null;
}) {
  const { documentId, changeSummary, userId } = input;
  const crNos = [...new Set(input.changeRequestNos ?? [])];
  const relatedBasis = [crNos.join(", "), input.relatedBasis?.trim()].filter(Boolean).join(" / ") || undefined;
  return withTransaction(async (client) => {
    await validateVersionChangeRequests(client, documentId, crNos);
    const existing = await client.query(
      `SELECT count(*)::int AS n FROM document_versions WHERE project_document_id = $1`,
      [documentId]
    );
    const versionNo = `Ver 1.${existing.rows[0].n}`;

    const versionResult = await client.query(
      `INSERT INTO document_versions
         (project_document_id, version_no, change_summary, related_basis)
       VALUES ($1,$2,$3,$4)
       RETURNING ${DOCUMENT_VERSION_COLUMNS}`,
      [documentId, versionNo, changeSummary, relatedBasis ?? null]
    );
    const version = versionResult.rows[0];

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
      `INSERT INTO review_workflow_states (entity_type, entity_id, state, transitioned_by)
       VALUES ('DOCUMENT_VERSION', $1, 'DRAFTING', $2)`,
      [version.id, userId]
    );

    await client.query(`UPDATE project_documents SET status = 'REVIEW', updated_at = now() WHERE id = $1`, [
      documentId,
    ]);

    for (const crNo of crNos) {
      await client.query(`INSERT INTO document_version_change_requests (document_version_id, cr_no) VALUES ($1,$2)`, [version.id, crNo]);
    }
    await refreshReflected(client, crNos, userId);

    return version;

  });
}
