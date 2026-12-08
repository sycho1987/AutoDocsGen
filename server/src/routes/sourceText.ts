import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { asyncHandler, parseBody, unprocessable } from "../http";
import { heavyLimiter } from "../loginRateLimit";
import { CODE_EXTENSIONS, decodeSource, extractCode, langOf } from "../services/codeFunctions";
import { createExclusive } from "../services/concurrency";
import { readPasted, readSourceFile } from "../services/sourceText";

// 원문과 소스 코드 읽기(AI 없이). 올린 파일과 읽은 내용은 저장하지 않고 응답으로만 돌려준다.
//  - POST /projects/:id/source-text     제안요청서·체계 규격(.hwp/.hwpx/.pdf 또는 붙여넣은 글) → 조항이 붙은 문장 목록
//  - POST /projects/:id/code-functions  소스 코드 → 함수·변수 목록(SDD 함수설명 표)
export const sourceTextRouter = Router({ caseSensitive: true });

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024, files: 1, fieldSize: 2 * 1024 * 1024 } });
const codeUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 50 } });
const guard = createExclusive(() => unprocessable("이전 파일 읽기가 아직 끝나지 않았습니다."));

sourceTextRouter.post("/projects/:projectId/source-text", heavyLimiter, upload.single("file"), asyncHandler(async (req, res) => {
  const { text } = parseBody(z.object({ text: z.string().max(500_000).optional() }), req.body ?? {});
  const file = req.file;
  if (!file && !text?.trim()) throw unprocessable("파일을 선택하거나 글을 붙여넣으세요.");
  const result = await guard(req.user!.id, async () => (file ? readSourceFile(file.buffer) : readPasted(text!)));
  res.setHeader("Cache-Control", "no-store");
  res.json(result);
}));

sourceTextRouter.post("/projects/:projectId/code-functions", heavyLimiter, codeUpload.array("files"), asyncHandler(async (req, res) => {
  const files = ((req.files ?? []) as Express.Multer.File[]).map((f) => ({ name: Buffer.from(f.originalname, "latin1").toString("utf8").split(/[\\/]/).pop()!.slice(0, 200), buffer: f.buffer }));
  const readable = files.filter((f) => langOf(f.name));
  if (!readable.length) throw unprocessable(`소스 파일(${CODE_EXTENSIONS.join(", ")})을 선택하세요.`);
  const result = await guard(req.user!.id, async () => extractCode(readable.map((f) => ({ name: f.name, text: decodeSource(f.buffer) }))));
  res.setHeader("Cache-Control", "no-store");
  res.json({ ...result, files: readable.length, skipped: files.filter((f) => !langOf(f.name)).map((f) => f.name) });
}));
