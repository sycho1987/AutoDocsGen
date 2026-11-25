import { Router } from "express";
import { pool } from "../db";
import { asyncHandler, unprocessable } from "../http";
import { effectiveDocRule, FLEXIBLE_REQUIRED_DOCS, isControlLevel, PROGRAM_TYPES } from "../services/programType";

export const documentTypesRouter = Router({ caseSensitive: true });

// level=FLEXIBLE이면 유연 프로젝트의 규칙(SRS·SDD·STD만 필수·기본 작성)으로 바꿔 돌려준다(services/programType.ts).
documentTypesRouter.get("/", asyncHandler(async (req, res) => {
  const level = req.query.level === undefined ? "STRICT" : req.query.level;
  if (!isControlLevel(level)) throw unprocessable("level은 STRICT 또는 FLEXIBLE이어야 합니다.");
  const { rows } = await pool.query(
    `SELECT code, name_kr AS "nameKr", name_en AS "nameEn",
            default_target AS "defaultTarget",
            standardization_required AS "standardizationRequired",
            mergeable_into AS "mergeableInto",
            display_order AS "displayOrder"
     FROM document_type_templates ORDER BY display_order, code`
  );
  res.json(rows.map((r) => effectiveDocRule({ ...r, defaultTarget: Boolean(r.defaultTarget), standardizationRequired: Boolean(r.standardizationRequired) }, level)));
}));

// 사업 유형과 기본 절차 적용 수준(새 프로젝트·복제 화면용).
documentTypesRouter.get("/program-types", (_req, res) => {
  res.json({ programTypes: PROGRAM_TYPES, flexibleRequiredDocs: FLEXIBLE_REQUIRED_DOCS });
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
     FROM section_templates WHERE document_type_code = $1 ORDER BY chapter_sort_key(chapter_no)`,
    [req.params.code]
  );
  res.json(rows);
}));
