import { QueryableClient } from "../db";
import { conflict, unprocessable } from "../http";
import { ControlLevel, effectiveDocRule, loadProjectControl } from "./programType";
import { DEFAULT_MANUAL_VERSION, docTypesOf, ManualVersion, manualVersionOf } from "./manualVersions";

type Queryable = Pick<QueryableClient, "query">;

export interface DocTypeRule {
  code: string;
  nameKr: string;
  defaultTarget: boolean;
  standardizationRequired: boolean;
  mergeableInto: string | null;
  displayOrder: number;
}

/** 문서 종류 규칙(적용 규정별, services/manualVersions.ts). level을 주면 그 수준에 맞게 바꾼 규칙(유연이면 SRS·SDD·통합시험 문서만 필수, programType.ts). */
export function loadDocTypeRules(level: ControlLevel = "STRICT", version: ManualVersion = DEFAULT_MANUAL_VERSION): Map<string, DocTypeRule> {
  return new Map(docTypesOf(version).map((r) => [r.code, effectiveDocRule<DocTypeRule>({ ...r }, level, version)]));
}

export interface TailoringInput {
  documentTypeCode: string;
  status: string;
  tailoringNote?: string;
  tailoringSubstitute?: string;
  mergedIntoDocumentTypeCode?: string;
}

const isBlank = (s?: string | null) => !s || !s.trim();

/**
 * 산출물 선택(테일러링) 요청이 매뉴얼 5. 테일러링 지침에 맞는지 검사한다. 새로 "제외"로 바뀌는 항목만 검사하므로,
 * 규칙이 생기기 전에 이미 제외되어 있던 문서는 그대로 두고 다른 항목을 저장할 수 있다(그 문서는 점검에서 경고한다).
 *  - 필수 규격화 대상(유연이면 필수 문서)은 규정상 표시이고 뺄 수 있다(사용자 결정). 기본 작성 대상이므로 빼거나 다른 문서에 포함할 때 사유가 필요하다.
 *  - 다른 문서에 포함하는 것은 mergeable_into 문서(IDD·DBDD→SDD, SVD·SIG→SPS)에만, 그 문서가 작성 대상일 때만 된다.
 * 유연 프로젝트는 SRS·SDD·통합시험 문서만 기본 작성 대상이고, 나머지는 사유 없이 뺄 수 있다(programType.ts).
 */
export async function validateTailoring(db: Queryable, projectId: string, items: TailoringInput[]): Promise<void> {
  const { controlLevel } = await loadProjectControl(db, projectId);
  const rules = loadDocTypeRules(controlLevel, await manualVersionOf(db, projectId));
  const current = new Map<string, string>(
    (
      await db.query(
        `SELECT document_type_code AS code, status FROM project_documents WHERE project_id = $1 AND device_id IS NULL`,
        [projectId]
      )
    ).rows.map((r) => [r.code as string, r.status as string])
  );
  const requested = new Map(items.map((i) => [i.documentTypeCode, i.status]));

  for (const item of items) {
    const rule = rules.get(item.documentTypeCode);
    if (!rule) throw unprocessable(`이 프로젝트의 적용 규정에 없는 문서 종류입니다: ${item.documentTypeCode}`);
    const merged = item.mergedIntoDocumentTypeCode;

    if (merged && merged !== rule.mergeableInto) {
      throw unprocessable(`${rule.nameKr}(${rule.code})는 ${merged}에 포함할 수 없습니다.`);
    }
    if (item.status !== "TAILORED_OUT" || current.get(item.documentTypeCode) === "TAILORED_OUT") continue;

    // 필수 규격화 대상(유연이면 필수 문서)은 규정상 표시이고, 작성 여부는 사용자가 정한다(2026-12-03 사용자 결정).
    // 다른 문서에 포함할 때만 그 문서가 작성 대상이어야 한다.
    if (merged) {
      const targetStatus = requested.get(merged) ?? current.get(merged);
      if (!targetStatus || targetStatus === "TAILORED_OUT") {
        throw conflict(`${rule.code}를 ${merged}에 포함하려면 ${merged}가 작성 대상이어야 합니다.`);
      }
    }
    if (rule.defaultTarget && isBlank(item.tailoringNote)) {
      throw unprocessable(`${rule.standardizationRequired ? (controlLevel === "FLEXIBLE" ? "필수 문서" : "필수 규격화 대상") : "기본 작성 대상"}인 ${rule.nameKr}(${rule.code})를 ${merged ? "다른 문서에 포함" : "제외"}하려면 사유가 필요합니다.`);
    }
  }
}

export interface TailoringSummaryRow {
  code: string;
  nameKr: string;
  category: "필수 규격화 대상" | "필수" | "기본 작성" | "선택";
  applied: string;
  reason: string;
}

/** 프로젝트 공통 산출물의 테일러링 결과 표(SDP에 포함하고 CDRL에 반영해야 하는 내용). 유연 프로젝트는 SRS·SDD·STD만 "필수"다. */
export async function tailoringSummary(db: Queryable, projectId: string): Promise<TailoringSummaryRow[]> {
  const { controlLevel } = await loadProjectControl(db, projectId);
  const version = await manualVersionOf(db, projectId);
  const docs = new Map(
    (
      await db.query(
        `SELECT pd.document_type_code AS code, pd.status, pd.tailoring_note AS "note", pd.tailoring_substitute AS "substitute", mt.document_type_code AS "mergedInto"
         FROM project_documents pd LEFT JOIN project_documents mt ON mt.id = pd.merged_into_document_id
         WHERE pd.project_id = $1 AND pd.device_id IS NULL`,
        [projectId]
      )
    ).rows.map((d) => [d.code as string, d as { status: string | null; note: string | null; substitute: string | null; mergedInto: string | null }])
  );
  return docTypesOf(version).map((meta) => {
    const r = { ...effectiveDocRule({ ...meta }, controlLevel, version), status: null, note: null, substitute: null, mergedInto: null, ...docs.get(meta.code) };
    const category = r.standardizationRequired ? (controlLevel === "FLEXIBLE" ? "필수" : "필수 규격화 대상") : r.defaultTarget ? "기본 작성" : "선택";
    const excluded = !r.status || r.status === "TAILORED_OUT";
    const applied = excluded ? (r.mergedInto ? `${r.mergedInto}에 포함` : "제외") : "작성";
    const reason = [r.note, r.substitute ? `대체: ${r.substitute}` : ""].filter(Boolean).join(" / ");
    return { code: r.code, nameKr: r.nameKr, category, applied, reason };
  });
}
