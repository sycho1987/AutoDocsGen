import { aiRouter } from "./ai";
import { Router } from "express";
import { artifactsRouter } from "./artifacts";
import { assetsRouter } from "./assets";
import { auditRouter } from "./audit";
import { blocksRouter } from "./blocks";
import { devicesRouter } from "./devices";
import { diagramExportRouter } from "./diagramExport";
import { documentSectionsRouter } from "./documentSections";
import { documentTypesRouter } from "./documentTypes";
import { documentVersionsRouter } from "./documentVersions";
import { documentsRouter } from "./documents";
import { exportRouter } from "./exportRoutes";
import { hwpImportRouter } from "./hwpImport";
import { identifiersRouter } from "./identifiers";
import { llmSettingsRouter, llmStatusRouter } from "./llmSettings";
import { membersRouter } from "./members";
import { progressRouter } from "./progress";
import { milestonesRouter } from "./milestones";
import { requirementBaselinesRouter } from "./requirementBaselines";
import { projectPackagesRouter } from "./projectPackages";
import { projectsRouter } from "./projects";
import { signersRouter } from "./signers";
import { scheduleRouter } from "./schedule";
import { searchRouter } from "./search";
import { requirementExcelRouter } from "./requirementExcel";
import { requirementHarvestRouter } from "./requirementHarvest";
import { sourceTextRouter } from "./sourceText";
import { traceabilityRouter } from "./traceability";
import { useCasesRouter } from "./useCases";
import { traceabilityItemsRouter } from "./traceabilityItems";
import { usersRouter } from "./users";

// 인증이 필요한 API 라우터의 단일 목록(/api/v1 아래). 앱(app.ts)이 이 목록대로 마운트하고,
// 접근 통제 시험(test/access.test.ts)도 같은 목록으로 "모든 라우트가 access.ts RULES에 분류되어 있는지" 검사한다.
// 새 라우터는 반드시 여기에 추가한다(빠뜨리면 마운트되지 않으므로 기능이 동작하지 않는다).
// 라우터는 Router({ caseSensitive: true })로 만든다 — 접근 통제 규칙이 경로의 대소문자를 구분하므로 라우터도 같아야 한다(시험이 검사).
// 로그인(/auth)은 인증 전에 열려 있어야 하므로 이 목록에 넣지 않고 app.ts에서 따로 마운트한다.
export const API_ROUTERS: readonly { prefix: string; router: Router }[] = [
  { prefix: "/document-types", router: documentTypesRouter },
  { prefix: "/projects", router: projectsRouter },
  { prefix: "", router: membersRouter },
  { prefix: "", router: documentsRouter },
  { prefix: "", router: documentSectionsRouter },
  { prefix: "", router: documentVersionsRouter },
  { prefix: "", router: blocksRouter },
  { prefix: "", router: signersRouter },
  { prefix: "", router: traceabilityItemsRouter },
  { prefix: "", router: identifiersRouter },
  { prefix: "", router: hwpImportRouter },
  { prefix: "", router: traceabilityRouter },
  { prefix: "", router: requirementExcelRouter },
  { prefix: "", router: requirementHarvestRouter },
  { prefix: "", router: aiRouter },
  { prefix: "", router: sourceTextRouter },
  { prefix: "", router: useCasesRouter },
  { prefix: "", router: progressRouter },
  { prefix: "", router: milestonesRouter },
  { prefix: "", router: requirementBaselinesRouter },
  { prefix: "", router: scheduleRouter },
  { prefix: "", router: searchRouter },
  { prefix: "", router: devicesRouter },
  { prefix: "", router: artifactsRouter },
  { prefix: "", router: exportRouter },
  { prefix: "", router: diagramExportRouter },
  { prefix: "", router: assetsRouter },
  { prefix: "", router: projectPackagesRouter },
  { prefix: "/users", router: usersRouter },
  { prefix: "/audit-logs", router: auditRouter },
  { prefix: "/llm-settings", router: llmSettingsRouter },
  { prefix: "/llm-status", router: llmStatusRouter },
];
