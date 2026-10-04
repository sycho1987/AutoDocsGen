import { pool } from "../db";
import { conflict } from "../http";

export async function isSectionSnapshotted(sectionId: string): Promise<boolean> {
  const { rowCount } = await pool.query(`SELECT 1 FROM document_version_snapshots WHERE section_id = $1 LIMIT 1`, [
    sectionId,
  ]);
  return !!rowCount && rowCount > 0;
}

export const SNAPSHOTTED_MESSAGE = "이미 확정된 버전에 포함된 절은 수정·삭제할 수 없습니다. 새 절을 추가해 이어서 작성하세요.";

// "1 개요"처럼 그 자체는 내용이 없고(작성 가이드·샘플 모두 없음) 하위 절(1.1, 1.2 ...)을 묶기만 하는
// 구분용 절은 표준 목차의 필수 골격이라 수정·삭제를 막는다. 템플릿 기반이 아닌 절(사용자가 직접
// 추가한 절)이나, 내용이 실제로 채워지는 절(가이드/샘플이 있는 절)은 잠기지 않는다.
async function isSectionLocked(sectionId: string): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT (st.guidance IS NULL AND st.sample_content IS NULL) AS "templateEmpty"
     FROM document_sections ds
     LEFT JOIN section_templates st ON st.id = ds.template_section_id
     WHERE ds.id = $1`,
    [sectionId]
  );
  if (!rows[0] || !rows[0].templateEmpty) return false;
  const children = await pool.query(`SELECT 1 FROM document_sections WHERE parent_section_id = $1 LIMIT 1`, [
    sectionId,
  ]);
  return (children.rowCount ?? 0) > 0;
}

const LOCKED_MESSAGE = "이 절은 하위 절을 묶는 표준 목차 구분용 절이라 수정·삭제할 수 없습니다.";

// 절 수정·삭제 전에 호출한다. 확정(스냅샷)된 절이거나 표준 목차 구분용 절이면 409로 거부한다.
export async function assertSectionEditable(sectionId: string): Promise<void> {
  if (await isSectionSnapshotted(sectionId)) throw conflict(SNAPSHOTTED_MESSAGE);
  if (await isSectionLocked(sectionId)) throw conflict(LOCKED_MESSAGE);
}
