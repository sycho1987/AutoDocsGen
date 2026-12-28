import { pool } from "../db";
import { conflict, isUuid, notFound, unprocessable } from "../http";
import { insertRevision } from "./blocks";

// 블록의 이전 내용 보기와 되돌리기. 이력은 저장할 때마다 쌓인 리비전 그대로이고, 되돌리기도 그 내용을 새 리비전으로 더할 뿐 이력을 지우지 않는다.

const MAX_HISTORY = 200;

export interface BlockHistoryEntry {
  id: string;
  revisionNo: number;
  createdAt: string;
  authorName: string | null;
  auto: boolean;
  versions: string[];
}

export async function blockHistory(blockId: string): Promise<BlockHistoryEntry[]> {
  const { rows } = await pool.query(
    `SELECT r.id, r.revision_no AS "revisionNo", r.created_at AS "createdAt", u.name AS "authorName",
            CASE WHEN CAST(r.payload AS TEXT) LIKE '%"generator":%' THEN 1 ELSE 0 END AS auto
     FROM content_block_revisions r LEFT JOIN users u ON u.id = r.author_id
     WHERE r.block_id = $1 ORDER BY r.revision_no DESC LIMIT ${MAX_HISTORY}`,
    [blockId]
  );
  // 이 블록이 든 확정 버전(공유 블록이면 여러 문서에 들어 있을 수 있어 문서 종류를 함께 적는다).
  const used = (
    await pool.query(
      `SELECT DISTINCT s.block_revision_id AS id, pd.document_type_code AS code, v.version_no AS no
       FROM document_version_snapshots s
       JOIN document_versions v ON v.id = s.document_version_id
       JOIN project_documents pd ON pd.id = v.project_document_id
       WHERE s.block_id = $1 ORDER BY pd.document_type_code, v.version_no`,
      [blockId]
    )
  ).rows as { id: string; code: string; no: string }[];
  return rows.map((r) => ({ ...r, auto: Boolean(r.auto), versions: used.filter((x) => x.id === r.id).map((x) => `${x.code} ${x.no}`) }));
}

export async function getRevision(blockId: string, revisionId: string) {
  const row = isUuid(revisionId)
    ? (
        await pool.query(
          `SELECT id, block_id AS "blockId", revision_no AS "revisionNo", payload, author_id AS "authorId", created_at AS "createdAt"
           FROM content_block_revisions WHERE id = $1 AND block_id = $2`,
          [revisionId, blockId]
        )
      ).rows[0]
    : undefined;
  if (!row) throw notFound("이전 내용을 찾을 수 없습니다.");
  return row as { id: string; payload: unknown };
}

/** seenLatestId: 화면에서 본 최신 리비전. 그 사이 다른 사람이 저장했으면 모르고 덮지 않게 409로 알린다. */
export async function restoreRevision(blockId: string, revisionId: string, seenLatestId: string, userId?: string) {
  const target = await getRevision(blockId, revisionId);
  const latest = (await pool.query(`SELECT id FROM content_block_revisions WHERE block_id = $1 ORDER BY revision_no DESC LIMIT 1`, [blockId])).rows[0] as { id: string };
  if (latest.id !== seenLatestId) throw conflict("그 사이 이 블록이 새로 저장되었습니다. 화면을 새로 고쳐 지금 내용을 확인하세요.");
  if (latest.id === target.id) throw unprocessable("이미 지금 내용입니다.");
  // 자동 생성 표시를 두면 자료가 바뀔 때 되돌린 내용이 다시 덮인다. 사람이 고른 내용이므로 직접 고친 것과 같이 표시를 뺀다.
  const { generator: _generator, ...payload } = (target.payload ?? {}) as Record<string, unknown>;
  return insertRevision(blockId, payload, userId);
}
