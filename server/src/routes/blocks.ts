import { Router } from "express";
import { z } from "zod";
import { pool } from "../db";
import { asyncHandler, attachment, notFound, parseBody, unprocessable } from "../http";
import { blockHistory, getRevision, restoreRevision } from "../services/blockHistory";
import {
  BLOCK_TYPES,
  bindBlockToSection,
  createSharedBlock,
  insertRevision,
  listRevisions,
  listSharedBlocks,
} from "../services/blocks";
import { CONCEPT_CAPTION } from "../services/conceptImage";
import { imageUpload, saveImage, sheetUpload, withSpreadsheet } from "../services/uploads";
import { regenerateBlock } from "../services/generators";
import { DIAGRAM_TYPE_IDS, DIAGRAM_TYPES, stubMermaidFor } from "../services/diagram";
import { buildTemplateWorkbook, readTable } from "../services/excel";
import { assertBlockContent, assertSectionContent } from "../services/sectionGuards";
import { heavyLimiter } from "../loginRateLimit";
import { DiagramLlmError, generateDiagramDraft } from "../services/diagramLlm";
import { withLlm } from "./aiRespond";
import { isSpecType } from "../services/diagramSpec";
import { loadDiagramContext } from "../services/diagramContext";

export const blocksRouter = Router({ caseSensitive: true });


const CreateBlockBinding = z.object({
  existingBlockId: z.string().uuid().optional(),
  blockType: z.enum(BLOCK_TYPES).optional(),
  scope: z.enum(["SHARED", "LOCAL"]).optional(),
  orderIndex: z.number().int().default(0),
});

blocksRouter.post("/sections/:sectionId/blocks", asyncHandler(async (req, res) => {
  const input = parseBody(CreateBlockBinding, req.body);
  await assertSectionContent(req.params.sectionId, "add");
  // 이미 있는 블록(공유 블록 등)을 연결할 때는 같은 프로젝트의 블록이어야 한다(다른 프로젝트의 내용을 끌어오는 것을 막는다).
  if (input.existingBlockId) {
    const owner = (await pool.query(
      `SELECT COALESCE(cb.owner_project_id, (SELECT pd.project_id FROM document_sections ds JOIN project_documents pd ON pd.id = ds.project_document_id WHERE ds.id = cb.owner_section_id)) AS p FROM content_blocks cb WHERE cb.id = $1`,
      [input.existingBlockId]
    )).rows[0];
    if (!owner) throw notFound("블록을 찾을 수 없습니다.");
    if (owner.p !== req.access?.projectId) throw notFound("블록을 찾을 수 없습니다.");
  }
  res.status(201).json(await bindBlockToSection(req.params.sectionId, input));
}));

const CreateRevision = z.object({
  payload: z.record(z.string(), z.any()),
  authorId: z.string().uuid().optional(),
});

blocksRouter.post("/blocks/:blockId/revisions", asyncHandler(async (req, res) => {
  const { payload } = parseBody(CreateRevision, req.body);
  await assertBlockContent(req.params.blockId, "edit");
  // 저자는 요청 본문이 아니라 로그인한 사용자로 기록한다(작성 진도가 "사람이 고친 블록"을 가려내는 데 쓴다).
  res.status(201).json(await insertRevision(req.params.blockId, payload, req.user?.id));
}));

blocksRouter.get("/blocks/:blockId/revisions", asyncHandler(async (req, res) => {
  res.json(await listRevisions(req.params.blockId));
}));

// 이전 내용 창: 목록은 내용 없이 가볍게 주고, 고른 것의 내용은 따로 읽는다.
blocksRouter.get("/blocks/:blockId/history", asyncHandler(async (req, res) => {
  res.json(await blockHistory(req.params.blockId));
}));

blocksRouter.get("/blocks/:blockId/revisions/:revisionId", asyncHandler(async (req, res) => {
  res.json(await getRevision(req.params.blockId, req.params.revisionId));
}));

const RestoreRevision = z.object({ latestRevisionId: z.string().uuid() });

blocksRouter.post("/blocks/:blockId/revisions/:revisionId/restore", asyncHandler(async (req, res) => {
  const { latestRevisionId } = parseBody(RestoreRevision, req.body);
  await assertBlockContent(req.params.blockId, "edit");
  res.status(201).json(await restoreRevision(req.params.blockId, req.params.revisionId, latestRevisionId, req.user?.id));
}));

blocksRouter.post(
  "/blocks/:blockId/revisions/table-import",
  sheetUpload.single("file"),
  asyncHandler(async (req, res) => {
    // 내용 제한 확인을 withSpreadsheet 안에서 한다 — 거절(409)되어도 임시 파일이 지워진다.
    const table = await withSpreadsheet(req.file, async (filePath) => {
      await assertBlockContent(req.params.blockId, "edit");
      return readTable(filePath);
    });
    if (!table) throw unprocessable("빈 워크북입니다");
    const revision = await insertRevision(req.params.blockId, {
      ...table,
      sourceFileName: req.file?.originalname,
      caption: req.body.caption ?? "",
    }, req.user?.id);
    res.status(201).json(revision);
  })
);

blocksRouter.get("/excel-template", asyncHandler(async (req, res) => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(String(req.query.columns ?? "[]"));
  } catch {
    throw unprocessable("columns는 열 이름의 JSON 배열이어야 합니다.");
  }
  const columns = parseBody(z.array(z.string().max(200)).max(200), parsed);
  const filename = String(req.query.filename ?? "template.xlsx").replace(/[\\/:*?"<>|\r\n]+/g, "_").slice(0, 120) || "template.xlsx";
  const workbook = await buildTemplateWorkbook(columns);
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", attachment(filename));
  await workbook.xlsx.write(res);
  res.end();
}));

/** 캡션을 비워 올리면: 이전에 쓰던 캡션을 이어 쓰고, 프로젝트 개념도 블록이면 양식(SDP)의 그림 제목을 기본으로 쓴다. */
async function defaultImageCaption(blockId: string): Promise<string> {
  const prev = (await pool.query(`SELECT payload FROM content_block_revisions WHERE block_id = $1 ORDER BY revision_no DESC LIMIT 1`, [blockId])).rows[0]?.payload;
  if (typeof prev?.caption === "string" && prev.caption) return prev.caption;
  const shared = (await pool.query(`SELECT 1 FROM content_blocks WHERE id = $1 AND scope = 'SHARED' AND block_type = 'IMAGE' AND owner_project_id IS NOT NULL`, [blockId])).rows[0];
  return shared ? CONCEPT_CAPTION : "";
}

blocksRouter.post("/blocks/:blockId/revisions/image", imageUpload.single("file"), asyncHandler(async (req, res) => {
  if (!req.file) throw unprocessable("file is required");
  await assertBlockContent(req.params.blockId, "edit");
  const revision = await insertRevision(req.params.blockId, {
    assetUrl: saveImage(req.file.buffer),
    caption: req.body.caption || (await defaultImageCaption(req.params.blockId)),
    widthPct: 100,
  }, req.user?.id);
  res.status(201).json(revision);
}));

// 편집기의 도식 유형 선택 목록(양식에서 쓰이는 곳, Mermaid로 근사하는 유형의 안내 포함)
blocksRouter.get("/diagram-types", (_req, res) => {
  res.json(DIAGRAM_TYPES);
});

const DiagramPreviewRequest = z.object({
  diagramType: z.enum(DIAGRAM_TYPE_IDS),
  prompt: z.string().default(""),
});

blocksRouter.post("/blocks/:blockId/diagram-preview", asyncHandler(async (req, res) => {
  const { diagramType, prompt } = parseBody(DiagramPreviewRequest, req.body);
  res.json({ diagramType, prompt, mermaidSource: stubMermaidFor(diagramType, prompt) });
}));

// 설명 → LLM이 도식 구조를 만들고 서버가 Mermaid 코드로 바꿔 검증한 "AI 생성 초안". 저장하지 않으며, 사람이 확인한 뒤 일반 리비전으로 저장한다.
const DiagramGenerateRequest = z.object({
  diagramType: z.enum(DIAGRAM_TYPE_IDS),
  prompt: z.string().trim().min(5, "도식 설명을 5자 이상 입력하세요.").max(2000),
});

blocksRouter.post("/blocks/:blockId/diagram-generate", heavyLimiter, asyncHandler(async (req, res) => {
  const { diagramType, prompt } = parseBody(DiagramGenerateRequest, req.body);
  if (!isSpecType(diagramType)) throw unprocessable("이 유형은 AI 초안을 지원하지 않습니다.");
  const context = await loadDiagramContext(req.params.blockId);
  if (!context) throw notFound();
  try {
    const draft = await withLlm(res, (chat, model) => generateDiagramDraft(diagramType, prompt, context, chat, model));
    if (draft !== null && !res.destroyed) res.json({ ...draft, prompt });
  } catch (err) {
    if (err instanceof DiagramLlmError) {
      res.status(err.status).json({ title: err.status === 503 ? "Service Unavailable" : "Unprocessable Entity", status: err.status, detail: err.message });
      return;
    }
    throw err;
  }
}));

// 자동 생성된 적이 있는 표·도식을 원천 데이터(CSCI/CSC/CSU 구성, 장비 계층, 원천 표)에서 다시 생성한다.
// 직접 수정한 내용은 새 리비전으로 대체되고 이전 리비전은 남는다.
blocksRouter.post("/blocks/:blockId/regenerate", asyncHandler(async (req, res) => {
  const result = await regenerateBlock(req.params.blockId);
  if (result === "not-generated") throw unprocessable("자동 생성된 적이 없는 블록이라 다시 생성할 수 없습니다.");
  if (!result) throw unprocessable("생성할 원천 데이터가 없습니다. 구성(장비/CSC/CSU)이나 원천 표를 먼저 입력하세요.");
  res.status(204).send();
}));

blocksRouter.get("/projects/:projectId/blocks", asyncHandler(async (req, res) => {
  res.json(await listSharedBlocks(req.params.projectId));
}));

const ProjectBlockCreate = z.object({
  blockType: z.enum(BLOCK_TYPES),
});

blocksRouter.post("/projects/:projectId/blocks", asyncHandler(async (req, res) => {
  const { blockType } = parseBody(ProjectBlockCreate, req.body);
  res.status(201).json(await createSharedBlock(req.params.projectId, blockType));
}));

blocksRouter.patch("/sections/:sectionId/blocks/:blockId", asyncHandler(async (req, res) => {
  await assertSectionContent(req.params.sectionId, "add");
  const orderIndex = Number(req.body?.orderIndex);
  if (!Number.isInteger(orderIndex)) {
    throw unprocessable("orderIndex must be an integer");
  }
  const { rowCount } = await pool.query(
    `UPDATE section_block_bindings SET order_index = $1 WHERE section_id = $2 AND block_id = $3`,
    [orderIndex, req.params.sectionId, req.params.blockId]
  );
  if (rowCount === 0) throw notFound();
  res.json({ sectionId: req.params.sectionId, blockId: req.params.blockId, orderIndex });
}));

// 절에서 블록을 뺀다. 확정 버전(스냅샷)이 가리키는 블록은 행을 지우면 확정본의 내용도 사라지므로 연결만 끊고 남겨 둔다.
// 확정된 적 없는 이 절 전용 블록은 내용(리비전)까지 지운다. 프로젝트 공유 블록(개념도·용어집)은 연결만 끊는다.
blocksRouter.delete("/sections/:sectionId/blocks/:blockId", asyncHandler(async (req, res) => {
  const { sectionId, blockId } = req.params;
  await assertSectionContent(sectionId, "remove");
  const removed = await pool.query(`DELETE FROM section_block_bindings WHERE section_id = $1 AND block_id = $2`, [sectionId, blockId]);
  if (!removed.rowCount) throw notFound();
  await pool.query(
    `DELETE FROM content_blocks WHERE id = $1 AND scope = 'LOCAL'
       AND NOT EXISTS (SELECT 1 FROM section_block_bindings WHERE block_id = $1)
       AND NOT EXISTS (SELECT 1 FROM document_version_snapshots WHERE block_id = $1)`,
    [blockId]
  );
  res.status(204).send();
}));
