import { refreshRequirementDocs } from "../services/requirementDocs";
import { Router } from "express";
import { z } from "zod";
import { pool } from "../db";
import { asyncHandler, parseBody, withTransaction } from "../http";
import { auditReq } from "../services/audit";
import { refreshIdRuleBlocks } from "../services/generators";
import {
  applyRenumber, autoDeviceToken, checkIdentifiers, deviceToken, FUNCTION_CODE_LIST, FUNCTION_CODES, KIND_LABELS, loadRules, nextId, normalizeRules, planRenumber, validateRules,
} from "../services/identifiers";

// 식별자 부여 규칙(프로젝트 설정), 다음 식별자 추천, 규칙 점검, 일괄 재부여, CSCI별 현황. 규칙과 번호 체계는 services/identifiers.ts.
// 접근 규칙은 기존 /projects/:id/… 분류(조회 READ, 변경 EDIT)를 따른다.
export const identifiersRouter = Router({ caseSensitive: true });

async function rulesPayload(projectId: string) {
  const { rules, system } = await loadRules(pool, projectId);
  const devices = (await pool.query(`SELECT id, name, id_code AS "idCode" FROM devices WHERE project_id = $1 ORDER BY id`, [projectId])).rows as { id: string; name: string; idCode: string | null }[];
  return {
    rules,
    systemToken: system,
    functionCodes: FUNCTION_CODES,
    devices: devices.map((d) => ({ deviceId: d.id, name: d.name, idCode: d.idCode, effectiveCode: deviceToken(d), autoCode: autoDeviceToken(d.id) })),
  };
}

identifiersRouter.get("/projects/:projectId/id-rules", asyncHandler(async (req, res) => {
  res.json(await rulesPayload(req.params.projectId));
}));

const RulesUpdate = z.object({
  prefixes: z.object({ requirement: z.string(), design: z.string(), test: z.string() }),
  separator: z.enum(["-", "_"]).default("-"),
});

identifiersRouter.put("/projects/:projectId/id-rules", asyncHandler(async (req, res) => {
  const rules = normalizeRules(parseBody(RulesUpdate, req.body));
  validateRules(rules);
  await pool.query(`UPDATE projects SET id_rules = $1 WHERE id = $2`, [rules, req.params.projectId]);
  await refreshIdRuleBlocks(req.params.projectId);
  await auditReq(req, "ID_RULES_UPDATED", { targetType: "project", targetId: req.params.projectId, projectId: req.params.projectId, detail: { rules } });
  res.json(await rulesPayload(req.params.projectId));
}));

const NextQuery = z.object({
  kind: z.enum(["requirement", "design", "test"]),
  category: z.enum(FUNCTION_CODE_LIST).optional(),
  deviceId: z.string().optional(),
  unitId: z.string().uuid().optional(),
});

identifiersRouter.get("/projects/:projectId/identifiers/next", asyncHandler(async (req, res) => {
  const q = parseBody(NextQuery, req.query);
  res.json({ id: await nextId(pool, req.params.projectId, q.kind, { category: q.category, deviceId: q.deviceId, unitId: q.unitId }) });
}));

identifiersRouter.get("/projects/:projectId/identifiers/check", asyncHandler(async (req, res) => {
  res.json(await checkIdentifiers(pool, req.params.projectId));
}));

const Renumber = z.object({ apply: z.boolean().default(false) });

// 모든 식별자를 규칙대로 다시 매긴다. apply=false(기본)면 계획만 보여 주고, apply=true면 실행한다(추적 연결·하위 요구사항이 함께 옮겨진다).
// 문서 본문에 직접 적은 옛 식별자는 바뀌지 않는다.
identifiersRouter.post("/projects/:projectId/identifiers/renumber", asyncHandler(async (req, res) => {
  const { apply } = parseBody(Renumber, req.body ?? {});
  const projectId = req.params.projectId;
  const plan = await planRenumber(pool, projectId);
  const changes = plan.changes.map((c) => ({ ...c, kindLabel: c.kind === "unit" ? "구성 설계식별자" : KIND_LABELS[c.kind] }));
  if (apply && changes.length > 0) {
    await withTransaction(async (client) => {
      const p = await planRenumber(client, projectId);
      await applyRenumber(client, projectId, p);
    });
    await refreshIdRuleBlocks(projectId);
    await refreshRequirementDocs(projectId);
    await auditReq(req, "IDENTIFIERS_RENUMBERED", { targetType: "project", targetId: projectId, projectId, detail: { changes: changes.length } });
  }
  res.json({ applied: apply && changes.length > 0, changes });
}));

// CSCI별 현황: 요구사항·설계·시험이 각 CSCI(와 지정하지 않은 체계 수준)에 몇 건 있고, 설계·시험이 없는 요구사항이 몇 건인지.
identifiersRouter.get("/projects/:projectId/traceability-summary", asyncHandler(async (req, res) => {
  const projectId = req.params.projectId;
  const { system } = await loadRules(pool, projectId);
  const devices = (await pool.query(`SELECT id, name, id_code AS "idCode" FROM devices WHERE project_id = $1 ORDER BY id`, [projectId])).rows as { id: string; name: string; idCode: string | null }[];
  const count = async (table: string, deviceId: string | null) =>
    Number((await pool.query(`SELECT COUNT(*) AS n FROM ${table} WHERE project_id = $1 AND ${deviceId ? "device_id = $2" : "device_id IS NULL"}`, deviceId ? [projectId, deviceId] : [projectId])).rows[0].n);
  const gaps = async (deviceId: string | null) =>
    Number(
      (
        await pool.query(
          `SELECT COUNT(*) AS n FROM requirement_items r WHERE r.project_id = $1 AND ${deviceId ? "r.device_id = $2" : "r.device_id IS NULL"}
             AND NOT EXISTS (SELECT 1 FROM traceability_links l WHERE l.requirement_id = r.id AND (l.design_id IS NOT NULL OR l.test_id IS NOT NULL))
             AND NOT EXISTS (SELECT 1 FROM requirement_parents rp WHERE rp.parent_requirement_id = r.id)`, // 할당된 체계 요구사항은 갭이 아니다
          deviceId ? [projectId, deviceId] : [projectId]
        )
      ).rows[0].n
    );
  const row = async (deviceId: string | null, name: string, code: string) => ({
    deviceId, name, code, requirements: await count("requirement_items", deviceId), designs: await count("design_items", deviceId), tests: await count("test_cases", deviceId), gaps: await gaps(deviceId),
  });
  const rows = [await row(null, "체계 수준(CSCI 미지정)", system)];
  for (const d of devices) rows.push(await row(d.id, d.name, deviceToken(d)));
  res.json(rows);
}));
