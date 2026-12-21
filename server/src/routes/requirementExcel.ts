import ExcelJS from "exceljs";
import { Router } from "express";
import { asyncHandler, attachment, unprocessable, withTransaction } from "../http";
import { MILESTONES } from "../services/milestoneReadiness";
import { pool } from "../db";
import { auditReq } from "../services/audit";
import { refreshRequirementDocs } from "../services/requirementDocs";
import { assigningIds } from "../services/identifiers";
import { applyRequirementWorkbook, buildRequirementWorkbook, ExcelImportReport } from "../services/requirementExcel";
import { sheetUpload, withSpreadsheet } from "../services/uploads";

// 체계 요구사항 → SW 요구사항 → 설계 → 시험 항목을 검토회의 단계별 시트로 내려받고 올린다(services/requirementExcel.ts).
export const requirementExcelRouter = Router({ caseSensitive: true });

// filled=false(기본)는 빈 양식, filled=true는 지금 자료가 채워진 파일. scope=SRR…TRR이면 그 검토회의까지의 시트만.
requirementExcelRouter.get("/projects/:projectId/requirements-excel", asyncHandler(async (req, res) => {
  const filled = req.query.filled === "true";
  const raw = typeof req.query.scope === "string" ? req.query.scope : "";
  const scope = MILESTONES.find((m) => m.code === raw)?.code ?? null;
  if (raw && !scope) throw unprocessable(`scope는 ${MILESTONES.map((m) => m.code).join("·")} 가운데 하나입니다.`);
  const workbook = await buildRequirementWorkbook(pool, req.params.projectId, filled, scope);
  const name = `요구사항-설계-시험${scope ? `-${scope}까지` : ""}${filled ? "" : "-양식"}.xlsx`;
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", attachment(name));
  await workbook.xlsx.write(res);
  res.end();
}));

class DryRun extends Error {
  constructor(readonly report: ExcelImportReport) {
    super("dry-run");
  }
}

// dryRun=true는 무엇이 바뀔지만 알려 주고 아무것도 저장하지 않는다(같은 처리를 하고 되돌린다).
requirementExcelRouter.post("/projects/:projectId/requirements-excel/import", sheetUpload.single("file"), asyncHandler(async (req, res) => {
  const projectId = req.params.projectId;
  const dryRun = req.query.dryRun === "true";
  const report = await withSpreadsheet(req.file, async (filePath) => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);
    try {
      // 식별자가 빈 행에 번호를 매기므로 다른 생성 요청과 겹치지 않게 한다
      return await assigningIds(projectId, null, () =>
        withTransaction(async (client) => {
          const r = await applyRequirementWorkbook(client, projectId, workbook);
          if (dryRun) throw new DryRun(r);
          return r;
        })
      );
    } catch (err) {
      if (err instanceof DryRun) return err.report;
      throw err;
    }
  });
  if (!dryRun) {
    await refreshRequirementDocs(projectId);
    await auditReq(req, "REQUIREMENTS_EXCEL_IMPORTED", { targetType: "project", targetId: projectId, projectId, detail: { requirements: report.requirements, design: report.design, tests: report.tests, useCases: report.useCases, links: report.links.added, skipped: report.skipped.length } });
  }
  res.json({ dryRun, ...report });
}));
