import { pool } from "../db";
import { checkIdentifiers } from "./identifiers";
import { notFound } from "../http";
import { loadProjectControl } from "./programType";
import { loadDocTypeRules } from "./tailoring";
import { manualVersionOf } from "./manualVersions";

// 문서(또는 확정 버전)가 작성 규칙을 지키는지 점검한다.
//  - ERROR   : 엄격하게 적용되는 규칙 위반(고쳐야 할 것). 승인 절차가 없으므로 막지는 않고 알려 준다.
//  - WARNING : 유연하게 적용되는 항목. 알려 주기만 한다.
//  - INFO    : 참고(제외한 절, 필수 절의 '해당없음' 표시 등).
export type CheckSeverity = "ERROR" | "WARNING" | "INFO";

export interface CheckFinding {
  severity: CheckSeverity;
  code: string;
  message: string;
  /** 해당 절로 이동할 수 있도록 장절번호를 함께 준다. */
  chapterNo?: string;
}

export interface CheckResult {
  mode: "VERSION" | "LIVE";
  findings: CheckFinding[];
  summary: { errors: number; warnings: number; infos: number };
}

// 추적성을 확인해야 하는 문서(요구사항 ↔ 설계 ↔ 시험이 문서에 반영되는 종류)
const TRACEABILITY_DOCS = new Set(["SRS", "SDD", "IDD", "DBDD", "STP", "STD", "STR"]);
export const PROJECT_PLACEHOLDER = /\[(체계명|모델번호|장비약어|버전번호)\]/;
export const SAMPLE_PLACEHOLDER = /〔[^〕]{1,30}〕/g;

const isBlank = (s?: string | null) => !s || !s.trim();

export function allStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => allStrings(v, out));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => allStrings(v, out));
  return out;
}

/** 블록 내용이 실제로 채워져 있는지(빈 텍스트/빈 표는 아님). */
function hasContent(payload: Record<string, unknown>): boolean {
  if (typeof payload.markdown === "string") return payload.markdown.trim().length > 0;
  if (Array.isArray(payload.rows)) return payload.rows.length > 0 || (Array.isArray(payload.columns) && payload.columns.length > 0);
  if (typeof payload.assetUrl === "string") return true;
  if (typeof payload.mermaidSource === "string") return payload.mermaidSource.trim().length > 0;
  return allStrings(payload).some((s) => s.trim());
}

/** 표·그림은 번호와 제목(캡션)이 있어야 한다(별첨1-2). */
function missingCaption(payload: Record<string, unknown>): "표" | "그림" | null {
  const noCaption = isBlank(typeof payload.caption === "string" ? payload.caption : null);
  if (!noCaption) return null;
  if (Array.isArray(payload.rows)) return "표";
  if (typeof payload.assetUrl === "string" || typeof payload.mermaidSource === "string") return "그림";
  return null;
}

/** 프로젝트에서 설계·시험 어느 것과도 연결되지 않은 요구사항 수(추적표의 '커버리지 갭'과 같은 정의). */
export async function countCoverageGaps(projectId: string): Promise<number> {
  const { rows } = await pool.query(
    `SELECT count(*) AS n FROM requirement_items r
     WHERE r.project_id = $1 AND NOT EXISTS (
       SELECT 1 FROM traceability_links tl WHERE tl.requirement_id = r.id AND (tl.design_id IS NOT NULL OR tl.test_id IS NOT NULL))`,
    [projectId]
  );
  return Number(rows[0].n);
}

export async function runDocumentChecks(input: { documentId: string; versionId?: string }): Promise<CheckResult> {
  const { documentId, versionId } = input;
  const findings: CheckFinding[] = [];
  const add = (severity: CheckSeverity, code: string, message: string, chapterNo?: string) =>
    findings.push({ severity, code, message, chapterNo });

  const doc = (
    await pool.query(
      `SELECT pd.id, pd.project_id AS "projectId", pd.document_type_code AS "code", pd.status, pd.device_id AS "deviceId",
              p.managing_org AS "managingOrg", p.model_no AS "modelNo", p.device_abbr AS "deviceAbbr", p.system_version AS "systemVersion"
       FROM project_documents pd JOIN projects p ON p.id = pd.project_id WHERE pd.id = $1`,
      [documentId]
    )
  ).rows[0];
  if (!doc) throw notFound();

  // ---- 프로젝트 정보 (표지·1.1 적용범위 표에 쓰인다) ----
  if (isBlank(doc.managingOrg)) add("ERROR", "COVER_ORG_MISSING", "표지에 표시되는 작성관리기관명이 비어 있습니다(프로젝트 정보에서 입력).");
  const missingInfo = [
    ["모델번호", doc.modelNo],
    ["장비약어", doc.deviceAbbr],
    ["체계/장비 버전번호", doc.systemVersion],
  ].filter(([, v]) => isBlank(v as string | null));
  if (missingInfo.length > 0) {
    add("WARNING", "PROJECT_INFO_MISSING", `프로젝트 정보가 비어 있습니다: ${missingInfo.map(([n]) => n).join(", ")} (표지와 1.1 적용범위 표에 쓰입니다).`);
  }

  // ---- 절 구조와 내용 ----
  const sections = (
    await pool.query(
      `SELECT ds.id, ds.chapter_no AS "chapterNo", COALESCE(ds.title_override, ds.title) AS title,
              ds.parent_section_id AS "parentSectionId", ds.template_section_id AS "templateSectionId", ds.generated_kind AS "generatedKind",
              st.requirement_level AS level, (st.guidance IS NULL AND st.sample_content IS NULL) AS "templateEmpty", st.content_lock AS "contentLock"
       FROM document_sections ds LEFT JOIN section_templates st ON st.id = ds.template_section_id
       WHERE ds.project_document_id = $1 ORDER BY chapter_sort_key(ds.chapter_no)`,
      [documentId]
    )
  ).rows;
  const parentIds = new Set(sections.map((s) => s.parentSectionId).filter(Boolean));
  // 자료에서 만든 하위 절(SRS 2.2.n, SDD 3.2.2.x 등)이 내용을 대신하는 상위 절. 양식 예시는 그 하위 절이 생길 때 지워진다.
  const generatedParents = new Set(sections.filter((s) => s.generatedKind).map((s) => s.parentSectionId).filter(Boolean));

  const contentRows = (
    versionId
      ? await pool.query(
          `SELECT dvs.section_id AS "sectionId", cbr.payload
           FROM document_version_snapshots dvs JOIN content_block_revisions cbr ON cbr.id = dvs.block_revision_id
           WHERE dvs.document_version_id = $1`,
          [versionId]
        )
      : await pool.query(
          `SELECT ds.id AS "sectionId",
                  (SELECT payload FROM content_block_revisions r WHERE r.block_id = cb.id ORDER BY r.revision_no DESC LIMIT 1) AS payload
           FROM document_sections ds
           JOIN section_block_bindings sbb ON sbb.section_id = ds.id
           JOIN content_blocks cb ON cb.id = sbb.block_id
           WHERE ds.project_document_id = $1`,
          [documentId]
        )
  ).rows as { sectionId: string; payload: Record<string, unknown> | null }[];
  const payloadsBySection = new Map<string, Record<string, unknown>[]>();
  for (const r of contentRows) {
    if (!r.payload) continue;
    const list = payloadsBySection.get(r.sectionId) ?? [];
    list.push(r.payload);
    payloadsBySection.set(r.sectionId, list);
  }

  const records = (
    await pool.query(
      `SELECT r.chapter_no AS "chapterNo", r.title, r.action, r.reason, st.rule_note AS "ruleNote"
       FROM section_tailoring_records r LEFT JOIN section_templates st ON st.id = r.template_section_id
       WHERE r.project_document_id = $1`,
      [documentId]
    )
  ).rows;
  const naSet = new Set(records.filter((r) => r.action === "NOT_APPLICABLE").map((r) => r.chapterNo));

  for (const s of sections) {
    const payloads = payloadsBySection.get(s.id) ?? [];
    // 구분용 절: 하위 절만 묶는 절(안내·예시가 없거나 내용 제한이 구분용이라 내용을 넣을 수 없는 것), 자료에서 만든 하위 절이 내용을 대신하는 절
    const isDivider = ((Boolean(s.templateEmpty) || s.contentLock === "NO_CONTENT") && Boolean(s.templateSectionId) && parentIds.has(s.id)) || generatedParents.has(s.id);

    if (s.level === "REQUIRED" && !isDivider && !naSet.has(s.chapterNo) && !payloads.some(hasContent)) {
      add("ERROR", "REQUIRED_SECTION_EMPTY", `필수 절 ${s.chapterNo} ${s.title}에 내용이 없습니다(작성하거나 사유를 남겨 '해당없음'으로 표시).`, s.chapterNo);
    }
    let placeholders = 0;
    let projectToken = false;
    for (const p of payloads) {
      const strings = allStrings(p);
      projectToken ||= strings.some((str) => PROJECT_PLACEHOLDER.test(str));
      placeholders += strings.reduce((n, str) => n + (str.match(SAMPLE_PLACEHOLDER)?.length ?? 0), 0);
      const kind = missingCaption(p);
      const ai = (p as { ai?: { reviewed?: boolean } }).ai;
      if (ai && ai.reviewed !== true) add("WARNING", "AI_DRAFT_UNREVIEWED", `${s.chapterNo} ${s.title}: AI가 만든 도식 초안을 사람이 확인하지 않았습니다(내용을 확인한 뒤 '확인했습니다'를 표시하고 저장).`, s.chapterNo);
      if (kind) add("WARNING", "CAPTION_MISSING", `${s.chapterNo} ${s.title}: ${kind}에 번호·제목(캡션)이 없습니다.`, s.chapterNo);
    }
    if (projectToken) add("WARNING", "PROJECT_TOKEN_LEFT", `${s.chapterNo} ${s.title}: 프로젝트 정보 자리표시자([모델번호] 등)가 남아 있습니다.`, s.chapterNo);
    if (placeholders > 0) add("WARNING", "SAMPLE_PLACEHOLDER_LEFT", `${s.chapterNo} ${s.title}: 예시 자리표시자(〔…〕)가 ${placeholders}곳 남아 있습니다.`, s.chapterNo);
  }

  // ---- 테일러링 기록 ----
  for (const r of records) {
    if (r.action === "NOT_APPLICABLE") {
      const s = sections.find((x) => x.chapterNo === r.chapterNo);
      if (s?.level === "REQUIRED") {
        add("INFO", "REQUIRED_MARKED_NA", `필수 절 ${r.chapterNo} ${r.title}을(를) '해당없음'으로 표시했습니다${r.reason ? ` (사유: ${r.reason})` : ""}.`, r.chapterNo);
      }
    } else {
      add("INFO", "SECTION_REMOVED", `${r.chapterNo} ${r.title} 절을 제외했습니다${r.reason ? ` (사유: ${r.reason})` : ""}.`);
    }
  }

  // ---- 병합 문서와의 정합성: IDD/DBDD를 SDD에 포함했다면 SDD의 해당 절이 남아 있어야 한다 ----
  const mergedIn = (
    await pool.query(`SELECT document_type_code AS code FROM project_documents WHERE merged_into_document_id = $1`, [documentId])
  ).rows.map((r) => r.code as string);
  for (const code of mergedIn) {
    for (const r of records.filter((x) => x.action === "REMOVED" && x.ruleNote?.includes(`${code}를 별도로`))) {
      add("ERROR", "MERGED_SECTION_REMOVED", `${code}를 이 문서에 포함했는데 ${code} 내용을 담는 절 ${r.chapterNo} ${r.title}이(가) 제외되어 있습니다. 절을 복원하세요.`, r.chapterNo);
    }
  }
  // 반대로 IDD/DBDD를 별도 문서로 작성하는데 SDD에 중복 절이 남아 있으면 알려 준다.
  if (doc.code === "SDD") {
    const separate = (
      await pool.query(
        `SELECT document_type_code AS code FROM project_documents
         WHERE project_id = $1 AND device_id IS NULL AND status <> 'TAILORED_OUT' AND merged_into_document_id IS NULL
           AND document_type_code IN ('IDD','DBDD')`,
        [doc.projectId]
      )
    ).rows.map((r) => r.code as string);
    for (const code of separate) {
      const dup = (
        await pool.query(
          `SELECT ds.chapter_no AS "chapterNo" FROM document_sections ds JOIN section_templates st ON st.id = ds.template_section_id
           WHERE ds.project_document_id = $1 AND st.rule_note LIKE $2`,
          [documentId, `%${code}를 별도로%`]
        )
      ).rows;
      if (dup.length > 0) {
        add("INFO", "SEPARATE_DOC_DUPLICATE", `${code}를 별도 문서로 작성하므로 이 문서의 ${dup.map((d) => d.chapterNo).join(", ")} 절은 삭제할 수 있습니다(조건부 절).`);
      }
    }
  }

  // ---- 프로젝트 수준 ----
  // 유연 프로젝트는 SRS·SDD·통합시험 문서만 필수다(programType.ts). 필수 규격화 대상은 적용 규정마다 다르다(manualVersions.ts).
  const { controlLevel } = await loadProjectControl(pool, doc.projectId);
  const docRules = loadDocTypeRules(controlLevel, await manualVersionOf(pool, doc.projectId));
  const excluded = (
    await pool.query(
      `SELECT pd.document_type_code AS code FROM project_documents pd
       WHERE pd.project_id = $1 AND pd.device_id IS NULL AND pd.status = 'TAILORED_OUT' AND pd.merged_into_document_id IS NULL`,
      [doc.projectId]
    )
  ).rows.map((r) => r.code as string).filter((code) => docRules.get(code)?.standardizationRequired);
  if (excluded.length > 0) {
    const label = controlLevel === "FLEXIBLE" ? "필수 문서" : "필수 규격화 대상 문서";
    add("WARNING", "REQUIRED_DOC_EXCLUDED", `${label}가 제외되어 있습니다: ${excluded.join(", ")} (다른 문서에 포함하지 않았다면 작성 대상으로 되돌리세요).`);
  }
  // ---- 요구사항 연계: 문서에 들어갈 자료가 비어 있는 항목 ----
  {
    const sample = (ids: string[]) => `${ids.length}건(예: ${ids.slice(0, 3).join(", ")})`;
    // 이 문서가 다루는 범위: CSCI 전용 문서는 그 CSCI, 공통 문서는 CSCI가 정해진 것 전부
    const scope = doc.deviceId ? `device_id = $2` : `device_id IS NOT NULL`;
    const params = doc.deviceId ? [doc.projectId, doc.deviceId] : [doc.projectId];
    const idsOf = async (sql: string) => (await pool.query(sql, params)).rows.map((r) => r.id as string);
    if (doc.code === "SRS") {
      const noBody = await idsOf(`SELECT id FROM requirement_items WHERE project_id = $1 AND ${scope} AND (description IS NULL OR description = '') ORDER BY id`);
      if (noBody.length > 0) add("WARNING", "REQUIREMENT_SPEC_INCOMPLETE", `요구사항 본문을 적지 않은 요구사항이 ${sample(noBody)} 있습니다. 요구사항 추적표의 "명세"에서 적으세요.`);
    }
    if (doc.code === "SDD") {
      const noDecision = await idsOf(
        `SELECT id FROM requirement_items WHERE project_id = $1 AND ${scope} AND category IN ('SFR','IEIR','IDR','SSR','ECRR')
           AND (design_overview IS NULL OR design_overview = '') AND (design_decisions IS NULL OR design_decisions = '') ORDER BY id`
      );
      if (noDecision.length > 0) add("WARNING", "DESIGN_DECISION_MISSING", `설계 결정사항을 적지 않은 요구사항이 ${sample(noDecision)} 있습니다("요구사항에 대한 결정사항" 절에서 빠집니다). 요구사항 추적표의 "명세"에서 적으세요.`);
    }
    if (doc.code === "STD") {
      const testScope = doc.deviceId ? `t.device_id = $2` : `1 = 1`;
      const tests = (await pool.query(`SELECT t.id, t.category, t.test_spec, EXISTS (SELECT 1 FROM traceability_links tl WHERE tl.test_id = t.id) AS linked FROM test_cases t WHERE t.project_id = $1 AND ${testScope} ORDER BY t.id`, params)).rows;
      const noSteps = tests.filter((t) => t.category !== "SQR" && !(Array.isArray(t.test_spec?.steps) && t.test_spec.steps.length > 0)).map((t) => t.id as string);
      if (noSteps.length > 0) add("WARNING", "TEST_PROCEDURE_MISSING", `시험 절차를 적지 않은 시험이 ${sample(noSteps)} 있습니다. 요구사항 추적표의 시험 케이스 "명세"에서 적으세요.`);
      const unlinked = tests.filter((t) => !t.linked || t.linked === 0).map((t) => t.id as string);
      if (unlinked.length > 0) add("WARNING", "TEST_UNLINKED", `요구사항과 연결되지 않은 시험이 ${sample(unlinked)} 있습니다(시험별 절의 "요구사항" 단락과 추적성 표가 "추후결정"이 됩니다).`);
    }
  }
  if (doc.code === "SSRS") {
    // 체계 요구사항(담당 CSCI 없음) 가운데 어느 SW 요구사항에도 할당되지 않은 것
    const unallocated = (
      await pool.query(
        `SELECT ri.id FROM requirement_items ri WHERE ri.project_id = $1 AND ri.device_id IS NULL
           AND NOT EXISTS (SELECT 1 FROM requirement_parents rp WHERE rp.parent_requirement_id = ri.id) ORDER BY ri.id`,
        [doc.projectId]
      )
    ).rows.map((r) => r.id as string);
    if (unallocated.length > 0) {
      add("WARNING", "REQUIREMENT_UNALLOCATED", `SW 요구사항에 할당되지 않은 체계 요구사항이 ${unallocated.length}건 있습니다(예: ${unallocated.slice(0, 3).join(", ")}). 요구사항 추적표에서 SW 요구사항의 상위 요구사항으로 지정하세요.`);
    }
  }
  if (TRACEABILITY_DOCS.has(doc.code)) {
    const gaps = await countCoverageGaps(doc.projectId);
    if (gaps > 0) add("WARNING", "COVERAGE_GAP", `설계·시험과 연결되지 않은 요구사항이 ${gaps}건 있습니다(요구사항 추적표에서 연결).`);
    const ids = await checkIdentifiers(pool, doc.projectId);
    if (ids.violations.length > 0) {
      const sample = ids.violations.slice(0, 3).map((v) => v.id).join(", ");
      add("WARNING", "ID_RULE_VIOLATION", `식별자 규칙에 맞지 않는 요구사항·설계·시험 식별자가 ${ids.violations.length}건 있습니다(예: ${sample}). 요구사항 추적표의 "식별자 규칙"에서 점검하고 일괄 재부여할 수 있습니다.`);
    }
  }

  // ---- 작성자·검토자·승인자: 확정 버전은 그 버전의 명단, 작성 중인 내용은 문서의 명단 ----
  {
    const roles = new Set(
      (versionId
        ? await pool.query(`SELECT role FROM document_version_signers WHERE document_version_id = $1`, [versionId])
        : await pool.query(`SELECT role FROM document_signers WHERE project_document_id = $1`, [documentId])
      ).rows.map((r) => r.role)
    );
    if (!roles.has("AUTHOR")) add("ERROR", "SIGNER_AUTHOR_MISSING", "작성자가 등록되지 않았습니다(표지·경고 쪽 서명란).");
    if (!roles.has("APPROVER")) add("ERROR", "SIGNER_APPROVER_MISSING", "승인자가 등록되지 않았습니다(표지·경고 쪽 서명란).");
    if (!roles.has("REVIEWER")) add("WARNING", "SIGNER_REVIEWER_MISSING", "검토자가 등록되지 않았습니다.");
  }

  const count = (sev: CheckSeverity) => findings.filter((f) => f.severity === sev).length;
  return {
    mode: versionId ? "VERSION" : "LIVE",
    findings,
    summary: { errors: count("ERROR"), warnings: count("WARNING"), infos: count("INFO") },
  };
}

/** 확정 버전 기준으로 점검한다(문서 id는 버전에서 찾는다). */
export async function runVersionChecks(versionId: string): Promise<CheckResult> {
  const v = (await pool.query(`SELECT project_document_id AS "documentId" FROM document_versions WHERE id = $1`, [versionId])).rows[0];
  if (!v) throw notFound();
  return runDocumentChecks({ documentId: v.documentId, versionId });
}
