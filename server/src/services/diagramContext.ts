import { pool } from "../db";
import { LlmContext } from "./diagramLlm";

/**
 * 도식 초안에 자동으로 넣어 줄 이름·식별자: 블록이 속한 프로젝트의 CSCI/장비, CSC, CSU 이름과 설계 식별자.
 * 사용자가 이름을 다시 입력하지 않아도 되고, LLM이 없는 이름을 지어내지 않도록 쓸 수 있는 이름을 알려 준다.
 * 블록이 없으면 null.
 */
export async function loadDiagramContext(blockId: string): Promise<LlmContext | null> {
  const project = await pool.query(
    `SELECT p.id, p.name
     FROM content_blocks cb
     LEFT JOIN document_sections ds ON ds.id = cb.owner_section_id
     LEFT JOIN project_documents pd ON pd.id = ds.project_document_id
     JOIN projects p ON p.id = COALESCE(cb.owner_project_id, pd.project_id)
     WHERE cb.id = $1`,
    [blockId]
  );
  const row = project.rows[0] as { id: string; name: string } | undefined;
  if (!row) return null;
  const devices = await pool.query(`SELECT name FROM devices WHERE project_id = $1 ORDER BY created_at, name LIMIT 30`, [row.id]);
  const units = await pool.query(
    `SELECT u.name, u.design_identifier AS "designIdentifier"
     FROM software_units u JOIN devices d ON d.id = u.device_id
     WHERE d.project_id = $1 ORDER BY u.level, u.order_index LIMIT 60`,
    [row.id]
  );
  const names = [
    ...devices.rows.map((d: { name: string }) => d.name),
    ...units.rows.flatMap((u: { name: string; designIdentifier: string | null }) => [u.name, ...(u.designIdentifier ? [u.designIdentifier] : [])]),
  ];
  return { projectName: row.name, names: [...new Set(names.filter(Boolean))] };
}
