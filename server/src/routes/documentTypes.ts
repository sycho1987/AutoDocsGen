import { Router } from "express";
import { pool } from "../db";
import { asyncHandler, unprocessable } from "../http";
import { effectiveDocRule, isControlLevel, PROGRAM_TYPES } from "../services/programType";
import { DEFAULT_MANUAL_VERSION, docTypesOf, flexibleRequiredDocs, isManualVersion, MANUAL_VERSIONS, ManualVersion } from "../services/manualVersions";

export const documentTypesRouter = Router({ caseSensitive: true });

/** ?manual= 적용 규정(생략하면 2024-6호) */
function manualOf(value: unknown): ManualVersion {
  if (value === undefined) return DEFAULT_MANUAL_VERSION;
  if (!isManualVersion(value)) throw unprocessable("manual은 적용 규정 코드여야 합니다(2024-12-26 또는 2022-12-02).");
  return value;
}

// 적용 규정(manual)의 문서 종류(services/manualVersions.ts). level=FLEXIBLE이면 유연 프로젝트의 규칙(SRS·SDD·통합시험 문서만 필수·기본 작성)으로 바꿔 돌려준다.
documentTypesRouter.get("/", asyncHandler(async (req, res) => {
  const level = req.query.level === undefined ? "STRICT" : req.query.level;
  if (!isControlLevel(level)) throw unprocessable("level은 STRICT 또는 FLEXIBLE이어야 합니다.");
  const manual = manualOf(req.query.manual);
  res.json(docTypesOf(manual).map((r) => effectiveDocRule({ ...r }, level, manual)));
}));

// 사업 유형과 기본 절차 적용 수준, 적용 규정 목록(새 프로젝트·복제 화면용).
documentTypesRouter.get("/program-types", (_req, res) => {
  res.json({
    programTypes: PROGRAM_TYPES,
    flexibleRequiredDocs: flexibleRequiredDocs(DEFAULT_MANUAL_VERSION),
    manualVersions: MANUAL_VERSIONS.map((m) => ({ ...m, flexibleRequiredDocs: flexibleRequiredDocs(m.code) })),
    defaultManualVersion: DEFAULT_MANUAL_VERSION,
  });
});

documentTypesRouter.get("/:code/sections", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, document_type_code AS "documentTypeCode", parent_section_id AS "parentSectionId",
            chapter_no AS "chapterNo", title, order_index AS "orderIndex",
            is_common_boilerplate AS "isCommonBoilerplate",
            removed_in_2024_revision AS "removedIn2024Revision",
            default_block_type AS "defaultBlockType",
            requirement_level AS "requirementLevel", na_allowed AS "naAllowed",
            content_flexible AS "contentFlexible", content_lock AS "contentLock", rule_note AS "ruleNote"
     FROM section_templates WHERE document_type_code = $1 AND manual_version = $2 ORDER BY chapter_sort_key(chapter_no)`,
    [req.params.code, manualOf(req.query.manual)]
  );
  res.json(rows);
}));
