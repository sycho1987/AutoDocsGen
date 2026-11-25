import { QueryableClient } from "../db";
import { conflict, notFound, unprocessable } from "../http";
import { isBaselined } from "./configBaselines";
import { loadProjectControl } from "./programType";

type Queryable = Pick<QueryableClient, "query">;

// 변경요청(형상통제): 「무기체계 소프트웨어 개발 및 관리 매뉴얼」(개정안) 3장 Ⅰ.3.다, 부록 9.
// 상태는 하나의 흐름이다.
//   요청(REQUESTED) → 사전검토(UNDER_REVIEW) → 승인(APPROVED)·조건부 승인(CONDITIONAL)·기각(REJECTED) → 반영(REFLECTED)
//   사전검토에서 보완을 요구하면 요청으로 되돌린다(3.다.라). 승인·조건부·기각은 심의 결정(POST decisions)으로만 정한다.
//   반영은 사람이 누르지 않는다: 변경사항 세부내역의 대상 문서가 모두 이 변경요청을 근거로 든 새 버전으로 확정되면 자동으로 바뀐다.
// 엄격 프로젝트(services/programType.ts)에서 형상 기준선에 든 문서의 새 버전은 그 문서를 대상으로 하는 승인된 변경요청을 근거로 들어야 한다.

export const CR_STATUS_LABEL: Record<string, string> = {
  REQUESTED: "요청",
  UNDER_REVIEW: "사전검토",
  APPROVED: "승인",
  CONDITIONAL: "조건부 승인",
  REJECTED: "기각",
  REFLECTED: "반영",
};

/** 사람이 직접 바꾸는 상태 전이(심의 결정·반영 제외). 보완 요구(사전검토 → 요청)는 사유가 필요하다. */
export const MANUAL_TRANSITIONS: Record<string, readonly string[]> = {
  REQUESTED: ["UNDER_REVIEW"],
  UNDER_REVIEW: ["REQUESTED"],
};

/** 문서 버전의 근거로 들 수 있는 상태 */
export const CITABLE_STATUSES = ["APPROVED", "CONDITIONAL", "REFLECTED"] as const;
/** 내용(세부내역·영향 분석)을 고칠 수 있는 상태: 결정 전까지 */
export const EDITABLE_STATUSES = ["REQUESTED", "UNDER_REVIEW"] as const;

export async function recordEvent(db: Queryable, crNo: string, from: string | null, to: string, comment: string | null, actorId: string | null) {
  await db.query(`INSERT INTO change_request_events (cr_no, from_status, to_status, comment, actor_id) VALUES ($1,$2,$3,$4,$5)`, [crNo, from, to, comment, actorId]);
}

export async function crStatus(db: Queryable, crNo: string): Promise<string> {
  const row = (await db.query(`SELECT status FROM configuration_change_requests WHERE cr_no = $1`, [crNo])).rows[0];
  if (!row) throw notFound("변경요청을 찾을 수 없습니다.");
  return row.status as string;
}

/** 결정 전에만 내용을 고칠 수 있다. */
export async function assertEditable(db: Queryable, crNo: string) {
  const status = await crStatus(db, crNo);
  if (!(EDITABLE_STATUSES as readonly string[]).includes(status)) {
    throw conflict(`${CR_STATUS_LABEL[status] ?? status} 상태의 변경요청은 고칠 수 없습니다(결정 전까지만).`);
  }
}

/** 사람이 바꾸는 상태 전이(사전검토 시작·보완 요구). */
export async function transition(db: Queryable, crNo: string, toStatus: string, comment: string | undefined, actorId: string | null) {
  const from = await crStatus(db, crNo);
  if (!(MANUAL_TRANSITIONS[from] ?? []).includes(toStatus)) {
    throw conflict(`${CR_STATUS_LABEL[from] ?? from} 상태에서 ${CR_STATUS_LABEL[toStatus] ?? toStatus}(으)로 바꿀 수 없습니다.`);
  }
  if (from === "UNDER_REVIEW" && toStatus === "REQUESTED" && !comment?.trim()) throw unprocessable("보완을 요구하려면 사유를 적으세요.");
  await db.query(`UPDATE configuration_change_requests SET status = $1, updated_at = now() WHERE cr_no = $2`, [toStatus, crNo]);
  await recordEvent(db, crNo, from, toStatus, comment?.trim() || null, actorId);
}

/** 다음 요청번호: CR-YYYY-MMDD-NNN(부록 9 별지1 작성요령 ②). 번호는 서버 전체에서 유일하다. */
export async function nextCrNo(db: Queryable): Promise<string> {
  const d = new Date();
  const prefix = `CR-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}-`;
  const { rows } = await db.query(`SELECT cr_no FROM configuration_change_requests WHERE cr_no LIKE $1`, [`${prefix}%`]);
  const max = rows.reduce((m, r) => Math.max(m, Number(/-(\d+)$/.exec(String(r.cr_no))?.[1] ?? 0)), 0);
  return `${prefix}${String(max + 1).padStart(3, "0")}`;
}

/**
 * 반영 확인: 승인·조건부 승인 상태의 변경요청 가운데, 세부내역의 대상 문서가 모두 이 변경요청을 근거로 든 버전으로 확정된 것을 '반영'으로 바꾼다.
 * 세부내역이 없으면 근거로 든 버전이 하나라도 있으면 반영이다.
 */
export async function refreshReflected(db: Queryable, crNos: string[], actorId: string | null) {
  for (const crNo of [...new Set(crNos)]) {
    const status = (await db.query(`SELECT status FROM configuration_change_requests WHERE cr_no = $1`, [crNo])).rows[0]?.status;
    if (status !== "APPROVED" && status !== "CONDITIONAL") continue;
    const targets = (await db.query(`SELECT DISTINCT target_document_id AS id FROM change_detail_items WHERE cr_no = $1`, [crNo])).rows.map((r) => String(r.id));
    const done = new Set(
      (
        await db.query(
          `SELECT DISTINCT dv.project_document_id AS id FROM document_version_change_requests l JOIN document_versions dv ON dv.id = l.document_version_id WHERE l.cr_no = $1`,
          [crNo]
        )
      ).rows.map((r) => String(r.id))
    );
    const reflected = targets.length > 0 ? targets.every((t) => done.has(t)) : done.size > 0;
    if (!reflected) continue;
    await db.query(`UPDATE configuration_change_requests SET status = 'REFLECTED', updated_at = now() WHERE cr_no = $1`, [crNo]);
    await recordEvent(db, crNo, status, "REFLECTED", "대상 문서가 모두 새 버전으로 확정됨", actorId);
  }
}

export interface ChangeControl {
  controlLevel: "STRICT" | "FLEXIBLE";
  /** 문서의 어떤 버전이 형상 기준선에 들어 있다 */
  baselined: boolean;
  /** 새 버전을 확정하려면 이 문서를 대상으로 하는 승인된 변경요청이 필요하다(엄격 + 기준선) */
  required: boolean;
  /** 근거로 고를 수 있는 변경요청(승인·조건부·반영). targetsDocument는 세부내역에 이 문서가 있는지 */
  candidates: { crNo: string; title: string; status: string; targetsDocument: boolean }[];
}

/** 문서의 새 버전에 대한 형상통제 상태(편집기의 버전 확정 화면용). */
export async function changeControlFor(db: Queryable, documentId: string): Promise<ChangeControl> {
  const doc = (await db.query(`SELECT project_id AS "projectId" FROM project_documents WHERE id = $1`, [documentId])).rows[0];
  if (!doc) throw notFound();
  const { controlLevel } = await loadProjectControl(db, doc.projectId);
  const baselined = await isBaselined(db, documentId);
  const candidates = (
    await db.query(
      `SELECT cr.cr_no AS "crNo", cr.title, cr.status,
              EXISTS (SELECT 1 FROM change_detail_items ci WHERE ci.cr_no = cr.cr_no AND ci.target_document_id = $2) AS "targetsDocument"
         FROM configuration_change_requests cr
        WHERE cr.project_id = $1 AND cr.status = ANY($3)
        ORDER BY cr.created_at DESC`,
      [doc.projectId, documentId, CITABLE_STATUSES]
    )
  ).rows.map((r) => ({ ...r, targetsDocument: Boolean(r.targetsDocument) }));
  return { controlLevel, baselined, required: controlLevel === "STRICT" && baselined, candidates };
}

/** 새 버전이 근거로 드는 변경요청을 검사한다(같은 프로젝트, 승인된 상태). 엄격 + 기준선 문서면 이 문서를 대상으로 하는 것이 하나 이상 필요하다. */
export async function validateVersionChangeRequests(db: Queryable, documentId: string, crNos: string[]) {
  const control = await changeControlFor(db, documentId);
  const byNo = new Map(control.candidates.map((c) => [c.crNo, c]));
  for (const crNo of crNos) {
    if (!byNo.has(crNo)) throw unprocessable(`${crNo}는 이 프로젝트의 승인된 변경요청이 아닙니다(승인·조건부 승인·반영 상태만 근거로 들 수 있습니다).`);
  }
  if (control.required && !crNos.some((n) => byNo.get(n)!.targetsDocument)) {
    throw conflict("형상 기준선에 든 문서입니다. 새 버전을 확정하려면 변경사항 세부내역에 이 문서가 있는 승인된 변경요청을 근거로 고르세요(엄격 프로젝트).");
  }
}
