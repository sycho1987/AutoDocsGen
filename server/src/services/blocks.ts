import { pool } from "../db";
import { notFound, unprocessable, withTransaction } from "../http";
import { syncConceptImage } from "./conceptImage";
import { refreshFromTable } from "./generators";
import { prepareRevisionPayload } from "./revisionPayload";
import { assetNameOf } from "./uploads";
import { log, errField } from "../logger";

/**
 * 이 이미지를 쓰는 프로젝트들(이미지 접근 권한과 재사용 확인의 기준). "쓴다"는 리비전 payload의 최상위 assetUrl이 그 이미지를 가리키는 것이다 —
 * 본문 글이나 다른 칸에 이름을 적어 넣는 것으로는 쓰는 프로젝트가 되지 않는다. 이름으로 후보를 추린 뒤(LIKE) 값을 정확히 비교한다.
 */
export async function projectsUsingAsset(name: string, db: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> } = pool): Promise<string[]> {
  const { rows } = await db.query(
    `SELECT COALESCE(cb.owner_project_id, pd.project_id) AS p, r.payload
     FROM content_block_revisions r
     JOIN content_blocks cb ON cb.id = r.block_id
     LEFT JOIN document_sections ds ON ds.id = cb.owner_section_id
     LEFT JOIN project_documents pd ON pd.id = ds.project_document_id
     WHERE CAST(r.payload AS TEXT) LIKE $1`,
    [`%${name}%`]
  );
  const out = new Set<string>();
  for (const r of rows as { p: string | null; payload: unknown }[]) {
    if (r.p && r.payload && typeof r.payload === "object" && assetNameOf((r.payload as { assetUrl?: unknown }).assetUrl) === name) out.add(r.p);
  }
  return [...out];
}

/**
 * 이미 다른 프로젝트에서만 쓰는 이미지를 이 블록에 적어 넣지 못하게 한다. 이미지 접근은 "그 이미지를 쓰는 프로젝트의 참여자"로 판단하므로,
 * 이름만 아는 사람(예: 빠진 참여자)이 자기 프로젝트 블록에 그 이름을 적어 다시 받는 것을 막는다. 방금 올린 이미지(아직 아무도 안 씀)와 같은 프로젝트의 이미지는 허용.
 */
async function assertAssetUsable(blockId: string, payload: unknown): Promise<void> {
  const name = payload && typeof payload === "object" ? assetNameOf((payload as { assetUrl?: unknown }).assetUrl) : null;
  if (!name) return;
  const users = await projectsUsingAsset(name);
  if (users.length === 0) return;
  const own = (
    await pool.query(
      `SELECT COALESCE(cb.owner_project_id, (SELECT pd.project_id FROM document_sections ds JOIN project_documents pd ON pd.id = ds.project_document_id WHERE ds.id = cb.owner_section_id)) AS p FROM content_blocks cb WHERE cb.id = $1`,
      [blockId]
    )
  ).rows[0] as { p: string | null } | undefined;
  if (!own?.p || !users.includes(own.p)) throw unprocessable("assetUrl 형식이 올바르지 않습니다(업로드한 이미지만 쓸 수 있습니다).");
}

export const BLOCK_TYPES = ["TEXT", "TABLE", "IMAGE", "DIAGRAM"] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];

export const BLOCK_COLUMNS = `id, scope, block_type AS "blockType", owner_project_id AS "ownerProjectId",
  owner_section_id AS "ownerSectionId"`;

const REVISION_COLUMNS = `id, block_id AS "blockId", revision_no AS "revisionNo", payload, author_id AS "authorId", created_at AS "createdAt"`;

export async function insertRevision(blockId: string, rawPayload: unknown, authorId?: string | null) {
  const payload = await prepareRevisionPayload(rawPayload);
  await assertAssetUsable(blockId, payload);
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
    if (owner?.projectId) await syncConceptImage(pool, owner.projectId).catch((err) => log.warn("[concept] 개념도 연결 실패", errField(err)));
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
    withRevisions.push({ ...block, sharedByCount: Number(block.sharedByCount), latestRevision: rev.rows[0] ?? null }); // PostgreSQL의 count는 글자로 온다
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
