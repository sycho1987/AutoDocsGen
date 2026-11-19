import { DEFAULT_CATEGORY, nextUnitDesignId } from "./identifiers";

type Db = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };

export const UNIT_COLUMNS = `id, device_id AS "deviceId", parent_unit_id AS "parentUnitId", level, name, design_identifier AS "designIdentifier", order_index AS "orderIndex"`;

/**
 * CSC/CSU 한 건을 만든다. 설계식별자를 주지 않으면 식별자 규칙대로 부여하고(CSC = k00, CSU = k00+j) 같은 식별자의 설계 항목(구조)도 만든다.
 * 생성 뒤 구조도·SDD 목차 갱신(`refreshStructureBlocks`)은 호출한 쪽이 한 번만 한다.
 */
export async function createUnit(
  db: Db,
  projectId: string,
  deviceId: string,
  input: { level: "CSC" | "CSU"; name: string; parentUnitId?: string | null; designIdentifier?: string }
): Promise<Record<string, unknown>> {
  const auto = input.designIdentifier === undefined || input.designIdentifier.trim() === "";
  const assigned = auto ? await nextUnitDesignId(db as never, projectId, { deviceId, level: input.level, parentUnitId: input.parentUnitId ?? null }) : input.designIdentifier!.trim();
  const { rows } = await db.query(
    `INSERT INTO software_units (device_id, parent_unit_id, level, name, design_identifier)
     VALUES ($1,$2,$3,$4,$5) RETURNING ${UNIT_COLUMNS}`,
    [deviceId, input.parentUnitId ?? null, input.level, input.name, assigned]
  );
  if (auto) {
    await db.query(`INSERT INTO design_items (id, project_id, type, description, category, device_id, software_unit_id) VALUES ($1,$2,'STRUCTURE',$3,$4,$5,$6)`, [assigned, projectId, input.name, DEFAULT_CATEGORY, deviceId, rows[0].id]);
  }
  return rows[0];
}
