import { refreshRequirementDocs } from "../services/requirementDocs";
import { Request, Response, Router } from "express";
import multer from "multer";
import { z } from "zod";
import { pool } from "../db";
import { ApiRequest, asyncHandler, conflictOnUnique, HttpError, parseBody, unprocessable, withTransaction } from "../http";
import { heavyLimiter } from "../loginRateLimit";
import { auditReq } from "../services/audit";
import { createExclusive } from "../services/concurrency";
import { refreshStructureBlocks } from "../services/generators";
import { deviceToken } from "../services/identifiers";
import { mapHeaders } from "../services/authoringAi";
import { COLUMN_ROLES, extractFromTables, unknownTables, type Extraction, type HeaderMap, type TableKind } from "../services/hwpImport";
import { aiLimiter, respond } from "./aiRespond";
import { RHWP_MISSING, readInfo, readTables, rhwpAvailable, sniffHwp } from "../services/rhwp";
import { activeLlm } from "../services/llmSettings";
import { withTempFile } from "../services/toolProcess";
import { receive, uploadLimits } from "../services/uploads";
import { deviceInProject } from "../services/ownership";
import { createUnit } from "../services/units";

// 기존 한글 문서(.hwp/.hwpx)에서 CSC/CSU 구성과 요구사항 식별자를 읽어 프로젝트에 더한다(rhwp 도구 사용, docs/design/rhwp.md).
//  - GET  /projects/:id/hwp-import/status    도구 설치 여부(읽기)
//  - POST /projects/:id/hwp-import/preview   저장 없이 무엇이 추가되는지 보여 준다(편집 권한)
//  - POST /projects/:id/hwp-import/ai-headers 규칙으로 읽지 못한 표의 머리글이 무엇인지 AI가 제안(선택 기능). 사람이 고른 것을 mappings로 미리보기·반영에 보낸다
//  - POST /projects/:id/hwp-import           반영(편집 권한). 프로젝트 안의 기존 항목은 건드리지 않고 없는 것만 더한다
export const hwpImportRouter = Router({ caseSensitive: true });

const MAX_BYTES = 50 * 1024 * 1024;
const upload = multer({ storage: multer.memoryStorage(), limits: uploadLimits(MAX_BYTES) }).single("file");
// 한 사람이 동시에 하나만(외부 도구를 실행하는 무거운 작업)
const guard = createExclusive(() => unprocessable("이전 한글 문서 읽기가 아직 끝나지 않았습니다."));

const Mapping = z
  .object({ header: z.array(z.string().max(30)).min(2).max(12), kind: z.enum(Object.keys(COLUMN_ROLES) as [TableKind, ...TableKind[]]), columns: z.record(z.string(), z.number().int().min(0).max(11)) })
  .refine((m) => Object.keys(m.columns).every((r) => (COLUMN_ROLES[m.kind] as readonly string[]).includes(r)) && COLUMN_ROLES[m.kind].slice(0, 2).every((r) => m.columns[r] !== undefined), "표의 열 맞춤이 올바르지 않습니다.");
const Fields = z.object({ deviceId: z.string().trim().min(1).optional(), mappings: z.array(Mapping).max(50).default([]) });
/** 여러 부분으로 보내는 요청이라 표 맞춤은 JSON 글자로 온다. */
function jsonField(raw: unknown): unknown {
  if (raw === undefined || raw === "") return undefined;
  try {
    return JSON.parse(String(raw));
  } catch {
    throw unprocessable("표의 열 맞춤을 읽을 수 없습니다.");
  }
}

interface UnitPlan { level: "CSC" | "CSU"; name: string; parentName: string | null; designId: string | null; status: "new" | "exists" }
interface ReqPlan { id: string; name: string; category: string; deviceId: string | null; status: "new" | "exists" | "conflict" }
interface Plan {
  format: "hwp" | "hwpx";
  pages: number | null;
  tablesScanned: number;
  deviceId: string | null;
  units: UnitPlan[];
  requirements: ReqPlan[];
  warnings: string[];
}

hwpImportRouter.get("/projects/:projectId/hwp-import/status", asyncHandler(async (_req, res) => {
  res.json({ available: rhwpAvailable(), message: rhwpAvailable() ? null : RHWP_MISSING });
}));

async function uploaded(req: Request, res: Response): Promise<{ buffer: Buffer; format: "hwp" | "hwpx" }> {
  if (!rhwpAvailable()) throw new HttpError(503, RHWP_MISSING);
  await receive(upload, req, res);
  if (!req.file) throw unprocessable("한글 파일(.hwp 또는 .hwpx)을 선택하세요.");
  const format = sniffHwp(req.file.buffer);
  if (!format) throw unprocessable("한글 문서(.hwp, .hwpx)가 아닙니다.");
  return { buffer: req.file.buffer, format };
}

async function readUpload(req: ApiRequest, res: Response): Promise<{ extraction: Extraction; format: "hwp" | "hwpx"; pages: number | null; deviceId: string | null }> {
  const { buffer, format } = await uploaded(req, res);
  const { deviceId, mappings } = parseBody(Fields, { deviceId: req.body?.deviceId || undefined, mappings: jsonField(req.body?.mappings) });
  if (deviceId) {
    if (!(await deviceInProject(deviceId, req.params.projectId))) throw unprocessable("선택한 CSCI가 이 프로젝트의 것이 아닙니다.");
  }
  const { tables, pages } = await withTempFile(buffer, format, async (file) => ({ tables: await readTables(file), pages: (await readInfo(file)).pages }));
  return { extraction: extractFromTables(tables, mappings as HeaderMap[]), format, pages, deviceId: deviceId ?? null };
}

async function plan(projectId: string, read: Awaited<ReturnType<typeof readUpload>>): Promise<Plan> {
  const { extraction, format, pages, deviceId } = read;
  const warnings = [...extraction.warnings];
  // CSC/CSU: 선택한 CSCI 아래에 같은 이름(과 상위)이 이미 있으면 "있음"
  const existing = deviceId
    ? ((await pool.query(`SELECT name, level, parent_unit_id AS "parentUnitId", id FROM software_units WHERE device_id = $1`, [deviceId])).rows as { name: string; level: string; parentUnitId: string | null; id: string }[])
    : [];
  const nameOfId = new Map(existing.map((u) => [u.id, u.name]));
  const units: UnitPlan[] = extraction.units.map((u) => ({
    ...u,
    status: existing.some((e) => e.level === u.level && e.name === u.name && (e.parentUnitId ? nameOfId.get(e.parentUnitId) : null) === (u.parentName ?? null)) ? "exists" : "new",
  }));
  if (extraction.units.length > 0 && !deviceId) warnings.push("CSC/CSU를 가져오려면 아래에서 반영할 CSCI를 선택하세요(선택하지 않으면 요구사항만 가져옵니다).");

  // 요구사항: 식별자는 서버 전체에서 유일하다. 이 프로젝트에 있으면 "있음", 다른 프로젝트가 쓰고 있으면 "충돌"
  const devices = (await pool.query(`SELECT id, id_code AS "idCode" FROM devices WHERE project_id = $1`, [projectId])).rows as { id: string; idCode: string | null }[];
  const byToken = new Map(devices.map((d) => [deviceToken(d), d.id]));
  const ids = extraction.requirements.map((r) => r.id);
  const found: { id: string; projectId: string }[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    found.push(...((await pool.query(`SELECT id, project_id AS "projectId" FROM requirement_items WHERE id IN (${chunk.map((_, k) => `$${k + 1}`).join(",")})`, chunk)).rows as { id: string; projectId: string }[]));
  }
  const requirements: ReqPlan[] = extraction.requirements.map((r) => {
    const hit = found.find((f) => f.id === r.id);
    return { ...r, deviceId: byToken.get(r.id.split("-")[1]) ?? null, status: !hit ? "new" : hit.projectId === projectId ? "exists" : "conflict" };
  });
  if (requirements.some((r) => r.status === "conflict")) warnings.push("다른 프로젝트가 이미 쓰고 있는 요구사항 식별자는 건너뜁니다.");
  return { format, pages, tablesScanned: extraction.tablesScanned, deviceId, units, requirements, warnings };
}

hwpImportRouter.post("/projects/:projectId/hwp-import/preview", heavyLimiter, asyncHandler(async (req, res) => {
  const result = await guard(req.user!.id, async () => plan(req.params.projectId, await readUpload(req, res)));
  res.setHeader("Cache-Control", "no-store");
  res.json(result);
}));

hwpImportRouter.post("/projects/:projectId/hwp-import/ai-headers", aiLimiter, asyncHandler(async (req, res) => {
  await activeLlm(); // AI를 꺼 두었으면 파일을 받기 전에 거절한다
  const unknown = await guard(req.user!.id, async () => {
    const { buffer, format } = await uploaded(req, res);
    return unknownTables(await withTempFile(buffer, format, readTables));
  });
  await respond(res, (chat) => mapHeaders(unknown, chat));
}));

hwpImportRouter.post("/projects/:projectId/hwp-import", heavyLimiter, asyncHandler(async (req, res) => {
  const projectId = req.params.projectId;
  const p = await guard(req.user!.id, async () => plan(projectId, await readUpload(req, res)));
  const added = { units: 0, requirements: 0 };
  await withTransaction(async (client) => {
    if (p.deviceId) {
      const idOf = new Map<string, string>(); // CSC 이름 → id
      for (const u of p.units) {
        if (u.level === "CSC") {
          const have = (await client.query(`SELECT id FROM software_units WHERE device_id = $1 AND level = 'CSC' AND name = $2`, [p.deviceId, u.name])).rows[0] as { id: string } | undefined;
          if (have) {
            idOf.set(u.name, have.id);
            continue;
          }
          const created = await createUnit(client as never, projectId, p.deviceId, { level: "CSC", name: u.name });
          idOf.set(u.name, String(created.id));
          added.units++;
        } else if (u.status === "new") {
          const parent = idOf.get(u.parentName ?? "");
          if (!parent) continue;
          const dup = (await client.query(`SELECT 1 AS x FROM software_units WHERE device_id = $1 AND level = 'CSU' AND name = $2 AND parent_unit_id = $3`, [p.deviceId, u.name, parent])).rows[0];
          if (dup) continue;
          await createUnit(client as never, projectId, p.deviceId, { level: "CSU", name: u.name, parentUnitId: parent });
          added.units++;
        }
      }
    }
    for (const r of p.requirements.filter((x) => x.status === "new")) {
      await client.query(`INSERT INTO requirement_items (id, project_id, category, title, device_id) VALUES ($1,$2,$3,$4,$5)`, [r.id, projectId, r.category, r.name || null, r.deviceId]);
      added.requirements++;
    }
  }).catch(conflictOnUnique("가져오는 사이에 같은 식별자가 다른 곳에 등록되었습니다. 다시 미리보기부터 진행하세요."));
  if (added.units > 0) await refreshStructureBlocks(projectId);
  if (added.requirements > 0) await refreshRequirementDocs(projectId);
  await auditReq(req, "HWP_IMPORTED", { targetType: "project", targetId: projectId, projectId, detail: { format: p.format, units: added.units, requirements: added.requirements } });
  res.status(201).json({ ...p, added });
}));
