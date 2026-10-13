import { QueryableClient } from "../db";
import { syncConceptImage } from "./conceptImage";
import { runGenerators } from "./generators";
import { syncUnitSections } from "./unitSections";
import { tailoringSummary } from "./tailoring";

// 문서를 만들거나 열 때, 구성·테일러링·추적성 데이터에서 자동으로 채우는 절(SDD 3.1, SCS 3, 추적표 장, SDP 3.2).
// 절·블록 시드와 토큰 치환은 documentSeeding.ts.
// 해당 절에 sample_content로 이미 채워진 같은 타입의 블록(예: 플레이스홀더 표)이 있으면 그 블록의
// 내용을 실제 프로젝트 데이터로 교체하고, 없으면 새 블록을 만든다 — 플레이스홀더와 자동생성 표가
// 나란히 중복 표시되는 것을 피한다.
async function addGeneratedBlock(
  client: QueryableClient,
  documentId: string,
  chapterNo: string,
  blockType: "TABLE" | "DIAGRAM",
  payload: Record<string, unknown>
) {
  const section = await client.query(
    `SELECT id FROM document_sections WHERE project_document_id = $1 AND chapter_no = $2`,
    [documentId, chapterNo]
  );
  if (!section.rows[0]) return;
  const sectionId = section.rows[0].id;

  const existing = await client.query(
    `SELECT cb.id FROM content_blocks cb
     JOIN section_block_bindings sbb ON sbb.block_id = cb.id
     WHERE sbb.section_id = $1 AND cb.block_type = $2
     ORDER BY sbb.order_index LIMIT 1`,
    [sectionId, blockType]
  );
  if (existing.rows[0]) {
    await client.query(
      `INSERT INTO content_block_revisions (block_id, revision_no, payload)
       VALUES ($1, (SELECT COALESCE(MAX(revision_no),0)+1 FROM content_block_revisions WHERE block_id = $1), $2)`,
      [existing.rows[0].id, payload]
    );
    return;
  }

  const order = await client.query(
    `SELECT COALESCE(MAX(order_index) + 1, 0) AS next FROM section_block_bindings WHERE section_id = $1`,
    [sectionId]
  );
  const block = await client.query(
    `INSERT INTO content_blocks (scope, block_type, owner_section_id) VALUES ('LOCAL',$1,$2) RETURNING id`,
    [blockType, sectionId]
  );
  await client.query(`INSERT INTO section_block_bindings (section_id, block_id, order_index) VALUES ($1,$2,$3)`, [
    sectionId,
    block.rows[0].id,
    order.rows[0].next,
  ]);
  await client.query(`INSERT INTO content_block_revisions (block_id, revision_no, payload) VALUES ($1,1,$2)`, [
    block.rows[0].id,
    payload,
  ]);
}

// CSCI(devices)/CSC-CSU(software_units) 구조를 관련 문서 절에 자동 반영한다.
// - SDD 3.1(CSCI별 문서에만): 이 CSCI의 CSC/CSU 트리를 표로.
// - SCS 3장(프로젝트 공통 문서에만): 체계에 포함된 CSCI 목록을 다이어그램(mermaid flowchart)으로.
//   지금은 mermaidSource 텍스트를 PDF에 그대로 찍는 단계지만, 추후 실제 mermaid 렌더링이 붙으면
//   같은 파이프라인을 타고 자동으로 그림이 된다.
export async function autoPopulateStructureSection(
  client: QueryableClient,
  documentId: string,
  documentTypeCode: string,
  deviceId: string | null,
  projectId: string
) {
  if (documentTypeCode === "SCS" && !deviceId) await removeLegacyScsDiagram(client, documentId);

  // SDD: 등록한 CSC/CSU로 3.2.2.x·4.1.x 절을 먼저 만든다(services/unitSections.ts).
  await syncUnitSections(client, { id: documentId, projectId, documentTypeCode, deviceId });
  // 구성(장비/CSC/CSU)에서 만드는 표·도식과, 원천 표에서 만드는 도식 (services/generators.ts에 등록된 규칙 전부)
  await runGenerators(client, { id: documentId, projectId, documentTypeCode, deviceId });
  // 프로젝트 개념도가 이미 올라와 있으면 SDP 1.2의 예시 그림 자리에 넣는다.
  if (documentTypeCode === "SDP") await syncConceptImage(client, projectId);
}

// 예전에는 SCS 3장에 장비 목록만 나열한 "체계구조도"를 자동 생성했다. 이제 양식대로 3.2에 CSCI→CSC→CSU 구조도를 만들므로,
// 자동 생성물(캡션 "체계구조도", 사용자가 고친 적 없는 첫 리비전)이 3장에 남아 있으면 중복이므로 지운다.
async function removeLegacyScsDiagram(client: QueryableClient, documentId: string) {
  const legacy = await client.query(
    `SELECT cb.id FROM document_sections ds
     JOIN section_block_bindings sbb ON sbb.section_id = ds.id
     JOIN content_blocks cb ON cb.id = sbb.block_id AND cb.block_type = 'DIAGRAM'
     WHERE ds.project_document_id = $1 AND ds.chapter_no = '3'
       AND (SELECT MAX(revision_no) FROM content_block_revisions r WHERE r.block_id = cb.id) = 1
       AND (SELECT payload FROM content_block_revisions r WHERE r.block_id = cb.id AND r.revision_no = 1) IS NOT NULL`,
    [documentId]
  );
  for (const row of legacy.rows) {
    const rev = (await client.query(`SELECT payload FROM content_block_revisions WHERE block_id = $1 AND revision_no = 1`, [row.id])).rows[0];
    if (rev?.payload?.caption === "체계구조도" && !rev.payload.generator) {
      await client.query(`DELETE FROM content_blocks WHERE id = $1`, [row.id]);
    }
  }
}

// traceability_links(요구사항↔설계↔시험↔CSCI/CSU)를 CSCI별 문서의 "요구사항 추적성" 계열 장에
// 문서마다 다른 관점(SRS: 체계↔CSCI 요구사항, IDD: 인터페이스, DBDD: CSU, STD: 시험)으로 반영한다.
export async function autoPopulateTraceabilitySections(
  client: QueryableClient,
  documentId: string,
  documentTypeCode: string,
  deviceId: string | null
) {
  if (!deviceId) return;

  if (documentTypeCode === "SRS") {
    const rows = await client.query(
      `SELECT DISTINCT r.id, r.parent_requirement_id AS "parentRequirementId"
       FROM traceability_links tl JOIN requirement_items r ON r.id = tl.requirement_id
       WHERE tl.device_id = $1 ORDER BY r.id`,
      [deviceId]
    );
    if (rows.rowCount === 0) return;
    await addGeneratedBlock(client, documentId, "3", "TABLE", {
      columns: ["체계요구사항ID", "CSCI 요구사항ID", "비고"],
      rows: rows.rows.map((r) => [r.parentRequirementId ?? "", r.id, ""]),
      caption: "요구사항 추적 예시",
    });
  }

  if (documentTypeCode === "IDD") {
    const rows = await client.query(
      `SELECT DISTINCT tl.design_id AS "designId", tl.requirement_id AS "requirementId"
       FROM traceability_links tl JOIN design_items d ON d.id = tl.design_id
       WHERE tl.device_id = $1 AND d.type = 'INTERFACE' ORDER BY tl.design_id`,
      [deviceId]
    );
    if (rows.rowCount === 0) return;
    await addGeneratedBlock(client, documentId, "4", "TABLE", {
      columns: ["인터페이스ID", "체계/소프트웨어 요구사항ID"],
      rows: rows.rows.map((r) => [r.designId, r.requirementId]),
      caption: "요구사항 추적 예시",
    });
  }

  if (documentTypeCode === "DBDD") {
    const rows = await client.query(
      `SELECT DISTINCT tl.requirement_id AS "requirementId", su.name AS "unitName"
       FROM traceability_links tl JOIN software_units su ON su.id = tl.software_unit_id
       WHERE tl.device_id = $1 ORDER BY tl.requirement_id`,
      [deviceId]
    );
    if (rows.rowCount === 0) return;
    await addGeneratedBlock(client, documentId, "5", "TABLE", {
      columns: ["요구사항ID", "데이터베이스/소프트웨어 단위"],
      rows: rows.rows.map((r) => [r.requirementId, r.unitName]),
      caption: "요구사항 추적표 예시",
    });
  }

  if (documentTypeCode === "STD") {
    const rows = await client.query(
      `SELECT DISTINCT test_id AS "testId", requirement_id AS "requirementId"
       FROM traceability_links WHERE device_id = $1 AND test_id IS NOT NULL ORDER BY test_id`,
      [deviceId]
    );
    if (rows.rowCount === 0) return;
    await addGeneratedBlock(client, documentId, "9", "TABLE", {
      columns: ["시험ID", "CSCI 요구사항ID"],
      rows: rows.rows.map((r) => [r.testId, r.requirementId]),
      caption: "요구사항-시험 추적 예시",
    });
  }
}

// 매뉴얼 5. 테일러링 지침 다.: "테일러링 결과는 ... 소프트웨어개발계획서에 포함되어야 하며 CDRL에 반영하여야 한다."
// SDP의 3.2 문서화상의 요구사항과 제약사항 절에 프로젝트의 산출물 선택/제외/병합 결과를 표로 자동 반영한다.
export async function autoPopulateTailoringSection(
  client: QueryableClient,
  documentId: string,
  documentTypeCode: string,
  deviceId: string | null,
  projectId: string
) {
  if (documentTypeCode !== "SDP" || deviceId) return;
  const rows = await tailoringSummary(client, projectId);
  await addGeneratedBlock(client, documentId, "3.2", "TABLE", {
    columns: ["문서", "구분", "적용", "사유 / 대체 산출물"],
    rows: rows.map((r) => [`${r.nameKr}(${r.code})`, r.category, r.applied, r.reason]),
    caption: "소프트웨어 기술문서 테일러링 결과",
  });
}
