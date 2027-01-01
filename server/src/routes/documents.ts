import { docTypesOf, manualVersionOf } from "../services/manualVersions";
import { syncRequirementDocs } from "../services/requirementDocs";
import { Router } from "express";
import { z } from "zod";
import { NOTE } from "../schemas";
import { pool } from "../db";
import { syncUnitSections } from "../services/unitSections";
import { syncConceptImage } from "../services/conceptImage";
import { autoPopulateStructureSection, autoPopulateTailoringSection, autoPopulateTraceabilitySections } from "../services/documentAutoPopulate";
import { getSubstitutionTokens, seedDocumentSections } from "../services/documentSeeding";
import { isPlaceholderTitle } from "../services/sectionStructure";
import { tailoringSummary, validateTailoring } from "../services/tailoring";
import ExcelJS from "exceljs";
import { asyncHandler, attachment, conflictOnUnique, notFound, parseBody, unprocessable, withTransaction } from "../http";
import { log, errField } from "../logger";


// 프로젝트의 산출문서: 목록·CSCI 전용 문서 추가/삭제·테일러링(PUT)·상세 조회. 절은 documentSections.ts, 버전·점검은 documentVersions.ts.
export const documentsRouter = Router({ caseSensitive: true });
// 문서 상태는 제외·계획·작성 중뿐이다(승인 절차 없음). 확정 여부는 버전(document_versions)으로 본다.
const PROJECT_DOC_STATUS = ["TAILORED_OUT", "PLANNED", "DRAFTING"] as const;

const TailoringItem = z.object({
  documentTypeCode: z.string(),
  status: z.enum(PROJECT_DOC_STATUS),
  tailoringNote: NOTE.optional(),
  tailoringSubstitute: NOTE.optional(),
  mergedIntoDocumentTypeCode: z.string().optional(),
});
const TailoringRequest = z.array(TailoringItem).max(200);

const PROJECT_DOC_COLUMNS = `pd.id, pd.project_id AS "projectId", pd.document_type_code AS "documentTypeCode",
  pd.device_id AS "deviceId", pd.status, pd.tailoring_note AS "tailoringNote",
  pd.tailoring_substitute AS "tailoringSubstitute", pd.merged_into_document_id AS "mergedIntoDocumentId"`;

const DocumentInstanceCreate = z.object({
  documentTypeCode: z.string(),
  deviceId: z.string(),
});

documentsRouter.get("/projects/:projectId/documents", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${PROJECT_DOC_COLUMNS}, d.name AS "deviceName",
            (SELECT dv.version_no FROM document_versions dv WHERE dv.project_document_id = pd.id ORDER BY dv.created_at DESC LIMIT 1) AS "latestVersionNo"
     FROM project_documents pd
     JOIN document_type_templates dtt ON dtt.code = pd.document_type_code
     LEFT JOIN devices d ON d.id = pd.device_id
     WHERE pd.project_id = $1 ORDER BY dtt.display_order, pd.document_type_code, d.name NULLS FIRST`,
    [req.params.projectId]
  );
  // 서식 번호 순서는 적용 규정마다 다르다(2022-6호: STP·STD·STR 순).
  const types = docTypesOf(await manualVersionOf(pool, req.params.projectId));
  const order = (code: string) => types.find((t) => t.code === code)?.displayOrder ?? 99;
  res.json([...rows].sort((a, b) => order(a.documentTypeCode) - order(b.documentTypeCode)));
}));

// CSCI(device) 전용 문서 인스턴스 추가. 프로젝트 공통(device_id NULL) 행은 테일러링 PUT에서만 관리한다.
documentsRouter.post("/projects/:projectId/documents/instances", asyncHandler(async (req, res) => {
  const body = parseBody(DocumentInstanceCreate, req.body);
  const { projectId } = req.params;
  const { documentTypeCode, deviceId } = body;
  if (!docTypesOf(await manualVersionOf(pool, projectId)).some((t) => t.code === documentTypeCode)) {
    throw unprocessable(`이 프로젝트의 적용 규정에 없는 문서 종류입니다: ${documentTypeCode}`);
  }
  const result = await withTransaction(async (client) => {
    const device = await client.query(`SELECT name FROM devices WHERE id = $1 AND project_id = $2`, [deviceId, projectId]);
    if (device.rowCount === 0) {
      throw notFound("해당 프로젝트에 존재하지 않는 CSCI(장비)입니다.");
    }
    const inserted = await client.query(
      `INSERT INTO project_documents (project_id, document_type_code, device_id, status)
       VALUES ($1,$2,$3,'PLANNED')
       RETURNING ${PROJECT_DOC_COLUMNS.replace(/pd\./g, "")}`,
      [projectId, documentTypeCode, deviceId]
    );
    const doc = inserted.rows[0];

    const substitutionTokens = await getSubstitutionTokens(client, projectId);
    await seedDocumentSections(client, doc.id, documentTypeCode, substitutionTokens);
    await autoPopulateStructureSection(client, doc.id, documentTypeCode, deviceId, projectId);
    await autoPopulateTraceabilitySections(client, doc.id, documentTypeCode, deviceId, projectId);

    return { ...doc, deviceName: device.rows[0].name };
  }).catch(conflictOnUnique("해당 CSCI에 이미 같은 종류의 문서가 있습니다."));
  res.status(201).json(result);
}));

// CSCI 전용 문서 인스턴스 삭제(device_id가 있는 행만). 프로젝트 공통 문서는 테일러링 PUT에서 TAILORED_OUT으로 관리한다.
documentsRouter.delete("/projects/:projectId/documents/:documentId", asyncHandler(async (req, res) => {
  const { rowCount } = await pool.query(
    `DELETE FROM project_documents WHERE id = $1 AND project_id = $2 AND device_id IS NOT NULL`,
    [req.params.documentId, req.params.projectId]
  );
  if (rowCount === 0) {
    throw notFound("삭제 대상이 없거나, 프로젝트 공통 문서는 이 API로 삭제할 수 없습니다.");
  }
  res.status(204).end();
}));

documentsRouter.put("/projects/:projectId/documents", asyncHandler(async (req, res) => {
  const body = parseBody(TailoringRequest, req.body);
  const { projectId } = req.params;
  const result = await withTransaction(async (client) => {
    await validateTailoring(client, projectId, body);
    const substitutionTokens = await getSubstitutionTokens(client, projectId);
    const result = [];
    for (const item of body) {
      // 이 엔드포인트는 항상 device_id가 NULL인 "프로젝트 공통" 행만 다룬다. CSCI별 인스턴스는
      // POST /projects/:projectId/documents/instances 로 추가한다.
      const upsert = await client.query(
        `INSERT INTO project_documents (project_id, document_type_code, device_id, status, tailoring_note, tailoring_substitute)
         VALUES ($1,$2,NULL,$3,$4,$5)
         ON CONFLICT (project_id, document_type_code) WHERE device_id IS NULL
         DO UPDATE SET status = EXCLUDED.status, tailoring_note = EXCLUDED.tailoring_note,
                       tailoring_substitute = EXCLUDED.tailoring_substitute, merged_into_document_id = NULL, updated_at = now()
         RETURNING ${PROJECT_DOC_COLUMNS.replace(/pd\./g, "")}`,
        [projectId, item.documentTypeCode, item.status, item.tailoringNote?.trim() || null, item.tailoringSubstitute?.trim() || null]
      );
      const doc = upsert.rows[0];

      if (item.mergedIntoDocumentTypeCode) {
        const target = await client.query(
          `SELECT id FROM project_documents WHERE project_id = $1 AND document_type_code = $2
           AND device_id IS NOT DISTINCT FROM $3`,
          [projectId, item.mergedIntoDocumentTypeCode, doc.deviceId]
        );
        if (target.rows[0]) {
          await client.query(`UPDATE project_documents SET merged_into_document_id = $1 WHERE id = $2`, [
            target.rows[0].id,
            doc.id,
          ]);
          doc.mergedIntoDocumentId = target.rows[0].id;
        }
      }

      if (item.status !== "TAILORED_OUT") {
        await seedDocumentSections(client, doc.id, item.documentTypeCode, substitutionTokens);
        await autoPopulateStructureSection(client, doc.id, item.documentTypeCode, doc.deviceId, projectId);
        await autoPopulateTraceabilitySections(client, doc.id, item.documentTypeCode, doc.deviceId, projectId);
      }

      result.push(doc);
    }

    // 테일러링 결과를 SDP에 반영한다(모든 문서의 상태가 정해진 뒤에 한 번).
    const sdp = await client.query(
      `SELECT id FROM project_documents WHERE project_id = $1 AND document_type_code = 'SDP' AND device_id IS NULL AND status <> 'TAILORED_OUT'`,
      [projectId]
    );
    if (sdp.rows[0]) await autoPopulateTailoringSection(client, sdp.rows[0].id, "SDP", null, projectId);

    return result;
  });
  res.json(result);
}));

// 프로젝트 공통 산출물의 테일러링 결과 요약(SDP 3.2에 들어가는 표와 같은 내용). 문서 탭의 "테일러링 결과" 카드가 쓴다.
// format=xlsx면 엑셀로 내려준다(계약자료요구목록(CDRL)에 반영할 때, SDP를 뺀 유연 프로젝트도 결과를 남길 수 있게).
documentsRouter.get("/projects/:projectId/tailoring-summary", asyncHandler(async (req, res) => {
  const rows = await tailoringSummary(pool, req.params.projectId);
  if (req.query.format !== "xlsx") {
    res.json(rows);
    return;
  }
  const project = (await pool.query(`SELECT name FROM projects WHERE id = $1`, [req.params.projectId])).rows[0];
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("테일러링 결과");
  sheet.columns = [
    { header: "산출물", key: "doc", width: 34 },
    { header: "약어", key: "code", width: 8 },
    { header: "구분", key: "category", width: 18 },
    { header: "적용", key: "applied", width: 14 },
    { header: "사유 / 대체 산출물", key: "reason", width: 60 },
  ];
  sheet.getRow(1).font = { bold: true };
  for (const r of rows) sheet.addRow({ doc: r.nameKr, code: r.code, category: r.category, applied: r.applied, reason: r.reason });
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", attachment(`${String(project?.name ?? "프로젝트")}_테일러링결과.xlsx`.replace(/[\\/:*?"<>|\r\n]+/g, "_")));
  await workbook.xlsx.write(res);
  res.end();
}));


documentsRouter.get("/projects/:projectId/documents/:documentId", asyncHandler(async (req, res) => {
  const docResult = await pool.query(
    `SELECT ${PROJECT_DOC_COLUMNS}, d.name AS "deviceName" FROM project_documents pd
     LEFT JOIN devices d ON d.id = pd.device_id
     WHERE pd.id = $1 AND pd.project_id = $2`,
    [req.params.documentId, req.params.projectId]
  );
  const doc = docResult.rows[0];
  if (!doc) throw notFound();
  // 개념도를 올리기 전에 만든 SDP도 열 때 예시 그림 자리가 개념도로 바뀌게 한다(이미 연결됐거나 직접 바꾼 경우는 그대로).
  await syncConceptImage(pool, req.params.projectId).catch(() => 0); // SDP 1.2(2022-6호는 모든 문서의 1.2)
  // 구성(CSC/CSU)을 등록하기 전에 만든 SDD도 열 때 목차(3.2.2.x·4.1.x)가 구성을 따라가게 한다.
  if (doc.documentTypeCode === "SDD") await syncUnitSections(pool, { id: doc.id, projectId: req.params.projectId, documentTypeCode: "SDD", deviceId: doc.deviceId ?? null }).catch((err) => log.warn("[unitSections]", errField(err)));

  // 요구사항을 등록한 뒤에 만든 것이 아닌 문서도 열 때 요구사항 자료를 따라가게 한다(services/requirementDocs.ts).
  await syncRequirementDocs(pool, { id: doc.id, projectId: req.params.projectId, documentTypeCode: doc.documentTypeCode, deviceId: doc.deviceId ?? null }).catch((err) => log.warn("[requirements]", errField(err)));

  const sectionsResult = await pool.query(
    `SELECT ds.id, ds.project_document_id AS "projectDocumentId", ds.template_section_id AS "templateSectionId",
            ds.parent_section_id AS "parentSectionId", ds.title_override AS "titleOverride",
            ds.order_index AS "orderIndex", ds.chapter_no AS "chapterNo",
            COALESCE(ds.title_override, ds.title) AS title, ds.title AS "standardTitle", st.guidance, (ds.generated_kind IS NOT NULL) AS "autoGenerated",
            st.requirement_level AS "requirementLevel", st.na_allowed AS "naAllowed",
            st.content_flexible AS "contentFlexible", st.content_lock AS "contentLock", st.rule_note AS "ruleNote",
            (st.guidance IS NULL AND st.sample_content IS NULL) AS "templateEmpty"
     FROM document_sections ds
     LEFT JOIN section_templates st ON st.id = ds.template_section_id
     WHERE ds.project_document_id = $1
     ORDER BY chapter_sort_key(ds.chapter_no)`,
    [doc.id]
  );

  // "1 개요"처럼 내용 없이 하위 절만 묶는 구분용 절은 잠긴(locked) 것으로 표시한다(수정·삭제 불가).
  const parentIdsWithChildren = new Set(
    sectionsResult.rows.map((r) => r.parentSectionId).filter((id): id is string => !!id)
  );

  // 테일러링 기록: '해당없음' 표시(절에 붙여서 표시)와 제외한 절(복원 목록)
  const records = (
    await pool.query(
      `SELECT chapter_no AS "chapterNo", title, action, reason, created_at AS "createdAt"
       FROM section_tailoring_records WHERE project_document_id = $1 ORDER BY chapter_sort_key(chapter_no)`,
      [doc.id]
    )
  ).rows;
  const notApplicable = new Map(records.filter((r) => r.action === "NOT_APPLICABLE").map((r) => [r.chapterNo, r]));

  const sections = [];
  for (const { templateEmpty, standardTitle, ...row } of sectionsResult.rows) {
    // 구분용(잠금) 절은 표준 목차의 빈 절만이다. 직접 추가하거나 구성에서 만든 절은 하위 절이 있어도 내용을 쓸 수 있다.
    const locked = !!templateEmpty && !!row.templateSectionId && parentIdsWithChildren.has(row.id);
    const section = {
      ...row,
      // 사용자가 직접 추가한 절(템플릿 없음)은 규칙이 없다.
      requirementLevel: row.requirementLevel ?? null,
      naAllowed: Boolean(row.naAllowed),
      // 서식의 제목이 자리표시자("ooo 운용절차")인 절은 제목만 고칠 수 있다.
      titleEditable: !!row.templateSectionId && isPlaceholderTitle(String(standardTitle)),
      contentFlexible: Boolean(row.contentFlexible),
      contentLock: row.contentLock ?? "NONE",
      autoGenerated: Boolean(row.autoGenerated),
      notApplicable: notApplicable.get(row.chapterNo) ?? null,
    };
    const blocksResult = await pool.query(
      `SELECT cb.id, cb.scope, cb.block_type AS "blockType",
              cb.owner_project_id AS "ownerProjectId", cb.owner_section_id AS "ownerSectionId",
              sbb.order_index AS "orderIndex",
              (SELECT count(*) FROM section_block_bindings WHERE block_id = cb.id) AS "sharedByCount",
              -- 원천 데이터(구성·장비 계층·원천 표)에서 자동 생성된 적이 있는 표·도식인지(직접 수정한 뒤에도 "다시 생성"할 수 있게 한다)
              EXISTS (SELECT 1 FROM content_block_revisions r WHERE r.block_id = cb.id
                      AND CAST(r.payload AS TEXT) LIKE '%"generator"%') AS regenerable
       FROM section_block_bindings sbb
       JOIN content_blocks cb ON cb.id = sbb.block_id
       WHERE sbb.section_id = $1
       ORDER BY sbb.order_index`,
      [section.id]
    );
    const blocks = [];
    for (const block of blocksResult.rows) {
      const rev = await pool.query(
        `SELECT id, block_id AS "blockId", revision_no AS "revisionNo", payload,
                author_id AS "authorId", created_at AS "createdAt"
         FROM content_block_revisions WHERE block_id = $1 ORDER BY revision_no DESC LIMIT 1`,
        [block.id]
      );
      blocks.push({ ...block, sharedByCount: Number(block.sharedByCount), regenerable: Boolean(block.regenerable), latestRevision: rev.rows[0] ?? null }); // PostgreSQL의 count는 글자로 온다
    }
    sections.push({ ...section, locked, blocks });
  }

  res.json({ ...doc, sections, removedSections: records.filter((r) => r.action === "REMOVED") });
}));
