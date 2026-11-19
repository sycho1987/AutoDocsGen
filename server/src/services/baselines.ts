import { pool } from "../db";
import { conflict, withTransaction } from "../http";

export const BASELINE_TYPES = ["FUNCTIONAL", "DEVELOPMENT", "PRODUCT"] as const;
export type BaselineType = (typeof BASELINE_TYPES)[number];

const BASELINE_COLUMNS = `id, project_id AS "projectId", baseline_type AS "baselineType",
  approved_date AS "approvedDate", approving_body AS "approvingBody"`;

async function documentVersionIdsOf(baselineId: string): Promise<string[]> {
  const { rows } = await pool.query(
    `SELECT document_version_id AS "documentVersionId" FROM baseline_document_versions WHERE baseline_id = $1`,
    [baselineId]
  );
  return rows.map((v) => v.documentVersionId);
}

export async function listBaselines(projectId: string) {
  const { rows } = await pool.query(`SELECT ${BASELINE_COLUMNS} FROM baselines WHERE project_id = $1 ORDER BY baseline_type`, [
    projectId,
  ]);
  const result = [];
  for (const b of rows) result.push({ ...b, documentVersionIds: await documentVersionIdsOf(b.id) });
  return result;
}

/** 없으면 undefined. */
export async function getBaseline(baselineId: string) {
  const { rows } = await pool.query(`SELECT ${BASELINE_COLUMNS} FROM baselines WHERE id = $1`, [baselineId]);
  if (!rows[0]) return undefined;
  return { ...rows[0], documentVersionIds: await documentVersionIdsOf(baselineId) };
}

/** 베이스라인을 만들거나(같은 유형이 있으면 갱신) 포함할 문서 버전을 교체한다. 포함 버전은 모두 APPROVED여야 한다. */
export async function upsertBaseline(
  projectId: string,
  input: { baselineType: BaselineType; approvingBody?: string; documentVersionIds: string[] }
) {
  const { baselineType, approvingBody, documentVersionIds } = input;
  return withTransaction(async (client) => {
    // 이 프로젝트의 문서 버전만 넣을 수 있다(다른 프로젝트의 버전 id를 끼워 넣지 못하게).
    const statuses = await client.query(
      `SELECT dv.id, dv.status, pd.project_id AS "projectId" FROM document_versions dv JOIN project_documents pd ON pd.id = dv.project_document_id WHERE dv.id = ANY($1)`,
      [documentVersionIds]
    );
    const notApproved = statuses.rows.filter((r) => r.status !== "APPROVED" || r.projectId !== projectId);
    if (notApproved.length > 0 || statuses.rows.length !== new Set(documentVersionIds).size) {
      throw conflict("포함하려는 문서버전 중 APPROVED가 아니거나 존재하지 않는 버전이 있습니다.");
    }

    const baseline = await client.query(
      `INSERT INTO baselines (project_id, baseline_type, approving_body, approved_date)
       VALUES ($1,$2,$3, current_date)
       ON CONFLICT (project_id, baseline_type)
       DO UPDATE SET approving_body = EXCLUDED.approving_body, approved_date = EXCLUDED.approved_date
       RETURNING ${BASELINE_COLUMNS}`,
      [projectId, baselineType, approvingBody ?? null]
    );
    const baselineId = baseline.rows[0].id;

    await client.query(`DELETE FROM baseline_document_versions WHERE baseline_id = $1`, [baselineId]);
    for (const versionId of documentVersionIds) {
      await client.query(
        `INSERT INTO baseline_document_versions (baseline_id, document_version_id) VALUES ($1,$2)
         ON CONFLICT DO NOTHING`,
        [baselineId, versionId]
      );
    }
    return { ...baseline.rows[0], documentVersionIds };
  });
}
