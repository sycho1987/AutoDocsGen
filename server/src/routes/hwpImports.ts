import { Request, Router } from "express";
import multer from "multer";
import { z } from "zod";
import { pool } from "../db";
import { asyncHandler, HttpError, parseBody, unprocessable, withTransaction } from "../http";
import { heavyLimiter } from "../loginRateLimit";
import { auditReq } from "../services/audit";
import { refreshStructureBlocks } from "../services/generators";
import { loadRules } from "../services/identifiers";
import { applyImport, planImport, summarize } from "../services/hwpImport/apply";
import { extractHwpTables, HwpBusyError, HwpReadError, MAX_HWP_BYTES } from "../services/hwpImport/extract";
import { RecognizeLimitError, recognizeTables } from "../services/hwpImport/recognize";

// 한글 문서(HWP·HWPX) 가져오기: 기존 산출물의 표에서 구성(CSC/CSU)·요구사항·설계·시험 식별자·추적 연결을 읽어 프로젝트에 넣는다.
// 접근 규칙은 access.ts의 /projects/:id/... 쓰기 규칙(EDIT).
//  - POST /projects/:id/hwp-imports/preview  저장하지 않고 무엇을 읽었는지·무엇이 바뀌는지 보여 준다
//  - POST /projects/:id/hwp-imports          같은 파일·선택으로 실제로 넣는다(같은 것이 있으면 덮어쓴다)
export const hwpImportsRouter = Router();

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_HWP_BYTES, files: 1 } });
const flag = z.preprocess((v) => (v === undefined || v === "" ? true : v === true || v === "true"), z.boolean());
const Fields = z.object({
  deviceId: z.string().trim().min(1).max(200).optional(),
  structure: flag,
  items: flag,
  trace: flag,
});

// 한 사람이 동시에 하나만
const busy = new Set<string>();
async function exclusive<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  if (busy.has(userId)) throw new HttpError(429, "이전 가져오기가 아직 끝나지 않았습니다.");
  busy.add(userId);
  try {
    return await fn();
  } finally {
    busy.delete(userId);
  }
}

/** multer는 파일 이름을 latin1로 넘긴다. */
const fileNameOf = (req: Request) => (req.file ? Buffer.from(req.file.originalname, "latin1").toString("utf8").slice(0, 200) : "");

/** 파일을 읽고 표를 알아낸다(아직 DB를 보지 않는다). */
async function readFile(req: Request) {
  if (!req.file) throw unprocessable("한글 파일(.hwp 또는 .hwpx)을 선택하세요.");
  const opts = parseBody(Fields, { ...req.body, deviceId: req.body?.deviceId || undefined });
  let doc;
  try {
    doc = await extractHwpTables(req.file.buffer);
  } catch (err) {
    if (err instanceof HwpBusyError) throw new HttpError(429, err.message);
    if (err instanceof HwpReadError) throw unprocessable(err.message);
    throw err;
  }
  const { rules } = await loadRules(pool, req.params.projectId);
  let rec;
  try {
    rec = recognizeTables(doc.tables, rules);
  } catch (err) {
    if (err instanceof RecognizeLimitError) throw unprocessable(err.message);
    throw err;
  }
  const options = { deviceId: opts.deviceId ?? null, structure: opts.structure, items: opts.items, trace: opts.trace };
  return { doc, rec, options, fileName: fileNameOf(req) };
}

// 미리보기 응답에는 목록의 앞부분만 싣는다(건수는 summary에 모두 있다).
const PREVIEW_ROWS = { items: 500, links: 200, units: 500 };

hwpImportsRouter.post("/projects/:projectId/hwp-imports/preview", heavyLimiter, upload.single("file"), asyncHandler(async (req, res) => {
  const body = await exclusive(req.user!.id, async () => {
    const { doc, rec, options, fileName } = await readFile(req);
    const plan = await planImport(pool, req.params.projectId, rec, options);
    return {
      fileName, format: doc.format, pageCount: doc.pageCount, summary: summarize(plan), ...plan,
      structure: { ...plan.structure, units: plan.structure.units.slice(0, PREVIEW_ROWS.units) },
      items: plan.items.slice(0, PREVIEW_ROWS.items),
      links: plan.links.slice(0, PREVIEW_ROWS.links),
    };
  });
  res.json(body);
}));

hwpImportsRouter.post("/projects/:projectId/hwp-imports", heavyLimiter, upload.single("file"), asyncHandler(async (req, res) => {
  const projectId = req.params.projectId;
  const { doc, plan, counts, fileName } = await exclusive(req.user!.id, async () => {
    const read = await readFile(req);
    // 확인(다른 프로젝트 식별자 거르기)과 적용을 한 트랜잭션에서 한다.
    return withTransaction(async (client) => {
      const plan = await planImport(client, projectId, read.rec, read.options);
      return { ...read, plan, counts: await applyImport(client, projectId, plan) };
    });
  });
  if (counts.unitsAdded || counts.unitsUpdated) await refreshStructureBlocks(projectId);
  await auditReq(req, "HWP_IMPORTED", { targetType: "project", targetId: projectId, projectId, detail: { fileName, format: doc.format, counts } });
  res.json({ fileName, format: doc.format, summary: summarize(plan), counts, notes: plan.notes });
}));
