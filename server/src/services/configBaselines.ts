import { pool, QueryableClient } from "../db";
import { conflict, withTransaction } from "../http";

type Queryable = Pick<QueryableClient, "query">;

// 형상 기준선: 「무기체계 소프트웨어 개발 및 관리 매뉴얼」(개정안) 3장 Ⅰ.3.나.마).
//   기능 기준선 = 기능형상식별서(체계요구사항명세서·체계설계기술서), SFR에서 승인
//   개발 기준선 = 개발형상식별서(SRS·SDD·IDD), CDR에서 승인
//   제품 기준선 = 제품형상식별서(SPS·SVD), 개발시험평가 뒤 사업관리부서가 승인
// 종류를 고르면 그 문서들(CSCI별 문서 포함, 테일러링으로 뺀 문서 제외)의 최신 승인 버전을 묶는다.
// 기준선은 기록이다: 고치거나 지우지 않고, 다시 설정하면 같은 종류의 다음 차수(seq)를 만든다.
export const BASELINE_TYPES = ["FUNCTIONAL", "DEVELOPMENT", "PRODUCT"] as const;
export type BaselineType = (typeof BASELINE_TYPES)[number];

export const BASELINE_KINDS: Record<BaselineType, { name: string; docs: readonly string[]; milestone: string | null }> = {
  FUNCTIONAL: { name: "기능 기준선", docs: ["SSRS", "SSDD"], milestone: "SFR" },
  DEVELOPMENT: { name: "개발 기준선", docs: ["SRS", "SDD", "IDD"], milestone: "CDR" },
  PRODUCT: { name: "제품 기준선", docs: ["SPS", "SVD"], milestone: null },
};

const BASELINE_COLUMNS = `b.id, b.project_id AS "projectId", b.baseline_type AS "baselineType", b.seq, b.milestone, b.note,
  b.approved_date AS "approvedDate", b.approving_body AS "approvingBody", b.created_at AS "createdAt", u.name AS "createdByName"`;

async function documentsOf(db: Queryable, baselineIds: string[]) {
  if (baselineIds.length === 0) return new Map<string, unknown[]>();
  const { rows } = await db.query(
    `SELECT bdv.baseline_id AS "baselineId", dv.id AS "versionId", dv.version_no AS "versionNo", pd.id AS "documentId",
            pd.document_type_code AS "documentTypeCode", d.name AS "deviceName"
       FROM baseline_document_versions bdv
       JOIN document_versions dv ON dv.id = bdv.document_version_id
       JOIN project_documents pd ON pd.id = dv.project_document_id
       LEFT JOIN devices d ON d.id = pd.device_id
      WHERE bdv.baseline_id = ANY($1)
      ORDER BY pd.document_type_code, d.name NULLS FIRST`,
    [baselineIds]
  );
  const out = new Map<string, unknown[]>();
  for (const r of rows) {
    const { baselineId, ...rest } = r;
    (out.get(baselineId) ?? out.set(baselineId, []).get(baselineId)!).push(rest);
  }
  return out;
}

export async function listBaselines(projectId: string) {
  const { rows } = await pool.query(
    `SELECT ${BASELINE_COLUMNS} FROM baselines b LEFT JOIN users u ON u.id = b.created_by WHERE b.project_id = $1 ORDER BY b.created_at DESC, b.seq DESC`,
    [projectId]
  );
  const docs = await documentsOf(pool, rows.map((r) => r.id));
  return rows.map((r) => ({ ...r, documents: docs.get(r.id) ?? [] }));
}

/** 없으면 undefined. */
export async function getBaseline(baselineId: string) {
  const { rows } = await pool.query(`SELECT ${BASELINE_COLUMNS} FROM baselines b LEFT JOIN users u ON u.id = b.created_by WHERE b.id = $1`, [baselineId]);
  if (!rows[0]) return undefined;
  return { ...rows[0], documents: (await documentsOf(pool, [baselineId])).get(baselineId) ?? [] };
}

/**
 * 기준선을 설정한다(같은 종류가 있으면 다음 차수). 대상 문서가 없거나 승인된 버전이 없는 문서가 있으면 409와 목록.
 * 묶인 문서 가운데 상태가 '승인'인 것은 '기준선'으로 표시한다.
 */
export async function createBaseline(projectId: string, input: { baselineType: BaselineType; note?: string; userId: string | null }) {
  const kind = BASELINE_KINDS[input.baselineType];
  return withTransaction(async (client) => {
    const docs = (
      await client.query(
        `SELECT pd.id, pd.document_type_code AS code, d.name AS "deviceName",
                (SELECT dv.id FROM document_versions dv WHERE dv.project_document_id = pd.id AND dv.status = 'APPROVED' ORDER BY dv.created_at DESC LIMIT 1) AS "versionId"
           FROM project_documents pd LEFT JOIN devices d ON d.id = pd.device_id
          WHERE pd.project_id = $1 AND pd.document_type_code = ANY($2) AND pd.status <> 'TAILORED_OUT'
          ORDER BY pd.document_type_code, d.name NULLS FIRST`,
        [projectId, kind.docs]
      )
    ).rows as { id: string; code: string; deviceName: string | null; versionId: string | null }[];
    const label = (d: { code: string; deviceName: string | null }) => (d.deviceName ? `${d.code}(${d.deviceName})` : d.code);
    if (docs.length === 0) {
      throw conflict(`${kind.name}에 넣을 문서가 없습니다. ${kind.docs.join("·")}를 작성 대상으로 고르세요.`);
    }
    const missing = docs.filter((d) => !d.versionId);
    if (missing.length > 0) {
      throw conflict(`승인된 버전이 없는 문서가 있어 ${kind.name}을 설정할 수 없습니다: ${missing.map(label).join(", ")}`);
    }
    const seq = Number((await client.query(`SELECT COALESCE(MAX(seq), 0) AS n FROM baselines WHERE project_id = $1 AND baseline_type = $2`, [projectId, input.baselineType])).rows[0].n) + 1;
    const created = (
      await client.query(
        `INSERT INTO baselines (project_id, baseline_type, seq, milestone, note, approved_date, created_by)
         VALUES ($1,$2,$3,$4,$5, current_date, $6) RETURNING id`,
        [projectId, input.baselineType, seq, kind.milestone, input.note?.trim() || null, input.userId]
      )
    ).rows[0].id as string;
    for (const d of docs) {
      await client.query(`INSERT INTO baseline_document_versions (baseline_id, document_version_id) VALUES ($1,$2)`, [created, d.versionId]);
    }
    await client.query(`UPDATE project_documents SET status = 'BASELINED', updated_at = now() WHERE id = ANY($1) AND status = 'APPROVED'`, [docs.map((d) => d.id)]);
    const row = (await client.query(`SELECT ${BASELINE_COLUMNS} FROM baselines b LEFT JOIN users u ON u.id = b.created_by WHERE b.id = $1`, [created])).rows[0];
    return { ...row, documents: (await documentsOf(client, [created])).get(created) ?? [] };
  });
}

/** 문서의 어떤 버전이라도 형상 기준선에 들어 있으면 true(그 뒤의 새 버전은 형상통제 대상). */
export async function isBaselined(db: Queryable, documentId: string): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT 1 AS x FROM baseline_document_versions bdv JOIN document_versions dv ON dv.id = bdv.document_version_id WHERE dv.project_document_id = $1 LIMIT 1`,
    [documentId]
  );
  return rows.length > 0;
}
