import { Router } from "express";
import { z } from "zod";
import { pool } from "../db";
import { asyncHandler, parseBody, withTransaction } from "../http";
import { auditReq } from "../services/audit";
import { GeneratedDoc } from "../services/generatedBlocks";
import { convertToGenerated, refreshRequirementDocs } from "../services/requirementDocs";
import { harvestRequirements, HarvestReport } from "../services/requirementHarvest";

// 문서에 손으로 적어 둔 표(SRS 2장·3장, SDD 2.7.x·5장, STD 4.2·9장)를 요구사항 자료로 읽어 들인다(services/requirementHarvest.ts).
export const requirementHarvestRouter = Router({ caseSensitive: true });

class DryRun extends Error {
  constructor(readonly report: HarvestReport) {
    super("dry-run");
  }
}

// dryRun=true는 무엇이 들어올지만 알려 주고 저장하지 않는다(같은 처리를 하고 되돌린다).
requirementHarvestRouter.post("/projects/:projectId/requirements-harvest", asyncHandler(async (req, res) => {
  const projectId = req.params.projectId;
  const dryRun = req.query.dryRun === "true";
  let report: HarvestReport;
  try {
    report = await withTransaction(async (client) => {
      const r = await harvestRequirements(client, projectId);
      if (dryRun) throw new DryRun(r);
      return r;
    });
  } catch (err) {
    if (!(err instanceof DryRun)) throw err;
    report = err.report;
  }
  if (!dryRun) {
    await refreshRequirementDocs(projectId);
    await auditReq(req, "REQUIREMENTS_HARVESTED", { targetType: "project", targetId: projectId, projectId, detail: { requirements: report.requirements, tests: report.tests, links: report.links.added, tables: report.tables.length } });
  }
  res.json({ dryRun, ...report });
}));

// 읽어 들인 표를 자동 생성 표로 바꾼다(이후에는 자료를 따라 갱신된다). 이 프로젝트 문서의 표만, 그 절의 자동 생성 표가 하나로 정해질 때만.
requirementHarvestRouter.post("/projects/:projectId/requirements-harvest/convert", asyncHandler(async (req, res) => {
  const { blockIds } = parseBody(z.object({ blockIds: z.array(z.string().uuid()).min(1).max(200) }), req.body);
  const projectId = req.params.projectId;
  let converted = 0;
  const notConverted: string[] = [];
  for (const blockId of [...new Set(blockIds)]) {
    const doc = (
      await pool.query(
        `SELECT pd.id, pd.project_id AS "projectId", pd.document_type_code AS "documentTypeCode", pd.device_id AS "deviceId"
         FROM section_block_bindings sbb JOIN document_sections ds ON ds.id = sbb.section_id JOIN project_documents pd ON pd.id = ds.project_document_id
         WHERE sbb.block_id = $1 AND pd.project_id = $2 LIMIT 1`,
        [blockId, projectId]
      )
    ).rows[0] as GeneratedDoc | undefined;
    if (doc && (await convertToGenerated(pool, doc, blockId))) converted += 1;
    else notConverted.push(blockId);
  }
  res.json({ converted, notConverted });
}));
