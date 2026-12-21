import { Router } from "express";
import { z } from "zod";
import { idSchema } from "../schemas";
import { deviceInProject, requirementInProject } from "../services/ownership";
import { pool } from "../db";
import { asyncHandler, conflict, notFound, parseBody, unprocessable, withTransaction } from "../http";
import { assigningIds, FUNCTION_CODE_LIST, FUNCTION_CODES, Kind, nextId, renameItem, TABLES } from "../services/identifiers";
import { refreshRequirementDocs } from "../services/requirementDocs";
import { loadParents, setParents } from "../services/requirementParents";
import { dropForeignAllocations, loadAllocations, loadAllocationsOf, setAllocations } from "../services/requirementAllocations";
import { parseMethods, storeMethods, VERIFICATION_CODES, VERIFICATION_METHODS } from "../services/verification";
import { DECISION_SECTIONS, SUBCATEGORIES, subcategoryProblem } from "../services/requirementSections";
import { CRITERIA_ROWS, EXPECTED_ROWS, INPUT_ROWS, isEmptySpec, normalizeSpec, PRECONDITION_ROWS, statusFromSteps, TestSpecInput } from "../services/testSpec";

// 요구사항·설계·시험 식별자: 목록·등록·수정(식별자 변경 포함)·삭제. 추적 연결과 매트릭스는 traceability.ts.
// 식별자(id)를 생략하고 등록하면 프로젝트의 식별자 규칙(services/identifiers.ts)대로 다음 번호를 붙인다.
// 각 항목은 담당 CSCI(deviceId)·CSC/CSU(softwareUnitId)를 선택적으로 가진다(지정하지 않으면 체계 수준).
// 요구사항은 명세(제목·본문·출처·세부 구분)와 설계 결정사항(요구사항당 한 건)을, 시험은 시험 명세(STD 7장)를 함께 가진다.
// 문서의 어느 절에 들어가는지는 services/requirementSections.ts, 시험 명세의 모양은 services/testSpec.ts.
export const traceabilityItemsRouter = Router({ caseSensitive: true });

const CATEGORY = z.enum(FUNCTION_CODE_LIST);
const DESIGN_TYPES = ["STRUCTURE", "INTERFACE", "DATABASE"] as const;
const ASSIGN = { deviceId: z.string().min(1).optional(), softwareUnitId: z.string().uuid().optional() };
const ASSIGN_UPDATE = { deviceId: z.string().nullable().optional(), softwareUnitId: z.string().uuid().nullable().optional() };

const SHORT = z.string().max(300);
const LONG = z.string().max(20000);
const TEST_STATUS = z.enum(["NOT_STARTED", "PASS", "FAIL", "BLOCKED"]);
// 요구사항 명세·설계 결정사항. description이 요구사항 본문이다.
const REQ_TEXT = { title: SHORT, source: SHORT, sourceRef: SHORT, subcategory: z.string().max(40), designOverview: LONG, designDecisions: LONG };
// 시험 명세. description이 시험명이다.
const TEST_TEXT = { purpose: LONG, assumptions: LONG, problems: LONG, testDate: SHORT, testPlace: SHORT, tester: SHORT, witness: SHORT, resultSummary: LONG };
// 요구사항의 연결 목록: 상위 요구사항, 관련 Use Case, 검증 방법, 설계 할당(CSC/CSU)
const REQ_LISTS = {
  parentRequirementIds: z.array(z.string().min(1)).max(50).optional(),
  useCaseIds: z.array(z.string().uuid()).max(100).optional(),
  verificationMethods: z.array(z.enum(VERIFICATION_CODES)).max(VERIFICATION_CODES.length).optional(),
  allocatedUnitIds: z.array(z.string().uuid()).max(200).optional(),
};
const optional = <T extends Record<string, z.ZodTypeAny>>(shape: T) => Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, v.optional()])) as { [K in keyof T]: z.ZodOptional<T[K]> };
const nullable = <T extends Record<string, z.ZodTypeAny>>(shape: T) => Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, v.nullable().optional()])) as { [K in keyof T]: z.ZodOptional<z.ZodNullable<T[K]>> };

const RequirementCreate = z.object({ id: idSchema.optional(), category: CATEGORY, description: LONG.optional(), parentRequirementId: z.string().optional(), ...REQ_LISTS, ...optional(REQ_TEXT), ...ASSIGN });
const DesignItemCreate = z.object({ id: idSchema.optional(), type: z.enum(DESIGN_TYPES), category: CATEGORY.optional(), description: z.string().optional(), ...ASSIGN });
const TestCaseCreate = z.object({ id: idSchema.optional(), category: CATEGORY.optional(), description: z.string().optional(), status: TEST_STATUS.optional(), spec: TestSpecInput.optional(), ...optional(TEST_TEXT), ...ASSIGN });

// 수정: 식별자(바꾸면 연결도 따라감)·종류·이름·담당 구성. description/parentRequirementId/담당 구성은 null로 비울 수 있다.
const RequirementUpdate = z.object({ id: idSchema.optional(), category: CATEGORY.optional(), description: LONG.nullable().optional(), parentRequirementId: z.string().nullable().optional(), ...REQ_LISTS, ...nullable(REQ_TEXT), ...ASSIGN_UPDATE });
const DesignItemUpdate = z.object({ id: idSchema.optional(), type: z.enum(DESIGN_TYPES).optional(), category: CATEGORY.nullable().optional(), description: z.string().nullable().optional(), ...ASSIGN_UPDATE });
const TestCaseUpdate = z.object({ id: idSchema.optional(), category: CATEGORY.nullable().optional(), description: z.string().nullable().optional(), status: TEST_STATUS.optional(), spec: TestSpecInput.nullable().optional(), ...nullable(TEST_TEXT), ...ASSIGN_UPDATE });

const ASSIGN_COLUMNS = `device_id AS "deviceId", software_unit_id AS "softwareUnitId"`;
const REQ_FIELDS = { title: "title", source: "source", sourceRef: "source_ref", subcategory: "subcategory", designOverview: "design_overview", designDecisions: "design_decisions" } as const;
const TEST_FIELDS = { purpose: "purpose", assumptions: "assumptions", problems: "problems", testDate: "test_date", testPlace: "test_place", tester: "tester", witness: "witness", resultSummary: "result_summary" } as const;
const aliased = (fields: Record<string, string>) => Object.entries(fields).map(([key, col]) => `${col} AS "${key}"`).join(", ");
const REQ_COLUMNS = `id, project_id AS "projectId", category, description, parent_requirement_id AS "parentRequirementId", ${aliased(REQ_FIELDS)}, verification_methods AS "verificationMethods", ${ASSIGN_COLUMNS}`;
/** 응답의 검증 방법은 코드 배열이다(열에는 쉼표로 이어 저장). */
const withMethods = <T extends Record<string, any>>(row: T): T => ({ ...row, verificationMethods: parseMethods(row.verificationMethods) });
const DESIGN_COLUMNS = `id, project_id AS "projectId", type, category, description, ${ASSIGN_COLUMNS}`;
const TEST_COLUMNS = `id, project_id AS "projectId", category, description, status, ${aliased(TEST_FIELDS)}, test_spec AS "spec", ${ASSIGN_COLUMNS}`;

const blank = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v ?? null);
/** 시험 명세를 저장할 모양으로(아무것도 적지 않았으면 NULL). 읽을 때는 항상 고정 표의 행 수를 맞춰 돌려준다. */
const specToStore = (raw: unknown) => {
  const spec = normalizeSpec(raw);
  return isEmptySpec(spec) ? null : spec;
};
const withSpec = <T extends Record<string, any>>(row: T): T => ({ ...row, spec: normalizeSpec(row.spec) });

/** 담당 CSCI·CSC/CSU가 이 프로젝트의 것이고 서로 맞는지 확인하고 (CSCI, 구성 단위)를 돌려준다. CSC/CSU만 주면 그 CSCI가 담당 CSCI가 된다. */
async function resolveAssignment(projectId: string, deviceId: string | null | undefined, unitId: string | null | undefined): Promise<{ deviceId: string | null; unitId: string | null }> {
  let device = deviceId || null;
  const unit = unitId || null;
  if (device) {
    if (!(await deviceInProject(device, projectId))) throw unprocessable("담당 CSCI가 이 프로젝트의 것이 아닙니다.");
  }
  if (unit) {
    const u = (await pool.query(`SELECT su.device_id AS "deviceId" FROM software_units su JOIN devices d ON d.id = su.device_id WHERE su.id = $1 AND d.project_id = $2`, [unit, projectId])).rows[0] as { deviceId: string } | undefined;
    if (!u) throw unprocessable("담당 CSC/CSU가 이 프로젝트의 것이 아닙니다.");
    if (device && device !== u.deviceId) throw unprocessable("담당 CSC/CSU가 선택한 CSCI에 속하지 않습니다.");
    device = u.deviceId;
  }
  return { deviceId: device, unitId: unit };
}

type Db = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> };

/** 요구사항별 연결된 Use Case id */
async function loadUseCaseIds(db: Db, projectId: string): Promise<Map<string, string[]>> {
  const rows = (await db.query(`SELECT ruc.requirement_id AS r, ruc.use_case_id AS u FROM requirement_use_cases ruc JOIN use_cases uc ON uc.id = ruc.use_case_id WHERE uc.project_id = $1 ORDER BY uc.code`, [projectId])).rows as { r: string; u: string }[];
  const out = new Map<string, string[]>();
  for (const { r, u } of rows) (out.get(r) ?? out.set(r, []).get(r)!).push(u);
  return out;
}

/** 요구사항의 관련 Use Case를 통째로 바꾼다. 모두 같은 프로젝트의 것이어야 한다. */
async function setUseCases(db: Db, projectId: string, requirementId: string, useCaseIds: string[]): Promise<void> {
  const list = [...new Set(useCaseIds)];
  for (const u of list) {
    if (!(await db.query(`SELECT 1 AS x FROM use_cases WHERE id = $1 AND project_id = $2`, [u, projectId])).rows[0]) throw unprocessable("Use Case가 이 프로젝트의 것이 아닙니다.");
  }
  await db.query(`DELETE FROM requirement_use_cases WHERE requirement_id = $1`, [requirementId]);
  for (const u of list) await db.query(`INSERT INTO requirement_use_cases (requirement_id, use_case_id) VALUES ($1,$2)`, [requirementId, u]);
}

async function idFor(kind: Kind, projectId: string, given: string | undefined, category: string | undefined, a: { deviceId: string | null; unitId: string | null }): Promise<string> {
  return given ?? (await nextId(pool, projectId, kind, { category, deviceId: a.deviceId, unitId: a.unitId }));
}

// 화면이 쓰는 고정 목록: 세부 구분(→ SRS·SSRS 절), 설계 결정사항 절, 시험 명세 고정 표의 행 이름.
traceabilityItemsRouter.get("/projects/:projectId/requirement-meta", asyncHandler(async (_req, res) => {
  res.json({
    functionCodes: FUNCTION_CODES.map(({ code, label }) => ({ code, label })),
    subcategories: SUBCATEGORIES,
    decisionSections: DECISION_SECTIONS,
    verificationMethods: VERIFICATION_METHODS,
    testSpecRows: { preconditions: PRECONDITION_ROWS, inputs: INPUT_ROWS, expected: EXPECTED_ROWS, criteria: CRITERIA_ROWS },
  });
}));

traceabilityItemsRouter.get("/projects/:projectId/requirements", asyncHandler(async (req, res) => {
  const parents = await loadParents(pool, req.params.projectId);
  const rows = (await pool.query(`SELECT ${REQ_COLUMNS} FROM requirement_items WHERE project_id = $1 ORDER BY id`, [req.params.projectId])).rows;
  const useCases = await loadUseCaseIds(pool, req.params.projectId);
  const allocations = await loadAllocations(pool, req.params.projectId);
  res.json(rows.map((r) => ({ ...withMethods(r), parentRequirementIds: parents.get(r.id) ?? [], useCaseIds: useCases.get(r.id) ?? [], allocatedUnitIds: allocations.get(r.id) ?? [] })));
}));

traceabilityItemsRouter.post("/projects/:projectId/requirements", asyncHandler(async (req, res) => {
  const body = parseBody(RequirementCreate, req.body);
  // 상위 요구사항: 여러 개(parentRequirementIds) 또는 하나(parentRequirementId, 예전 방식)
  const parentIds = body.parentRequirementIds ?? (body.parentRequirementId ? [body.parentRequirementId] : []);
  for (const p of parentIds) {
    if (!(await requirementInProject(p, req.params.projectId))) throw unprocessable("상위 요구사항이 이 프로젝트의 것이 아닙니다.");
  }
  const a = await resolveAssignment(req.params.projectId, body.deviceId, body.softwareUnitId);
  const problem = subcategoryProblem(body.category, body.subcategory, Boolean(a.deviceId));
  if (problem) throw unprocessable(problem);
  const created = await assigningIds(req.params.projectId, body.id, async () => {
    const id = await idFor("requirement", req.params.projectId, body.id, body.category, a);
    return withTransaction(async (client) => {
    const cols = ["id", "project_id", "category", "description", "parent_requirement_id", "device_id", "software_unit_id", ...Object.values(REQ_FIELDS), "verification_methods"];
    const { rows } = await client.query(
      `INSERT INTO requirement_items (${cols.join(", ")}) VALUES (${cols.map((_c, i) => `$${i + 1}`).join(",")}) RETURNING ${REQ_COLUMNS}`,
      [id, req.params.projectId, body.category, blank(body.description), null, a.deviceId, a.unitId, ...Object.keys(REQ_FIELDS).map((k) => blank((body as Record<string, unknown>)[k])), storeMethods(body.verificationMethods)]
    );
    if (parentIds.length) await setParents(client, req.params.projectId, id, parentIds);
    if (body.useCaseIds?.length) await setUseCases(client, req.params.projectId, id, body.useCaseIds);
    if (body.allocatedUnitIds?.length) await setAllocations(client, req.params.projectId, id, body.allocatedUnitIds);
    return { ...withMethods(rows[0]), allocatedUnitIds: await loadAllocationsOf(client, id) };
    });
  });
  await refreshRequirementDocs(req.params.projectId);
  res.status(201).json({ ...created, parentRequirementId: parentIds.slice().sort()[0] ?? null, parentRequirementIds: [...new Set(parentIds)].sort(), useCaseIds: [...new Set(body.useCaseIds ?? [])] });
}));

traceabilityItemsRouter.get("/projects/:projectId/design-items", asyncHandler(async (req, res) => {
  res.json((await pool.query(`SELECT ${DESIGN_COLUMNS} FROM design_items WHERE project_id = $1 ORDER BY id`, [req.params.projectId])).rows);
}));

traceabilityItemsRouter.post("/projects/:projectId/design-items", asyncHandler(async (req, res) => {
  const body = parseBody(DesignItemCreate, req.body);
  const a = await resolveAssignment(req.params.projectId, body.deviceId, body.softwareUnitId);
  const { rows } = await assigningIds(req.params.projectId, body.id, async () => {
    const id = await idFor("design", req.params.projectId, body.id, body.category, a);
    return pool.query(
      `INSERT INTO design_items (id, project_id, type, description, category, device_id, software_unit_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING ${DESIGN_COLUMNS}`,
      [id, req.params.projectId, body.type, body.description ?? null, body.category ?? null, a.deviceId, a.unitId]
    );
  });
  await refreshRequirementDocs(req.params.projectId);
  res.status(201).json(rows[0]);
}));

traceabilityItemsRouter.get("/projects/:projectId/test-cases", asyncHandler(async (req, res) => {
  res.json((await pool.query(`SELECT ${TEST_COLUMNS} FROM test_cases WHERE project_id = $1 ORDER BY id`, [req.params.projectId])).rows.map(withSpec));
}));

traceabilityItemsRouter.post("/projects/:projectId/test-cases", asyncHandler(async (req, res) => {
  const body = parseBody(TestCaseCreate, req.body);
  const a = await resolveAssignment(req.params.projectId, body.deviceId, body.softwareUnitId);
  const spec = specToStore(body.spec);
  const { rows } = await assigningIds(req.params.projectId, body.id, async () => {
    const id = await idFor("test", req.params.projectId, body.id, body.category, a);
    return pool.query(
    `INSERT INTO test_cases (id, project_id, description, category, device_id, software_unit_id, status, test_spec, ${Object.values(TEST_FIELDS).join(", ")})
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING ${TEST_COLUMNS}`,
    [id, req.params.projectId, body.description ?? null, body.category ?? null, a.deviceId, a.unitId, body.status ?? statusFromSteps(spec?.steps ?? []), spec,
      ...Object.keys(TEST_FIELDS).map((k) => blank((body as Record<string, unknown>)[k]))]
    );
  });
  await refreshRequirementDocs(req.params.projectId);
  res.status(201).json(withSpec(rows[0]));
}));

async function countLinks(column: "requirement_id" | "design_id" | "test_id", id: string): Promise<number> {
  const { rows } = await pool.query(`SELECT count(*) AS n FROM traceability_links WHERE ${column} = $1`, [id]);
  return Number(rows[0].n);
}

interface Entity {
  table: "requirement_items" | "design_items" | "test_cases";
  linkColumn: "requirement_id" | "design_id" | "test_id";
  label: string;
  /** 삭제 시 연결에 생기는 일 */
  effect: string;
}

const ENTITIES: Record<"requirement" | "design" | "test", Entity> = {
  requirement: { table: "requirement_items", linkColumn: "requirement_id", label: "요구사항", effect: "그 요구사항의 추적 연결이 함께 삭제됩니다" },
  design: { table: "design_items", linkColumn: "design_id", label: "설계 식별자", effect: "추적 연결에서 이 설계 식별자가 비워집니다" },
  test: { table: "test_cases", linkColumn: "test_id", label: "시험 식별자", effect: "추적 연결에서 이 시험 식별자가 비워집니다" },
};

async function deleteEntity(kind: keyof typeof ENTITIES, projectId: string, id: string, confirmed: boolean): Promise<void> {
  const e = ENTITIES[kind];
  const found = await pool.query(`SELECT id FROM ${e.table} WHERE id = $1 AND project_id = $2`, [id, projectId]);
  if (!found.rows[0]) throw notFound(`${e.label}를 찾을 수 없습니다.`);
  const n = await countLinks(e.linkColumn, id);
  if (n > 0 && !confirmed) throw conflict(`${e.label} '${id}'에 추적 연결 ${n}건이 있습니다. 삭제하면 ${e.effect}.`);
  await pool.query(`DELETE FROM ${e.table} WHERE id = $1 AND project_id = $2`, [id, projectId]);
}

/** 수정 공통: 담당 구성(deviceId·softwareUnitId)을 바꾸고 식별자를 바꾸면 연결·하위 요구사항이 따라간다. */
async function updateItem(kind: Kind, projectId: string, id: string, body: Record<string, any>, columns: string, fields: Record<string, string>) {
  const table = TABLES[kind];
  return withTransaction(async (client) => {
    const cur = (await client.query(`SELECT * FROM ${table} WHERE id = $1 AND project_id = $2`, [id, projectId])).rows[0];
    if (!cur) throw notFound(`${kind === "requirement" ? "요구사항" : kind === "design" ? "설계 식별자" : "시험 식별자"}를 찾을 수 없습니다.`);
    const sets: string[] = [];
    const values: unknown[] = [];
    const set = (col: string, v: unknown) => {
      values.push(v);
      sets.push(`${col} = $${values.length}`);
    };
    for (const [key, col] of Object.entries(fields)) if (body[key] !== undefined) set(col, blank(body[key]));
    let deviceId: string | null = cur.device_id ?? null;
    if (body.deviceId !== undefined || body.softwareUnitId !== undefined) {
      const a = await resolveAssignment(projectId, body.deviceId === undefined ? cur.device_id : body.deviceId, body.softwareUnitId === undefined ? cur.software_unit_id : body.softwareUnitId);
      // 구성 단위만 바꾸고 CSCI는 그대로 두었는데 서로 다르면(다른 CSCI의 단위) resolveAssignment가 거절한다. CSCI를 비우면 구성 단위도 비운다.
      set("device_id", a.deviceId);
      set("software_unit_id", body.deviceId === null && body.softwareUnitId === undefined ? null : a.unitId);
      deviceId = a.deviceId;
    }
    if (kind === "requirement" && body.verificationMethods !== undefined) set("verification_methods", storeMethods(body.verificationMethods));
    if (kind === "requirement") {
      // 세부 구분은 기능구분에 딸려 있다. 직접 준 값은 검사하고, 기능구분·담당만 바꿔서 맞지 않게 된 옛 값은 비운다(기본 절로 간다).
      const category = body.category ?? cur.category;
      const problem = subcategoryProblem(category, body.subcategory === undefined ? cur.subcategory : body.subcategory, Boolean(deviceId));
      if (problem && body.subcategory) throw unprocessable(problem);
      if (problem) set("subcategory", null);
    }
    if (kind === "test") {
      if (body.spec !== undefined) {
        const spec = specToStore(body.spec);
        set("test_spec", spec);
        // 절차별 결과를 고치면 시험 상태가 따라간다. 사람이 "보류"로 둔 것은 결과가 나오기 전까지 그대로 둔다.
        const derived = statusFromSteps(spec?.steps ?? []);
        if (body.status === undefined && !(cur.status === "BLOCKED" && derived === "NOT_STARTED")) set("status", derived);
      }
      if (body.status !== undefined) set("status", body.status);
    }
    if (sets.length) {
      values.push(id);
      await client.query(`UPDATE ${table} SET ${sets.join(", ")} WHERE id = $${values.length}`, values);
    }
    if (kind === "requirement" && (body.parentRequirementIds !== undefined || body.parentRequirementId !== undefined)) {
      await setParents(client, projectId, id, body.parentRequirementIds ?? (body.parentRequirementId ? [body.parentRequirementId] : []));
    }
    if (kind === "requirement" && body.useCaseIds !== undefined) await setUseCases(client, projectId, id, body.useCaseIds);
    if (kind === "requirement" && body.allocatedUnitIds !== undefined) await setAllocations(client, projectId, id, body.allocatedUnitIds);
    // 담당 CSCI만 바꾸면 이전 CSCI의 CSC/CSU 할당은 맞지 않으므로 뺀다.
    else if (kind === "requirement" && (deviceId ?? null) !== (cur.device_id ?? null)) await dropForeignAllocations(client, projectId, id);
    const newId = body.id && body.id !== id ? body.id : id;
    if (newId !== id) await renameItem(client, kind, projectId, id, newId);
    const row = (await client.query(`SELECT ${columns} FROM ${table} WHERE id = $1`, [newId])).rows[0];
    if (kind === "requirement") {
      const parents = (await client.query(`SELECT parent_requirement_id AS p FROM requirement_parents WHERE requirement_id = $1 ORDER BY parent_requirement_id`, [newId])).rows.map((r: { p: string }) => r.p);
      const useCaseIds = (await client.query(`SELECT use_case_id AS u FROM requirement_use_cases WHERE requirement_id = $1`, [newId])).rows.map((r: { u: string }) => r.u);
      return { ...withMethods(row), parentRequirementIds: parents, useCaseIds, allocatedUnitIds: await loadAllocationsOf(client, newId) };
    }
    return kind === "test" ? withSpec(row) : row;
  });
}

traceabilityItemsRouter.patch("/projects/:projectId/requirements/:id", asyncHandler(async (req, res) => {
  const body = parseBody(RequirementUpdate, req.body);
  const updated = await updateItem("requirement", req.params.projectId, req.params.id, body, REQ_COLUMNS, { category: "category", description: "description", ...REQ_FIELDS });
  await refreshRequirementDocs(req.params.projectId);
  res.json(updated);
}));

traceabilityItemsRouter.delete("/projects/:projectId/requirements/:id", asyncHandler(async (req, res) => {
  await deleteEntity("requirement", req.params.projectId, req.params.id, req.query.confirm === "true");
  await refreshRequirementDocs(req.params.projectId);
  res.status(204).send();
}));

traceabilityItemsRouter.patch("/projects/:projectId/design-items/:id", asyncHandler(async (req, res) => {
  const body = parseBody(DesignItemUpdate, req.body);
  const updated = await updateItem("design", req.params.projectId, req.params.id, body, DESIGN_COLUMNS, { type: "type", category: "category", description: "description" });
  await refreshRequirementDocs(req.params.projectId);
  res.json(updated);
}));

traceabilityItemsRouter.delete("/projects/:projectId/design-items/:id", asyncHandler(async (req, res) => {
  await deleteEntity("design", req.params.projectId, req.params.id, req.query.confirm === "true");
  await refreshRequirementDocs(req.params.projectId);
  res.status(204).send();
}));

traceabilityItemsRouter.patch("/projects/:projectId/test-cases/:id", asyncHandler(async (req, res) => {
  const body = parseBody(TestCaseUpdate, req.body);
  const updated = await updateItem("test", req.params.projectId, req.params.id, body, TEST_COLUMNS, { category: "category", description: "description", ...TEST_FIELDS });
  await refreshRequirementDocs(req.params.projectId);
  res.json(updated);
}));

traceabilityItemsRouter.delete("/projects/:projectId/test-cases/:id", asyncHandler(async (req, res) => {
  await deleteEntity("test", req.params.projectId, req.params.id, req.query.confirm === "true");
  await refreshRequirementDocs(req.params.projectId);
  res.status(204).send();
}));
