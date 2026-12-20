// 프로젝트 이전 파일의 데이터 모양. 내보내기와 가져오기가 같은 목록(SPECS)을 쓴다.
// 식별자(테이블·열 이름)는 이 파일에서만 오고, 파일 내용은 값(파라미터)으로만 SQL에 들어간다.

export type Row = Record<string, unknown>;

/** 참조 대상의 종류. user·org는 계정·기관이라 이메일·이름으로 맞추고, 나머지는 프로젝트 안의 행이다. */
export type RefType =
  | "project" | "device" | "unit" | "library" | "file" | "document" | "section" | "block" | "revision" | "version"
  | "requirement" | "design" | "test" | "usecase" | "user" | "org";

/** 기본키가 사람이 정한 문자열(CR 번호·요구사항 식별자 등)이라 서버 사이에서도 같은 값을 쓰는 종류 */
export const TEXT_KEY_TYPES: readonly RefType[] = ["requirement", "design", "test"];

export interface Spec {
  /** 출처 id를 기억하는 단위는 테이블 이름이다 */
  table: string;
  /** 다른 행이 이 행을 가리킬 때 쓰는 종류(가리키는 행이 없는 테이블은 없음) */
  ref?: RefType;
  /** 기본키 열 */
  pk: string;
  /** 프로젝트 id를 직접 가진 열(가져올 때 대상 프로젝트 id로 채운다) */
  projectCol?: string;
  /** pk 외에 보내는 열(순서가 곧 INSERT 열 순서) */
  cols: string[];
  /** 열 → 참조 대상 종류. 가져올 때 이 열의 값을 대상 서버의 id로 바꾼다. */
  refs: Record<string, RefType>;
  /** 내보낼 행을 고르는 조건. t는 이 테이블, $1은 프로젝트 id. */
  scope: string;
  /** 같은 행인지 알아보는 자연키(출처 id가 없을 때). 참조 열은 바꾼 값으로 비교한다. */
  natural?: string[];
  /** 같은 종류를 가리키는 열(부모가 먼저 들어가야 한다) */
  selfRef?: string;
  /** 수정 시각 열(있으면 "최신 우선"에서 비교한다) */
  updatedAt?: string;
  /** 이미 있는 행과 맞았을 때 값을 합치지 않고 그대로 둔다(확정된 버전·기록 같은 불변 자료) */
  keep?: boolean;
  /** 일반 처리 대신 가져오기가 따로 처리한다(블록 리비전) */
  custom?: boolean;
  /** 내보낼 때 추가로 고르는 열 `식 AS 이름` (가져올 때 특수 처리) */
  extra?: string;
  /** 보고서에 보일 행 이름 */
  label: (r: Row) => string;
  order: string;
}

const s = (v: unknown) => (v == null ? "" : String(v));

const PROJ_DOCS = `t.project_document_id IN (SELECT id FROM project_documents WHERE project_id = $1)`;
const PROJ_DEVICES = `t.device_id IN (SELECT id FROM devices WHERE project_id = $1)`;
const PROJ_SECTIONS = `SELECT ds.id FROM document_sections ds JOIN project_documents pd ON pd.id = ds.project_document_id WHERE pd.project_id = $1`;
const PROJ_VERSIONS = `SELECT dv.id FROM document_versions dv JOIN project_documents pd ON pd.id = dv.project_document_id WHERE pd.project_id = $1`;

/** 의존 순서대로(앞의 것이 뒤의 것이 가리키는 대상). 블록의 리비전·절-블록 연결·스냅샷은 별도 처리 */
export const SPECS: Spec[] = [
  { table: "devices", ref: "device", pk: "id", projectCol: "project_id", cols: ["name", "drawing_no", "part_no", "purpose", "id_code", "parent_device_id", "created_at"],
    refs: { parent_device_id: "device" }, scope: `t.project_id = $1`, natural: ["name"], selfRef: "parent_device_id", label: (r) => s(r.name), order: "t.created_at, t.name" },
  { table: "software_units", ref: "unit", pk: "id", cols: ["device_id", "parent_unit_id", "level", "name", "design_identifier", "order_index", "created_at"],
    refs: { device_id: "device", parent_unit_id: "unit" }, scope: PROJ_DEVICES, natural: ["device_id", "parent_unit_id", "level", "name"], selfRef: "parent_unit_id",
    label: (r) => `${s(r.level)} ${s(r.name)}`, order: "t.level DESC, t.order_index, t.name" },
  // 외부 라이브러리(프로젝트 소속, 적용 디바이스는 external_library_devices).
  // 식별자(lib-001 …)는 설치마다 따로 매기므로 식별자와 이름이 모두 같아야 같은 라이브러리로 보고, 새로 넣을 때 식별자가 겹치면 새 번호를 준다(import.ts).
  { table: "external_libraries", ref: "library", pk: "id", projectCol: "project_id",
    cols: ["code", "name", "version", "library_type", "manufacturer", "origin", "sw_kind", "language", "loc", "supplier", "supply_form", "license", "notes", "created_at"],
    refs: {}, scope: `t.project_id = $1`, natural: ["code", "name"], label: (r) => `${s(r.code)} ${s(r.name)}`, order: "t.created_at, t.code" },
  { table: "external_library_devices", pk: "id", cols: ["library_id", "device_id"], refs: { library_id: "library", device_id: "device" },
    scope: `t.library_id IN (SELECT id FROM external_libraries WHERE project_id = $1)`, natural: ["library_id", "device_id"], keep: true,
    label: (r) => `적용 ${s(r.device_id)}`, order: "t.library_id, t.device_id" },
  { table: "artifact_files", ref: "file", pk: "id",
    cols: ["device_id", "kind", "seq", "filename", "version", "size_bytes", "checksum", "file_date", "loc", "sw_part_no", "description", "sw_category", "notes", "created_at"],
    refs: { device_id: "device" }, scope: PROJ_DEVICES, natural: ["device_id", "kind", "filename"], label: (r) => s(r.filename), order: "t.device_id, t.kind, t.seq, t.filename" },
  { table: "project_documents", ref: "document", pk: "id", projectCol: "project_id",
    cols: ["document_type_code", "device_id", "status", "tailoring_note", "tailoring_substitute", "merged_into_document_id", "created_at", "updated_at"],
    refs: { device_id: "device", merged_into_document_id: "document" }, scope: `t.project_id = $1`, natural: ["document_type_code", "device_id"], selfRef: "merged_into_document_id",
    updatedAt: "updated_at", label: (r) => s(r.document_type_code), order: "t.created_at, t.document_type_code" },
  { table: "document_sections", ref: "section", pk: "id",
    cols: ["project_document_id", "parent_section_id", "chapter_no", "title", "title_override", "order_index", "generated_kind", "generated_unit_id", "generated_key", "created_at"],
    refs: { project_document_id: "document", parent_section_id: "section", generated_unit_id: "unit" }, scope: PROJ_DOCS, natural: ["project_document_id", "chapter_no"], selfRef: "parent_section_id",
    extra: `(SELECT st.chapter_no FROM section_templates st WHERE st.id = t.template_section_id) AS template_chapter_no`,
    label: (r) => `${s(r.chapter_no)} ${s(r.title)}`, order: "t.project_document_id, t.order_index, t.chapter_no" },
  { table: "section_tailoring_records", pk: "id", cols: ["project_document_id", "chapter_no", "title", "action", "reason", "actor_id", "created_at"],
    refs: { project_document_id: "document", actor_id: "user" }, scope: PROJ_DOCS, natural: ["project_document_id", "chapter_no"],
    extra: `(SELECT st.chapter_no FROM section_templates st WHERE st.id = t.template_section_id) AS template_chapter_no`,
    label: (r) => `${s(r.chapter_no)} ${s(r.title)}(${s(r.action)})`, order: "t.created_at, t.chapter_no" },
  { table: "content_blocks", ref: "block", pk: "id", cols: ["scope", "block_type", "owner_project_id", "owner_section_id", "created_at"],
    refs: { owner_project_id: "project", owner_section_id: "section" },
    scope: `(t.owner_project_id = $1 OR t.owner_section_id IN (${PROJ_SECTIONS}))`, label: (r) => `${s(r.block_type)} 블록`, order: "t.created_at, t.id" },
  { table: "content_block_revisions", ref: "revision", pk: "id", cols: ["block_id", "revision_no", "payload", "author_id", "created_at"],
    refs: { block_id: "block", author_id: "user" }, scope: `t.block_id IN (SELECT cb.id FROM content_blocks cb WHERE cb.owner_project_id = $1 OR cb.owner_section_id IN (${PROJ_SECTIONS}))`,
    custom: true, label: (r) => `리비전 ${s(r.revision_no)}`, order: "t.block_id, t.revision_no" },
  { table: "document_versions", ref: "version", pk: "id", cols: ["project_document_id", "version_no", "revision_date", "change_summary", "related_basis", "created_at", "updated_at"],
    refs: { project_document_id: "document" }, scope: PROJ_DOCS, natural: ["project_document_id", "version_no"], keep: true, updatedAt: "updated_at",
    label: (r) => `버전 ${s(r.version_no)}`, order: "t.created_at, t.version_no" },
  { table: "document_version_signers", pk: "id", cols: ["document_version_id", "role", "order_index", "org", "dept", "title", "name", "created_at"],
    refs: { document_version_id: "version" }, scope: `t.document_version_id IN (${PROJ_VERSIONS})`, keep: true, label: (r) => `${s(r.role)} ${s(r.name)}`, order: "t.document_version_id, t.role, t.order_index" },
  // 문서마다 작성자·검토자·승인자 명단(확정하면 버전에 복사된다)
  { table: "document_signers", pk: "id", cols: ["project_document_id", "role", "order_index", "org", "dept", "title", "name", "created_at"],
    refs: { project_document_id: "document" }, scope: PROJ_DOCS, natural: ["project_document_id", "role", "name"], label: (r) => `${s(r.role)} ${s(r.name)}`, order: "t.project_document_id, t.role, t.order_index" },
  { table: "requirement_items", ref: "requirement", pk: "id", projectCol: "project_id", cols: ["category", "description", "parent_requirement_id", "device_id", "software_unit_id", "created_at", "title", "source", "subcategory", "design_overview", "design_decisions", "source_ref", "verification_methods"],
    refs: { parent_requirement_id: "requirement", device_id: "device", software_unit_id: "unit" }, scope: `t.project_id = $1`, selfRef: "parent_requirement_id", label: (r) => s(r.id), order: "t.created_at, t.id" },
  { table: "requirement_parents", pk: "id", cols: ["requirement_id", "parent_requirement_id"], refs: { requirement_id: "requirement", parent_requirement_id: "requirement" },
    scope: `t.requirement_id IN (SELECT id FROM requirement_items WHERE project_id = $1)`, natural: ["requirement_id", "parent_requirement_id"], keep: true,
    label: (r) => `상위 요구사항 ${s(r.requirement_id)} ← ${s(r.parent_requirement_id)}`, order: "t.requirement_id, t.parent_requirement_id" },
  { table: "use_cases", ref: "usecase", pk: "id", projectCol: "project_id", cols: ["code", "name", "category", "device_id", "created_at"], refs: { device_id: "device" },
    scope: `t.project_id = $1`, natural: ["code"], label: (r) => s(r.code), order: "t.created_at, t.code" },
  { table: "requirement_use_cases", pk: "id", cols: ["requirement_id", "use_case_id"], refs: { requirement_id: "requirement", use_case_id: "usecase" },
    scope: `t.requirement_id IN (SELECT id FROM requirement_items WHERE project_id = $1)`, natural: ["requirement_id", "use_case_id"], keep: true,
    label: (r) => `Use Case 연결 ${s(r.requirement_id)}`, order: "t.requirement_id, t.use_case_id" },
  { table: "design_items", ref: "design", pk: "id", projectCol: "project_id", cols: ["type", "description", "category", "device_id", "software_unit_id", "created_at"],
    refs: { device_id: "device", software_unit_id: "unit" }, scope: `t.project_id = $1`, label: (r) => s(r.id), order: "t.created_at, t.id" },
  { table: "test_cases", ref: "test", pk: "id", projectCol: "project_id", cols: ["status", "description", "category", "device_id", "software_unit_id", "created_at", "purpose", "assumptions", "problems", "test_date", "test_place", "tester", "witness", "result_summary", "test_spec"],
    refs: { device_id: "device", software_unit_id: "unit" }, scope: `t.project_id = $1`, label: (r) => s(r.id), order: "t.created_at, t.id" },
  { table: "traceability_links", pk: "id", cols: ["requirement_id", "design_id", "test_id", "device_id", "software_unit_id", "source_file_id"],
    refs: { requirement_id: "requirement", design_id: "design", test_id: "test", device_id: "device", software_unit_id: "unit", source_file_id: "file" },
    scope: `t.requirement_id IN (SELECT id FROM requirement_items WHERE project_id = $1)`,
    natural: ["requirement_id", "design_id", "test_id", "device_id", "software_unit_id", "source_file_id"], keep: true, label: (r) => `추적 ${s(r.requirement_id)}`, order: "t.requirement_id, t.id" },
  // 요구사항 기준선(기록): 바꾸지 않고 그대로 둔다. 스냅숏 안의 식별자는 그때의 값이라 바꾸지 않는다(import.ts가 알려진 칸만 남긴다).
  { table: "requirement_baselines", pk: "id", projectCol: "project_id", cols: ["milestone", "name", "note", "snapshot", "requirement_count", "test_count", "created_by", "created_at"],
    refs: { created_by: "user" }, scope: `t.project_id = $1`, keep: true, natural: ["milestone", "name", "created_at"], label: (r) => `${s(r.milestone)} ${s(r.name)}`, order: "t.created_at, t.id" },
  { table: "project_schedule_items", pk: "id", projectCol: "project_id", cols: ["kind", "group_name", "name", "start_date", "end_date", "sort_order", "created_at"],
    refs: {}, scope: `t.project_id = $1`, natural: ["kind", "name", "start_date"], label: (r) => s(r.name), order: "t.sort_order, t.created_at" },
];

/** 값을 보내거나 비교할 때 날짜 열은 YYYY-MM-DD 문자열로 맞춘다 */
export const DATE_COLS = new Set(["revision_date"]);
export const BOOL_COLS = new Set(["is_owner"]);
/** 이 열들은 이미 있는 행과 비교할 때 무시한다(만든·고친 시각은 서버마다 다르다) */
export const IGNORE_DIFF = new Set(["created_at", "updated_at"]);

export const PROJECT_COLS = ["name", "model_no", "manual_version", "managing_org", "device_abbr", "system_version", "id_rules", "program_type", "control_level", "control_level_reason", "skipped_milestones"] as const;
/** 프로젝트를 만들 때만 정하는 열(services/programType.ts). 새 프로젝트로 가져올 때는 쓰고, 합치기에서는 바꾸지 않는다. */
/** 프로젝트 글자 열의 길이 한도(화면·API의 routes/projects.ts와 같다). 이전 파일의 값도 이 한도와 형식(글자)을 지켜야 한다. */
export const PROJECT_TEXT_LIMITS: Record<string, number> = { name: 200, model_no: 100, managing_org: 200, device_abbr: 100, system_version: 100, control_level_reason: 2000 };
export const PROJECT_FIXED_COLS = new Set<string>(["program_type", "control_level", "control_level_reason", "manual_version"]);

// 이 형식의 제한(가져오기 검증). 파일이 외부에서 오므로 크기와 개수를 막는다.
export const FORMAT_NAME = "autodocsgen-project";
export const FORMAT_VERSION = 1;
export const LIMITS = { maxFileBytes: 200 * 1024 * 1024, maxUncompressedBytes: 600 * 1024 * 1024, maxEntries: 20000, maxRowsPerEntity: 500000, maxIdLength: 200 };
