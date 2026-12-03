import { Queryable } from "./generatedBlocks";
import { MANUAL_2022, manualVersionOf } from "./manualVersions";

// 프로젝트 개념도(프로젝트 홈에 올린 공유 이미지)를 문서의 그림 자리에 넣는다.
//  - SDP 1.2 체계개요: 양식의 예시 그림 자리에 프로젝트 개념도를 공유 블록으로 연결한다.
//    공유 블록이므로 개념도를 새로 올리면 표지와 이 절이 함께 바뀐다.
//  - 대체하는 것은 "수정한 적 없는 예시 그림"(리비전 1개, 자동 생성 표시 없음)뿐이다.
//    사용자가 그 절의 그림을 직접 바꿨거나 지웠다면 건드리지 않는다.
//  - 2022-6호 서식은 모든 문서의 1.2가 체계개요(같은 체계운용개념도 자리)이므로 모든 문서의 1.2에 넣는다.

// 별첨1-3 SDP 양식 1.2의 그림 제목("그림 1 체계운용개념도")
export const CONCEPT_CAPTION = "체계운용개념도";

export const CONCEPT_TARGETS = [{ docType: "SDP", chapterNo: "1.2" }];

/** 이 프로젝트의 개념도 이미지(공유 IMAGE 블록)와 그림 파일이 올라와 있으면 그 블록 id */
async function conceptBlockId(db: Queryable, projectId: string): Promise<string | null> {
  const block = (
    await db.query(
      `SELECT cb.id,
              (SELECT payload FROM content_block_revisions r WHERE r.block_id = cb.id ORDER BY revision_no DESC LIMIT 1) AS payload,
              (SELECT COUNT(*) FROM content_block_revisions r WHERE r.block_id = cb.id) AS revs
       FROM content_blocks cb WHERE cb.owner_project_id = $1 AND cb.scope = 'SHARED' AND cb.block_type = 'IMAGE'
       ORDER BY cb.id LIMIT 1`,
      [projectId]
    )
  ).rows[0];
  if (!block?.payload?.assetUrl) return null;
  // 캡션 없이 올린 개념도(리비전 1개)는 양식의 그림 제목을 넣는다. 이후 직접 지운 캡션은 다시 채우지 않는다.
  if (!block.payload.caption && Number(block.revs) === 1) {
    await db.query(`INSERT INTO content_block_revisions (block_id, revision_no, payload) VALUES ($1, 2, $2)`, [block.id, { ...block.payload, caption: CONCEPT_CAPTION }]);
  }
  return block.id;
}

/** 프로젝트의 문서들에 개념도를 연결한다. 바꾼 절 수를 돌려준다. */
export async function syncConceptImage(db: Queryable, projectId: string): Promise<number> {
  const conceptId = await conceptBlockId(db, projectId);
  if (!conceptId) return 0;
  let changed = 0;
  const targets: { docType: string | null; chapterNo: string }[] = (await manualVersionOf(db, projectId)) === MANUAL_2022 ? [{ docType: null, chapterNo: "1.2" }] : CONCEPT_TARGETS;
  for (const target of targets) {
    const sections = (
      await db.query(
        `SELECT ds.id FROM document_sections ds JOIN project_documents pd ON pd.id = ds.project_document_id
         WHERE pd.project_id = $1 AND ($2 = '*' OR pd.document_type_code = $2) AND pd.status <> 'TAILORED_OUT' AND ds.chapter_no = $3`,
        [projectId, target.docType ?? "*", target.chapterNo]
      )
    ).rows as { id: string }[];
    for (const section of sections) {
      const bindings = (
        await db.query(
          `SELECT cb.id, cb.block_type AS "blockType", cb.scope, sbb.order_index AS "orderIndex",
                  (SELECT COUNT(*) FROM content_block_revisions r WHERE r.block_id = cb.id) AS revs,
                  (SELECT payload FROM content_block_revisions r WHERE r.block_id = cb.id ORDER BY revision_no DESC LIMIT 1) AS payload
           FROM section_block_bindings sbb JOIN content_blocks cb ON cb.id = sbb.block_id
           WHERE sbb.section_id = $1 ORDER BY sbb.order_index`,
          [section.id]
        )
      ).rows;
      if (bindings.some((b) => b.id === conceptId)) continue; // 이미 연결됨
      const sample = bindings.find((b) => b.blockType === "DIAGRAM" && b.scope === "LOCAL" && Number(b.revs) === 1 && !b.payload?.generator);
      if (!sample) continue; // 사용자가 그림을 직접 바꿨거나 지웠다
      await db.query(`DELETE FROM section_block_bindings WHERE section_id = $1 AND block_id = $2`, [section.id, sample.id]);
      await db.query(`DELETE FROM content_blocks WHERE id = $1`, [sample.id]);
      await db.query(`INSERT INTO section_block_bindings (section_id, block_id, order_index) VALUES ($1,$2,$3)`, [section.id, conceptId, sample.orderIndex]);
      changed += 1;
    }
  }
  return changed;
}
