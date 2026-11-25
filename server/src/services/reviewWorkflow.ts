import { pool } from "../db";
import { conflict, withTransaction } from "../http";

// 프로토타입 단계라 검토의뢰/관련기관검토/검토회의/결과반영 등 여러 단계를 거치는 실제 검토 절차는 아직 반영하지 않고,
// "작성 -> 승인"만 다룬다. DB의 review_state ENUM에는 향후 다단계 검토를 다시 도입할 때를 대비해 이전 값들이
// 남아있지만(마이그레이션 부담 대비 보존), 애플리케이션 로직은 이 두 상태만 사용한다.
// 승인된 버전을 고치고 싶으면 그 버전을 그대로 두고 새 버전(Ver 1.x+1)을 만들어 처음부터 DRAFTING으로 다시 시작한다.
export const REVIEW_STATES = ["DRAFTING", "APPROVED"] as const;

const ALLOWED_TRANSITIONS: Record<string, string[]> = {
  DRAFTING: ["APPROVED"],
  APPROVED: [],
};

// 변경요청(CR)의 상태는 services/changeRequests.ts가 따로 관리한다(예전 CR 기록은 읽지 않는다).
export type WorkflowEntity = "DOCUMENT_VERSION";

const STATE_COLUMNS = `id, entity_type AS "entityType", entity_id AS "entityId", state,
  transitioned_by AS "transitionedBy", transitioned_at AS "transitionedAt", comment`;

export interface WorkflowState {
  id: string;
  entityType: string;
  entityId: string;
  state: string;
  transitionedBy: string | null;
  transitionedAt: string;
  comment: string | null;
}

export async function latestState(entityType: WorkflowEntity, entityId: string): Promise<WorkflowState | undefined> {
  const { rows } = await pool.query(
    `SELECT ${STATE_COLUMNS} FROM review_workflow_states WHERE entity_type = $1 AND entity_id = $2
     ORDER BY transitioned_at DESC LIMIT 1`,
    [entityType, entityId]
  );
  return rows[0];
}

/** 상태를 전이한다. 문서 버전이 승인되면 버전과 문서의 상태도 함께 APPROVED로 바꾼다(한 트랜잭션). */
export async function applyTransition(
  entityType: WorkflowEntity,
  entityId: string,
  toState: string,
  comment: string | undefined,
  transitionedBy: string | undefined
): Promise<WorkflowState> {
  const currentState = (await latestState(entityType, entityId))?.state ?? "DRAFTING";
  const allowed = ALLOWED_TRANSITIONS[currentState] ?? [];
  if (!allowed.includes(toState)) {
    throw conflict(`${currentState} 상태에서 ${toState}로 전이할 수 없습니다. 허용: ${allowed.join(", ") || "(없음)"}`);
  }

  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO review_workflow_states (entity_type, entity_id, state, transitioned_by, comment)
       VALUES ($1,$2,$3,$4,$5) RETURNING ${STATE_COLUMNS}`,
      [entityType, entityId, toState, transitionedBy ?? null, comment ?? null]
    );

    if (entityType === "DOCUMENT_VERSION" && toState === "APPROVED") {
      await client.query(`UPDATE document_versions SET status = 'APPROVED', updated_at = now() WHERE id = $1`, [entityId]);
      await client.query(
        `UPDATE project_documents SET status = 'APPROVED', updated_at = now()
         WHERE id = (SELECT project_document_id FROM document_versions WHERE id = $1)`,
        [entityId]
      );
    }
    return rows[0];
  });
}
