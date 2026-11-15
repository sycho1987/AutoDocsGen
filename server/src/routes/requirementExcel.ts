import ExcelJS from "exceljs";
import { Router } from "express";
import { asyncHandler, attachment, withTransaction } from "../http";
import { pool } from "../db";
import { auditReq } from "../services/audit";
import { refreshRequirementDocs } from "../services/requirementDocs";
import { applyRequirementWorkbook, buildRequirementWorkbook, ExcelImportReport } from "../services/requirementExcel";
import { sheetUpload, withSpreadsheet } from "../services/uploads";

// 요구사항 – 설계 결정사항 – 설계 – 시험의 관계를 엑셀로 내려받고 올린다(services/requirementExcel.ts).
export const requirementExcelRouter = Router({ caseSensitive: true });

// filled=false(기본)는 빈 양식, filled=true는 지금 자료가 채워진 파일.
requirementExcelRouter.get("/projects/:projectId/requirements-excel", asyncHandler(async (req, res) => {
  const filled = req.query.filled === "true";
  const workbook = await buildRequirementWorkbook(pool, req.params.projectId, filled);
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", attachment(filled ? "요구사항-설계-시험.xlsx" : "요구사항-설계-시험-양식.xlsx"));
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
      return await withTransaction(async (client) => {
        const r = await applyRequirementWorkbook(client, projectId, workbook);
        if (dryRun) throw new DryRun(r);
        return r;
      });
    } catch (err) {
      if (err instanceof DryRun) return err.report;
      throw err;
    }
  });
  if (!dryRun) {
    await refreshRequirementDocs(projectId);
    await auditReq(req, "REQUIREMENTS_EXCEL_IMPORTED", { targetType: "project", targetId: projectId, projectId, detail: { requirements: report.requirements, tests: report.tests, useCases: report.useCases, links: report.links.added, skipped: report.skipped.length } });
  }
  res.json({ dryRun, ...report });
}));
