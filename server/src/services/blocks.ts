import { pool } from "../db";
import { notFound, unprocessable, withTransaction } from "../http";
import { syncConceptImage } from "./conceptImage";
import { refreshFromTable } from "./generators";
import { prepareRevisionPayload } from "./revisionPayload";

export const BLOCK_TYPES = ["TEXT", "TABLE", "IMAGE", "DIAGRAM"] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];

export const BLOCK_COLUMNS = `id, scope, block_type AS "blockType", owner_project_id AS "ownerProjectId",
  owner_section_id AS "ownerSectionId"`;

const REVISION_COLUMNS = `id, block_id AS "blockId", revision_no AS "revisionNo", payload, author_id AS "authorId", created_at AS "createdAt"`;

export async function insertRevision(blockId: string, rawPayload: unknown, authorId?: string | null) {
  const payload = await prepareRevisionPayload(rawPayload);
  const { rows } = await pool.query(
    `INSERT INTO content_block_revisions (block_id, revision_no, payload, author_id)
     VALUES ($1, (SELECT COALESCE(MAX(revision_no),0)+1 FROM content_block_revisions WHERE block_id = $1), $2, $3)
     RETURNING ${REVISION_COLUMNS}`,
    [blockId, payload, authorId ?? null]
  );
  // 표가 저장되면 그 표를 원천으로 하는 도식(인터페이스 구성도·조직도·일정도)을 갱신한다.
  if (payload && typeof payload === "object" && Array.isArray((payload as { rows?: unknown }).rows)) await refreshFromTable(blockId);
  // 프로젝트 공유 이미지(개념도)를 올리면 개념도를 쓰는 문서의 그림 자리에 연결한다.
  if (payload && typeof payload === "object" && typeof (payload as { assetUrl?: unknown }).assetUrl === "string") {
    const owner = (await pool.query(`SELECT owner_project_id AS "projectId" FROM content_blocks WHERE id = $1 AND scope = 'SHARED' AND block_type = 'IMAGE'`, [blockId])).rows[0];
    if (owner?.projectId) await syncConceptImage(pool, owner.projectId).catch((err) => console.warn("[concept] 개념도 연결 실패:", err instanceof Error ? err.message : err));
  }
  return rows[0];
}

export async function listRevisions(blockId: string) {
  const { rows } = await pool.query(
    `SELECT ${REVISION_COLUMNS} FROM content_block_revisions WHERE block_id = $1 ORDER BY revision_no DESC`,
    [blockId]
  );
  return rows;
}

/**
 * 절에 블록을 연결한다. existingBlockId가 있으면 그 블록(공유 블록 재사용)을 연결하고,
 * 없으면 blockType/scope로 새 블록(LOCAL은 이 절 소유, SHARED는 프로젝트 소유)을 만든다.
 */
export async function bindBlockToSection(
  sectionId: string,
  input: { existingBlockId?: string; blockType?: BlockType; scope?: "SHARED" | "LOCAL"; orderIndex: number }
) {
  const { existingBlockId, blockType, scope, orderIndex } = input;
  return withTransaction(async (client) => {
    let blockId = existingBlockId;

    if (!blockId) {
      if (!blockType) throw unprocessable("blockType is required for a new block");
      if (scope === "SHARED") {
        const section = await client.query(
          `SELECT pd.project_id AS "projectId" FROM document_sections ds
           JOIN project_documents pd ON pd.id = ds.project_document_id WHERE ds.id = $1`,
          [sectionId]
        );
        if (!section.rows[0]) throw notFound(undefined, "Section not found");
        const inserted = await client.query(
          `INSERT INTO content_blocks (scope, block_type, owner_project_id) VALUES ('SHARED',$1,$2) RETURNING id`,
          [blockType, section.rows[0].projectId]
        );
        blockId = inserted.rows[0].id;
      } else {
        const inserted = await client.query(
          `INSERT INTO content_blocks (scope, block_type, owner_section_id) VALUES ('LOCAL',$1,$2) RETURNING id`,
          [blockType, sectionId]
        );
        blockId = inserted.rows[0].id;
      }
    }

    await client.query(
      `INSERT INTO section_block_bindings (section_id, block_id, order_index) VALUES ($1,$2,$3)
       ON CONFLICT (section_id, block_id) DO UPDATE SET order_index = EXCLUDED.order_index`,
      [sectionId, blockId, orderIndex]
    );

    const block = await client.query(`SELECT ${BLOCK_COLUMNS} FROM content_blocks WHERE id = $1`, [blockId]);
    return { ...block.rows[0], orderIndex };
  });
}

/** 프로젝트 공유 블록(개념도·용어집 등)과 각 블록의 최신 리비전, 공유 중인 절 수를 돌려준다. */
export async function listSharedBlocks(projectId: string) {
  const { rows } = await pool.query(
    `SELECT ${BLOCK_COLUMNS},
            (SELECT count(*) FROM section_block_bindings WHERE block_id = cb.id) AS "sharedByCount"
     FROM content_blocks cb WHERE owner_project_id = $1 AND scope = 'SHARED'
     ORDER BY id`,
    [projectId]
  );
  const withRevisions = [];
  for (const block of rows) {
    const rev = await pool.query(
      `SELECT id, block_id AS "blockId", revision_no AS "revisionNo", payload, created_at AS "createdAt"
       FROM content_block_revisions WHERE block_id = $1 ORDER BY revision_no DESC LIMIT 1`,
      [block.id]
    );
    withRevisions.push({ ...block, latestRevision: rev.rows[0] ?? null });
  }
  return withRevisions;
}

export async function createSharedBlock(projectId: string, blockType: BlockType) {
  const { rows } = await pool.query(
    `INSERT INTO content_blocks (scope, block_type, owner_project_id) VALUES ('SHARED',$1,$2)
     RETURNING ${BLOCK_COLUMNS}`,
    [blockType, projectId]
  );
  return { ...rows[0], sharedByCount: 0, latestRevision: null };
}
