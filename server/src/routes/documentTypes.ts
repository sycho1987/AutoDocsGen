import { Router } from "express";
import { pool } from "../db";
import { asyncHandler } from "../http";

export const documentTypesRouter = Router({ caseSensitive: true });

documentTypesRouter.get("/", asyncHandler(async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT code, name_kr AS "nameKr", name_en AS "nameEn",
            default_target AS "defaultTarget",
            standardization_required AS "standardizationRequired",
            mergeable_into AS "mergeableInto",
            display_order AS "displayOrder"
     FROM document_type_templates ORDER BY display_order, code`
  );
  res.json(rows.map((r) => ({ ...r, defaultTarget: Boolean(r.defaultTarget), standardizationRequired: Boolean(r.standardizationRequired) })));
}));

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
