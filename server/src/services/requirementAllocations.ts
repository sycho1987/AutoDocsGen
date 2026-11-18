import { QueryableClient } from "../db";
import { unprocessable } from "../http";
import { isSafeId } from "../schemas";
import { DEFAULT_CATEGORY } from "./identifiers";

// SW 요구사항의 설계 할당(CSC/CSU, 여러 개). PDR에서는 CSC까지, CDR에서는 CSU까지 할당한다.
// 새 표를 두지 않고 추적 연결(traceability_links: 요구사항 → 그 CSC/CSU의 구조 설계 식별자)로 기억한다.
// 그래서 SDD·SRS·STD의 추적성 표, 추적표 화면, 엑셀의 "설계 식별자"가 할당과 같은 자료를 본다.
// requirement_items.software_unit_id(담당 CSC/CSU)는 식별자 번호(백자리)를 정하는 "담당"이고 할당과는 별개다.

type Db = Pick<QueryableClient, "query">;
const MAX_UNITS = 200;

/** 요구사항별 할당된 CSC/CSU id(구조 설계 식별자를 거친 추적 연결에서). */
export async function loadAllocations(db: Db, projectId: string): Promise<Map<string, string[]>> {
  const rows = (
    await db.query(
      `SELECT DISTINCT tl.requirement_id AS r, di.software_unit_id AS u
         FROM traceability_links tl
         JOIN design_items di ON di.id = tl.design_id
         JOIN requirement_items ri ON ri.id = tl.requirement_id
        WHERE ri.project_id = $1 AND di.type = 'STRUCTURE' AND di.software_unit_id IS NOT NULL
        ORDER BY tl.requirement_id, di.software_unit_id`,
      [projectId]
    )
  ).rows as { r: string; u: string }[];
  const out = new Map<string, string[]>();
  for (const { r, u } of rows) (out.get(r) ?? out.set(r, []).get(r)!).push(u);
  return out;
}

type Unit = { id: string; deviceId: string; name: string; designIdentifier: string | null };

/** CSC/CSU의 구조 설계 식별자를 찾거나, 없으면 만들 식별자를 정한다(아직 쓰지 않는다 — 모두 검사한 뒤 쓴다). */
async function planDesignItem(db: Db, projectId: string, unit: Unit): Promise<{ id: string; create: boolean }> {
  const found = (await db.query(`SELECT id FROM design_items WHERE software_unit_id = $1 AND project_id = $2 AND type = 'STRUCTURE' ORDER BY id LIMIT 1`, [unit.id, projectId])).rows[0] as { id: string } | undefined;
  if (found) return { id: found.id, create: false };
  // 설계 식별자를 직접 적어 만든 구성 단위는 그 식별자로 설계 항목을 만든다. 식별자 규칙(idSchema)에 맞아야 한다.
  const id = unit.designIdentifier?.trim();
  if (!id) throw unprocessable(`'${unit.name}'에 설계 식별자가 없어 할당할 수 없습니다. 구성 화면에서 설계 식별자를 정하세요.`);
  if (!isSafeId(id) || id.length > 100) throw unprocessable(`'${unit.name}'의 설계 식별자에 쓸 수 없는 글자가 있어 할당할 수 없습니다. 구성 화면에서 설계 식별자를 고치세요.`);
  if ((await db.query(`SELECT 1 AS x FROM design_items WHERE id = $1`, [id])).rows[0]) throw unprocessable(`'${unit.name}'의 설계 식별자 ${id}을(를) 다른 설계 항목이 쓰고 있어 할당할 수 없습니다.`);
  return { id, create: true };
}

/**
 * 할당을 통째로 바꾼다. CSC/CSU는 그 요구사항의 담당 CSCI에 속해야 한다(체계 요구사항은 SW 요구사항에 할당하므로 여기서 다루지 않는다).
 * 할당을 빼면 그 연결을 지운다. 같은 연결 행에 시험도 적혀 있으면 행은 남기고 설계 식별자만 비운다.
 */
export async function setAllocations(db: Db, projectId: string, requirementId: string, unitIds: string[]): Promise<void> {
  const list = [...new Set(unitIds.filter(Boolean))];
  if (list.length > MAX_UNITS) throw unprocessable(`CSC/CSU는 ${MAX_UNITS}개까지 할당할 수 있습니다.`);
  const req = (await db.query(`SELECT device_id AS "deviceId" FROM requirement_items WHERE id = $1 AND project_id = $2`, [requirementId, projectId])).rows[0] as { deviceId: string | null } | undefined;
  if (!req) throw unprocessable("요구사항을 찾을 수 없습니다.");
  if (list.length && !req.deviceId) throw unprocessable("체계 요구사항(담당 CSCI 없음)은 CSC/CSU에 할당하지 않고 SW 요구사항에 할당합니다.");
  const units: Unit[] = [];
  for (const id of list) {
    const u = (await db.query(
      `SELECT su.id, su.device_id AS "deviceId", su.name, su.design_identifier AS "designIdentifier" FROM software_units su JOIN devices d ON d.id = su.device_id WHERE su.id = $1 AND d.project_id = $2`,
      [id, projectId]
    )).rows[0] as (typeof units)[number] | undefined;
    if (!u) throw unprocessable("할당할 CSC/CSU가 이 프로젝트의 것이 아닙니다.");
    if (u.deviceId !== req.deviceId) throw unprocessable(`'${u.name}'은(는) 이 요구사항의 담당 CSCI에 속하지 않습니다.`);
    units.push(u);
  }
  const current = (
    await db.query(
      `SELECT tl.id, tl.test_id AS "testId", di.software_unit_id AS "unitId"
         FROM traceability_links tl JOIN design_items di ON di.id = tl.design_id
        WHERE tl.requirement_id = $1 AND di.type = 'STRUCTURE' AND di.software_unit_id IS NOT NULL`,
      [requirementId]
    )
  ).rows as { id: string; testId: string | null; unitId: string }[];
  const wanted = new Set(list);
  // 새로 할당할 것의 설계 항목을 먼저 모두 정한다. 하나라도 안 되면 아무것도 쓰지 않는다(엑셀 올리기가 행을 건너뛸 때 일부만 저장되지 않게).
  const have = new Set(current.map((l) => l.unitId));
  const adds: { unit: Unit; design: { id: string; create: boolean } }[] = [];
  for (const u of units) if (!have.has(u.id)) adds.push({ unit: u, design: await planDesignItem(db, projectId, u) });
  if (new Set(adds.filter((a) => a.design.create).map((a) => a.design.id)).size !== adds.filter((a) => a.design.create).length) throw unprocessable("할당할 CSC/CSU의 설계 식별자가 서로 겹칩니다.");

  for (const l of current) {
    if (wanted.has(l.unitId)) continue;
    // 같은 행에 시험이 있으면 시험 연결은 남기고 설계와 구성 단위 칸만 비운다(요구사항의 담당으로 되돌린다).
    if (l.testId) await db.query(`UPDATE traceability_links SET design_id = NULL, software_unit_id = NULL, device_id = (SELECT device_id FROM requirement_items WHERE id = $2) WHERE id = $1`, [l.id, requirementId]);
    else await db.query(`DELETE FROM traceability_links WHERE id = $1`, [l.id]);
  }
  for (const { unit: u, design } of adds) {
    if (design.create) await db.query(`INSERT INTO design_items (id, project_id, type, description, category, device_id, software_unit_id) VALUES ($1,$2,'STRUCTURE',$3,$4,$5,$6)`, [design.id, projectId, u.name, DEFAULT_CATEGORY, u.deviceId, u.id]);
    await db.query(`INSERT INTO traceability_links (requirement_id, design_id, device_id, software_unit_id) VALUES ($1,$2,$3,$4)`, [requirementId, design.id, u.deviceId, u.id]);
  }
}

/** 할당을 더한다(이미 있으면 그대로). */
/** 담당 CSCI가 바뀐 요구사항에서 다른 CSCI의 CSC/CSU 할당을 뺀다(할당은 담당 CSCI의 구성 단위만). */
export async function dropForeignAllocations(db: Db, projectId: string, requirementId: string): Promise<void> {
  const dev = (await db.query(`SELECT device_id AS d FROM requirement_items WHERE id = $1`, [requirementId])).rows[0] as { d: string | null } | undefined;
  const cur = await loadAllocationsOf(db, requirementId);
  if (!cur.length) return;
  const keep = dev?.d ? ((await db.query(`SELECT id FROM software_units WHERE device_id = $1`, [dev.d])).rows as { id: string }[]).map((r) => r.id) : [];
  const next = cur.filter((u) => keep.includes(u));
  if (next.length !== cur.length) await setAllocations(db, projectId, requirementId, next);
}

export async function addAllocations(db: Db, projectId: string, requirementId: string, unitIds: string[]): Promise<void> {
  const cur = (await loadAllocationsOf(db, requirementId));
  await setAllocations(db, projectId, requirementId, [...cur, ...unitIds]);
}

export async function loadAllocationsOf(db: Db, requirementId: string): Promise<string[]> {
  return (
    await db.query(
      `SELECT DISTINCT di.software_unit_id AS u FROM traceability_links tl JOIN design_items di ON di.id = tl.design_id
        WHERE tl.requirement_id = $1 AND di.type = 'STRUCTURE' AND di.software_unit_id IS NOT NULL ORDER BY di.software_unit_id`,
      [requirementId]
    )
  ).rows.map((r: { u: string }) => r.u);
}
