import { QueryableClient } from "../db";
import { unprocessable } from "../http";

// 상위 요구사항(여러 개). 체계 요구사항을 SW 요구사항에 할당하는 관계이고, 한 요구사항이 여러 체계 요구사항에서 올 수 있다.
// 목록은 requirement_parents에 있고, requirement_items.parent_requirement_id는 첫 상위 요구사항으로 맞춰 둔다
// (예전 자료·프로젝트 이전 파일과의 호환, 가져올 때의 순서 정렬에 쓴다).

type Db = Pick<QueryableClient, "query">;
const MAX_PARENTS = 50;

/** 프로젝트의 요구사항별 상위 요구사항 목록 */
export async function loadParents(db: Db, projectId: string): Promise<Map<string, string[]>> {
  const rows = (
    await db.query(
      `SELECT rp.requirement_id AS r, rp.parent_requirement_id AS p FROM requirement_parents rp JOIN requirement_items ri ON ri.id = rp.requirement_id WHERE ri.project_id = $1 ORDER BY rp.parent_requirement_id`,
      [projectId]
    )
  ).rows as { r: string; p: string }[];
  const out = new Map<string, string[]>();
  for (const { r, p } of rows) (out.get(r) ?? out.set(r, []).get(r)!).push(p);
  return out;
}

/** 상위 요구사항 목록을 통째로 바꾼다. 모두 같은 프로젝트의 것이어야 하고 자기 자신은 안 된다. */
export async function setParents(db: Db, projectId: string, id: string, parentIds: string[]): Promise<void> {
  const list = [...new Set(parentIds.filter(Boolean))];
  if (list.length > MAX_PARENTS) throw unprocessable(`상위 요구사항은 ${MAX_PARENTS}개까지 둘 수 있습니다.`);
  for (const p of list) {
    if (p === id) throw unprocessable("상위 요구사항이 자기 자신일 수 없습니다.");
    const row = (await db.query(`SELECT project_id AS p FROM requirement_items WHERE id = $1`, [p])).rows[0] as { p: string } | undefined;
    if (!row || row.p !== projectId) throw unprocessable("상위 요구사항이 이 프로젝트의 것이 아닙니다.");
  }
  await db.query(`DELETE FROM requirement_parents WHERE requirement_id = $1`, [id]);
  for (const p of list) await db.query(`INSERT INTO requirement_parents (requirement_id, parent_requirement_id) VALUES ($1,$2)`, [id, p]);
  await db.query(`UPDATE requirement_items SET parent_requirement_id = $1 WHERE id = $2`, [list.slice().sort()[0] ?? null, id]);
}

/** 상위 요구사항을 더한다(이미 있으면 그대로). */
export async function addParents(db: Db, projectId: string, id: string, parentIds: string[]): Promise<void> {
  const cur = (await db.query(`SELECT parent_requirement_id AS p FROM requirement_parents WHERE requirement_id = $1`, [id])).rows.map((r: { p: string }) => r.p);
  await setParents(db, projectId, id, [...cur, ...parentIds]);
}

/** 목록 없이 옛 열에만 상위 요구사항이 있는 행(예전 자료·이전 파일)을 목록으로 옮긴다. */
export async function backfillParents(db: Db, projectId: string): Promise<void> {
  const rows = (
    await db.query(
      `SELECT ri.id, ri.parent_requirement_id AS p FROM requirement_items ri WHERE ri.project_id = $1 AND ri.parent_requirement_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM requirement_parents rp WHERE rp.requirement_id = ri.id AND rp.parent_requirement_id = ri.parent_requirement_id)`,
      [projectId]
    )
  ).rows as { id: string; p: string }[];
  for (const r of rows) await db.query(`INSERT INTO requirement_parents (requirement_id, parent_requirement_id) VALUES ($1,$2)`, [r.id, r.p]);
}
