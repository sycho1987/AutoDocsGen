import { Router } from "express";
import { z } from "zod";
import { pool } from "../db";
import { renderDocumentVersionHtml } from "../render";
import { runGenerators } from "../services/generators";
import { syncUnitSections } from "../services/unitSections";
import { syncConceptImage } from "../services/conceptImage";
import { autoPopulateStructureSection, autoPopulateTailoringSection, autoPopulateTraceabilitySections, getSubstitutionTokens, restoreSectionSamples, seedDocumentSections } from "../services/documentSeeding";
import { createDocumentVersion, DOCUMENT_VERSION_COLUMNS } from "../services/documentVersions";
import { assertSectionEditable } from "../services/sectionGuards";
import { clearNotApplicable, markNotApplicable, removeSection, restoreSection } from "../services/sectionTailoring";
import { runDocumentChecks, runVersionChecks } from "../services/documentChecks";
import { tailoringSummary, validateTailoring } from "../services/tailoring";
import { asyncHandler, conflictOnUnique, notFound, parseBody, unprocessable, withTransaction } from "../http";

export const documentsRouter = Router();

const PROJECT_DOC_STATUS = [
  "TAILORED_OUT",
  "PLANNED",
  "DRAFTING",
  "REVIEW",
  "APPROVED",
  "BASELINED",
] as const;

const TailoringItem = z.object({
  documentTypeCode: z.string(),
  status: z.enum(PROJECT_DOC_STATUS),
  tailoringNote: z.string().optional(),
  tailoringSubstitute: z.string().optional(),
  mergedIntoDocumentTypeCode: z.string().optional(),
});
const TailoringRequest = z.array(TailoringItem);

const PROJECT_DOC_COLUMNS = `pd.id, pd.project_id AS "projectId", pd.document_type_code AS "documentTypeCode",
  pd.device_id AS "deviceId", pd.status, pd.tailoring_note AS "tailoringNote",
  pd.tailoring_substitute AS "tailoringSubstitute", pd.merged_into_document_id AS "mergedIntoDocumentId"`;

const DocumentInstanceCreate = z.object({
  documentTypeCode: z.string(),
  deviceId: z.string(),
});

documentsRouter.get("/projects/:projectId/documents", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${PROJECT_DOC_COLUMNS}, d.name AS "deviceName" FROM project_documents pd
     JOIN document_type_templates dtt ON dtt.code = pd.document_type_code
     LEFT JOIN devices d ON d.id = pd.device_id
     WHERE pd.project_id = $1 ORDER BY dtt.display_order, pd.document_type_code, d.name`,
    [req.params.projectId]
  );
  res.json(rows);
}));

// CSCI(device) 전용 문서 인스턴스 추가. 프로젝트 공통(device_id NULL) 행은 테일러링 PUT에서만 관리한다.
documentsRouter.post("/projects/:projectId/documents/instances", asyncHandler(async (req, res) => {
  const body = parseBody(DocumentInstanceCreate, req.body);
  const { projectId } = req.params;
  const { documentTypeCode, deviceId } = body;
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
    await autoPopulateTraceabilitySections(client, doc.id, documentTypeCode, deviceId);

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
        await autoPopulateTraceabilitySections(client, doc.id, item.documentTypeCode, doc.deviceId);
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

// 프로젝트 공통 산출물의 테일러링 결과 요약(SDP 3.2에 들어가는 표와 같은 내용).
documentsRouter.get("/projects/:projectId/tailoring-summary", asyncHandler(async (req, res) => {
  res.json(await tailoringSummary(pool, req.params.projectId));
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
  if (doc.documentTypeCode === "SDP") await syncConceptImage(pool, req.params.projectId).catch(() => 0);
  // 구성(CSC/CSU)을 등록하기 전에 만든 SDD도 열 때 목차(3.2.2.x·4.1.x)가 구성을 따라가게 한다.
  if (doc.documentTypeCode === "SDD") await syncUnitSections(pool, { id: doc.id, projectId: req.params.projectId, documentTypeCode: "SDD", deviceId: doc.deviceId ?? null }).catch((err) => console.warn("[unitSections]", err instanceof Error ? err.message : err));

  const sectionsResult = await pool.query(
    `SELECT ds.id, ds.project_document_id AS "projectDocumentId", ds.template_section_id AS "templateSectionId",
            ds.parent_section_id AS "parentSectionId", ds.title_override AS "titleOverride",
            ds.order_index AS "orderIndex", ds.chapter_no AS "chapterNo",
            COALESCE(ds.title_override, ds.title) AS title, st.guidance, (ds.generated_kind IS NOT NULL) AS "autoGenerated",
            st.requirement_level AS "requirementLevel", st.na_allowed AS "naAllowed",
            st.content_flexible AS "contentFlexible", st.rule_note AS "ruleNote",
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
  for (const { templateEmpty, ...row } of sectionsResult.rows) {
    // 구분용(잠금) 절은 표준 목차의 빈 절만이다. 직접 추가하거나 구성에서 만든 절은 하위 절이 있어도 내용을 쓸 수 있다.
    const locked = !!templateEmpty && !!row.templateSectionId && parentIdsWithChildren.has(row.id);
    const section = {
      ...row,
      // 사용자가 직접 추가한 절(템플릿 없음)은 규칙이 없다.
      requirementLevel: row.requirementLevel ?? null,
      naAllowed: Boolean(row.naAllowed),
      contentFlexible: Boolean(row.contentFlexible),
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
      blocks.push({ ...block, regenerable: Boolean(block.regenerable), latestRevision: rev.rows[0] ?? null });
    }
    sections.push({ ...section, locked, blocks });
  }

  res.json({ ...doc, sections, removedSections: records.filter((r) => r.action === "REMOVED") });
}));

// 절 행의 응답 컬럼(표시 제목은 사용자가 바꾼 제목이 있으면 그것, 없으면 표준 제목).
const SECTION_COLUMNS = `id, project_document_id AS "projectDocumentId", template_section_id AS "templateSectionId",
  parent_section_id AS "parentSectionId", title_override AS "titleOverride",
  order_index AS "orderIndex", chapter_no AS "chapterNo", COALESCE(title_override, title) AS title`;

const SectionCreate = z.object({
  chapterNo: z.string().min(1),
  title: z.string().min(1),
  parentSectionId: z.string().uuid().optional(),
});

documentsRouter.post("/projects/:projectId/documents/:documentId/sections", asyncHandler(async (req, res) => {
  const body = parseBody(SectionCreate, req.body);
  const { documentId } = req.params;
  const { chapterNo, title, parentSectionId } = body;
  const maxOrder = await pool.query(
    `SELECT COALESCE(MAX(order_index), -1) + 1 AS next FROM document_sections WHERE project_document_id = $1`,
    [documentId]
  );
  const { rows } = await pool.query(
    `INSERT INTO document_sections (project_document_id, template_section_id, parent_section_id, chapter_no, title, order_index)
     VALUES ($1, NULL, $2, $3, $4, $5)
     RETURNING ${SECTION_COLUMNS}`,
    [documentId, parentSectionId ?? null, chapterNo, title, maxOrder.rows[0].next]
  ).catch(conflictOnUnique("이미 같은 장번호의 절이 있습니다."));
  res.status(201).json({ ...rows[0], guidance: null, blocks: [] });
}));

const SectionUpdate = z.object({
  chapterNo: z.string().min(1).optional(),
  title: z.string().min(1).optional(),
});

documentsRouter.patch("/projects/:projectId/documents/:documentId/sections/:sectionId", asyncHandler(async (req, res) => {
  const body = parseBody(SectionUpdate, req.body);
  const { sectionId, documentId } = req.params;
  const { chapterNo, title } = body;
  if (!chapterNo && !title) {
    throw unprocessable("chapterNo 또는 title 중 하나는 필요합니다.");
  }
  await assertSectionEditable(sectionId);
  const sets: string[] = [];
  const values: unknown[] = [];
  if (chapterNo) {
    values.push(chapterNo);
    sets.push(`chapter_no = $${values.length}`);
  }
  if (title) {
    // title_override에 저장한다 — 템플릿 기반 절이면 원래 표준 제목(title)을 보존하면서 표시만 바꾼다.
    values.push(title);
    sets.push(`title_override = $${values.length}`);
  }
  values.push(sectionId, documentId);
  const { rows } = await pool.query(
    `UPDATE document_sections SET ${sets.join(", ")} WHERE id = $${values.length - 1} AND project_document_id = $${values.length}
     RETURNING ${SECTION_COLUMNS}`,
    values
  ).catch(conflictOnUnique("이미 같은 장번호의 절이 있습니다."));
  if (!rows[0]) throw notFound();
  res.json(rows[0]);
}));

// 표준 목차의 절은 규칙에 따라 삭제한다(필수=불가, 조건부=사유 필수, 생략 가능=자유). 사유는 ?reason= 으로 받는다.
documentsRouter.delete("/projects/:projectId/documents/:documentId/sections/:sectionId", asyncHandler(async (req, res) => {
  const { sectionId, documentId } = req.params;
  await removeSection({
    documentId,
    sectionId,
    reason: typeof req.query.reason === "string" ? req.query.reason : undefined,
    actorId: req.user?.id,
  });
  res.status(204).send();
}));

const NotApplicableRequest = z.object({ reason: z.string().optional() });

documentsRouter.post("/projects/:projectId/documents/:documentId/sections/:sectionId/not-applicable", asyncHandler(async (req, res) => {
  const { reason } = parseBody(NotApplicableRequest, req.body ?? {});
  await markNotApplicable({ documentId: req.params.documentId, sectionId: req.params.sectionId, reason, actorId: req.user?.id });
  res.status(204).send();
}));

documentsRouter.delete("/projects/:projectId/documents/:documentId/sections/:sectionId/not-applicable", asyncHandler(async (req, res) => {
  await clearNotApplicable({ documentId: req.params.documentId, sectionId: req.params.sectionId });
  res.status(204).send();
}));

const RestoreSectionRequest = z.object({ chapterNo: z.string().min(1) });

documentsRouter.post("/projects/:projectId/documents/:documentId/sections/restore", asyncHandler(async (req, res) => {
  const { chapterNo } = parseBody(RestoreSectionRequest, req.body);
  res.status(201).json(await restoreSection({ projectId: req.params.projectId, documentId: req.params.documentId, chapterNo }));
}));


// 실수로 지운 양식 예시(문장·표·도식)를 템플릿에서 다시 가져온다. 이미 있는 블록은 그대로 두고 빠진 것만 추가한다.
// 추가한 뒤 구성·표·개념도에서 자동으로 채우는 절이면 그 내용으로 바로 대체된다.
documentsRouter.post("/projects/:projectId/documents/:documentId/sections/:sectionId/restore-samples", asyncHandler(async (req, res) => {
  const { projectId, documentId, sectionId } = req.params;
  const doc = (await pool.query(`SELECT id, document_type_code AS "documentTypeCode", device_id AS "deviceId" FROM project_documents WHERE id = $1 AND project_id = $2`, [documentId, projectId])).rows[0];
  if (!doc) throw notFound();
  const added = await withTransaction(async (client) => {
    const n = await restoreSectionSamples(client, projectId, documentId, sectionId);
    if (n === null) throw unprocessable("이 절에는 양식 예시가 없습니다(직접 추가한 절이거나 예시가 없는 절).");
    if (n > 0) {
      await runGenerators(client, { id: documentId, projectId, documentTypeCode: doc.documentTypeCode, deviceId: doc.deviceId });
      if (doc.documentTypeCode === "SDP") await syncConceptImage(client, projectId);
    }
    return n;
  });
  res.json({ added });
}));

// 작성자/검토자/승인자는 버전 확정과 별개로, 문서 편집기의 별도 팝업(서명자 관리)에서 관리한다
// (server/src/routes/review.ts의 document_version_signers CRUD).
const DocumentVersionCreate = z.object({
  changeSummary: z.string().min(1),
  relatedBasis: z.string().optional(),
});

documentsRouter.get("/documents/:documentId/versions", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${DOCUMENT_VERSION_COLUMNS} FROM document_versions
     WHERE project_document_id = $1 ORDER BY created_at DESC`,
    [req.params.documentId]
  );
  res.json(rows);
}));

documentsRouter.post("/documents/:documentId/versions", asyncHandler(async (req, res) => {
  const body = parseBody(DocumentVersionCreate, req.body);
  const { documentId } = req.params;
  const { changeSummary, relatedBasis } = body;
  const result = await createDocumentVersion({
    documentId,
    changeSummary,
    relatedBasis,
    userId: req.user?.id ?? null,
  });
  res.status(201).json(result);
}));

documentsRouter.get("/document-versions/:versionId", asyncHandler(async (req, res) => {
  const versionResult = await pool.query(
    `SELECT ${DOCUMENT_VERSION_COLUMNS} FROM document_versions WHERE id = $1`,
    [req.params.versionId]
  );
  const version = versionResult.rows[0];
  if (!version) throw notFound();

  const snapshotResult = await pool.query(
    `SELECT dvs.section_id AS "sectionId", dvs.block_id AS "blockId", dvs.order_index AS "orderIndex",
            ds.chapter_no AS "chapterNo", COALESCE(ds.title_override, ds.title) AS "sectionTitle",
            cbr.payload
     FROM document_version_snapshots dvs
     JOIN document_sections ds ON ds.id = dvs.section_id
     JOIN content_block_revisions cbr ON cbr.id = dvs.block_revision_id
     WHERE dvs.document_version_id = $1
     ORDER BY chapter_sort_key(ds.chapter_no), dvs.order_index`,
    [req.params.versionId]
  );
  res.json({ ...version, snapshot: snapshotResult.rows });
}));

documentsRouter.get("/document-versions/:versionId/preview", asyncHandler(async (req, res) => {
  const html = await renderDocumentVersionHtml(req.params.versionId);
  if (!html) throw notFound();
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(html);
}));

// 작성 규칙 점검. 문서 전체(현재 편집 중인 내용) 또는 확정 버전 기준으로 ERROR/WARNING/INFO 목록을 돌려준다.
documentsRouter.get("/projects/:projectId/documents/:documentId/checks", asyncHandler(async (req, res) => {
  res.json(await runDocumentChecks({ documentId: req.params.documentId }));
}));

documentsRouter.get("/document-versions/:versionId/checks", asyncHandler(async (req, res) => {
  res.json(await runVersionChecks(req.params.versionId));
}));
