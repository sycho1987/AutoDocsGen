// 자동 생성 파일 — 고치지 말 것. 원본: api/openapi.yaml(components.schemas), 생성: web/scripts/gen-api-types.mjs (npm run gen:api)
/* eslint-disable */

export interface LlmSettingsInput {
  /** OpenAI 호환 주소(/v1까지), http·https */
  baseUrl: string;
  model: string;
  /** 생략하면 저장된 키를 그대로 쓰고(같은 서버일 때만), 빈 문자열이면 지운다 */
  apiKey?: string;
  /** 이 컴퓨터가 아닌 서버로 내용이 전송됨을 확인 */
  allowRemote?: boolean;
}

export interface Error {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  errors?: {
    field?: string;
    message?: string;
  }[];
}

export type OrgType = "REQUESTING_MILITARY" | "DAPA" | "CONTRACTOR" | "ADD" | "DTAQ" | "TECH_SUPPORT_ORG" | "OTHER";

/** 작성(AUTHOR)·보기(REVIEWER)·관리자. 승인자·위원·요청자 역할은 없다. */
export type UserRole = "AUTHOR" | "REVIEWER" | "ADMIN";

/** 문서 상태: 제외·계획·작성 중(승인 절차 없음). 확정 여부는 버전으로 본다. */
export type ProjectDocumentStatus = "TAILORED_OUT" | "PLANNED" | "DRAFTING";

export type BlockScope = "SHARED" | "LOCAL";

export type BlockType = "TEXT" | "TABLE" | "IMAGE" | "DIAGRAM";

export type RequirementCategory = "SFR" | "IEIR" | "IDR" | "SSR" | "ECRR" | "SQR" | "ETR";

export type DesignItemType = "STRUCTURE" | "INTERFACE" | "DATABASE";

export type LibraryType = "COMMERCIAL" | "OPEN_SOURCE" | "REUSE_SPEC" | "REUSE_ASSET" | "GOVERNMENT_FURNISHED" | "OTHER";

export type SignerRole = "AUTHOR" | "REVIEWER" | "APPROVER";

export interface Organization {
  id?: string;
  name?: string;
  orgType?: OrgType;
}

export interface User {
  id: string;
  name?: string;
  email: string;
  role: string;
  /** 서명란에 쓰는 프로필 */
  affiliation?: string | null;
  department?: string | null;
  jobTitle?: string | null;
  /** 관리자가 정해 준 비밀번호이거나 개발용 기본 비밀번호 그대로면 true — 변경을 안내한다 */
  mustChangePassword?: boolean;
}

export interface DocumentTypeTemplate {
  code: string;
  nameKr: string;
  nameEn: string;
  defaultTarget: boolean;
  /** 매뉴얼 "필수 규격화 대상"(유연이면 필수 문서) — 규정상 표시이고 작성 여부는 사용자가 정한다(빼거나 포함할 때 사유). */
  standardizationRequired: boolean;
  mergeableInto: string | null;
  /** 별첨1-2 "5. 기술문서 목록"의 서식 번호 순서 */
  displayOrder: number;
}

export interface SectionTemplate {
  id?: string;
  documentTypeCode?: string;
  parentSectionId?: string | null;
  chapterNo?: string;
  title?: string;
  orderIndex?: number;
  isCommonBoilerplate?: boolean;
  removedIn2024Revision?: boolean;
  defaultBlockType?: BlockType;
  /** 별첨 양식의 작성 가이드 문구(있을 때만) */
  guidance?: string | null;
}

export interface Project {
  id: string;
  name: string;
  modelNo: string | null;
  /** 적용 규정(만들 때만 정한다): "2024-12-26" 2024-6호, "2022-12-02" 2022-6호 */
  manualVersion: string;
  managingOrg: string | null;
  deviceAbbr: string | null;
  systemVersion: string | null;
  /** 사업 유형과 절차 적용 수준(만들 때만 정한다, 서버 services/programType.ts) */
  programType: string;
  controlLevel: ControlLevel;
  controlLevelReason: string | null;
  /** 유연 프로젝트에서 열지 않는 검토회의(준비도에서 뺀다) */
  skippedMilestones: string[];
  createdAt: string;
  updatedAt: string;
  /** 프로젝트 목록에서만 내려오는 작성 진도(%)와 작성 대상·확정 문서 수 */
  progressPercent?: number;
  documentCount?: number;
  confirmedCount?: number;
}

export interface ProgramType {
  code: string;
  name: string;
  defaultLevel: ControlLevel;
}

/** 적용 규정: 「무기체계 소프트웨어 개발 및 관리 매뉴얼」의 판(서버 services/manualVersions.ts) */
export interface ManualVersion {
  code: string;
  name: string;
  description: string;
  flexibleRequiredDocs: string[];
}

/** 절차 적용 수준: 엄격(체계개발·성능개량 기본) / 유연(기술연구 성격의 사업 기본) */
export type ControlLevel = "STRICT" | "FLEXIBLE";

export interface ProjectCreate {
  name: string;
  modelNo?: string;
  managingOrg?: string;
  /** 적용범위식별 표의 표기(예: SS1(Sample System 1)). 식별자 예시에는 괄호 앞 약어만 쓴다 */
  deviceAbbr?: string;
  systemVersion?: string;
  programType?: ProgramType;
  controlLevel?: ControlLevel;
  /** 유형의 기본 수준과 다르게 정하면 필수 */
  controlLevelReason?: string;
  manualVersion?: ManualVersion;
}

export interface ProjectDocument {
  id: string;
  projectId: string;
  documentTypeCode: string;
  deviceId: string | null;
  deviceName: string | null;
  status: ProjectDocumentStatus;
  tailoringNote: string | null;
  tailoringSubstitute: string | null;
  mergedIntoDocumentId: string | null;
  /** 가장 최근에 확정한 버전 번호(확정한 적 없으면 null, 목록에서만) */
  latestVersionNo?: string | null;
}

/** 온보딩 3단계(산출물 선택)에서 선택/제외/병합을 한 번에 반영 */
export interface ProjectDocumentTailoringRequest {
  documentTypeCode: string;
  status: ProjectDocumentStatus;
  tailoringNote?: string;
  /** 이 코드가 있으면 병합 대상 문서(예: SDD)로 흡수됨을 의미 */
  mergedIntoDocumentTypeCode?: string;
}

export interface DocumentSection {
  id: string;
  projectDocumentId: string;
  templateSectionId: string | null;
  parentSectionId: string | null;
  titleOverride: string | null;
  orderIndex: number;
  chapterNo: string;
  title: string;
  guidance?: string | null;
  locked?: boolean;
  requirementLevel: RequirementLevel | null;
  /** 서식의 제목이 자리표시자(ooo 운용절차 등)라 제목만 고칠 수 있는 절 */
  titleEditable: boolean;
  naAllowed: boolean;
  contentFlexible: boolean;
  contentLock?: ContentLock;
  ruleNote: string | null;
  /** CSC/CSU 구성에서 자동 생성된 절(목차에서 직접 고치거나 지울 수 없다) */
  autoGenerated?: boolean;
  notApplicable: SectionTailoringRecord | null;
  blocks: ContentBlock[];
}

/** 목차에 절을 직접 추가(템플릿에 없는 절) — 화면흐름의 '+ 목차에 절 추가'. 있는 장 아래의 절이나 새 부록만 */
export interface DocumentSectionCreate {
  chapterNo: string;
  title: string;
  /** 넘기면 장절번호의 상위 절과 같아야 한다 */
  parentSectionId?: string;
}

export interface ContentBlock {
  id: string;
  scope: BlockScope;
  blockType: BlockType;
  ownerProjectId: string | null;
  ownerSectionId: string | null;
  orderIndex: number;
  sharedByCount?: number;
  /** 다이어그램 블록: 구성에서 자동 생성된 적이 있어 "구성에서 다시 생성"이 가능하다. */
  regenerable?: boolean;
  latestRevision: ContentBlockRevision | null;
}

export type ContentBlockBinding = ContentBlock & {
  orderIndex?: number;
};

export interface ContentBlockRevision {
  id: string;
  blockId: string;
  revisionNo: number;
  payload: Record<string, unknown>;
  authorId: string | null;
  createdAt: string;
}

export interface BlockHistoryEntry {
  id: string;
  revisionNo: number;
  createdAt: string;
  /** 저장한 사람. 양식 예시나 자동 생성처럼 사람이 저장하지 않은 것은 null */
  authorName: string | null;
  /** 자료에서 자동 생성된 내용인지 */
  auto: boolean;
  /** 이 내용이 들어 있는 확정 버전 */
  versions: string[];
}

export interface TextPayload {
  markdown?: string;
}

export interface TablePayload {
  columns?: string[];
  rows?: unknown[][];
  /** 업로드한 엑셀 파일명 */
  sourceFileName?: string;
}

export interface ImagePayload {
  assetUrl?: string;
  caption?: string;
  /** 본문 대비 표시 폭(%) */
  widthPct?: number;
}

/** 다이어그램 블록 리비전 payload. svg/renderer는 서버가 저장할 때 만든 인쇄용 결과다(클라이언트가 보내지 않는다). */
export interface DiagramPayload {
  diagramType?: string;
  prompt?: string;
  mermaidSource?: string;
  caption?: string;
  svg?: string;
  renderer?: string;
  /** LLM이 만든 초안이면 출처와 사람 확인 여부(확인 전에는 작성 규칙 점검이 경고한다) */
  ai?: AiDraftMeta;
  /** 있으면 CSCI/CSC/CSU 구성에서 자동 생성된 도식(구성이 바뀌면 자동 갱신). 사용자가 코드를 고쳐 저장하면 사라진다. */
  generator?: {
    kind: string;
    scope?: string;
    nodeCount?: number;
    detail?: "full" | "csc";
    sourceChapterNo?: string;
  };
}

export interface DocumentVersion {
  id: string;
  projectDocumentId: string;
  versionNo: string;
  revisionDate: string;
  changeSummary: string | null;
  relatedBasis: string | null;
}

/** 현재 섹션/블록 상태를 스냅샷으로 고정하며 새 버전 생성. 문서의 작성자·검토자·승인자 명단이 이 버전에 복사되어 고정된다. */
export interface DocumentVersionCreate {
  changeSummary: string;
  /** 관련 근거(자유 기재) */
  relatedBasis?: string;
}

/** 작성자·검토자·승인자 명단의 한 사람(문서 명단 또는 확정 버전에 고정된 명단). 승인·서명 절차는 없다. */
export interface DocumentVersionSigner {
  id: string;
  role: SignerRole;
  orderIndex: number;
  org: string | null;
  dept: string | null;
  title: string | null;
  name: string;
}

export interface DocumentVersionSignerCreate {
  role: SignerRole;
  org?: string;
  dept?: string;
  title?: string;
  name: string;
}

export interface DocumentVersionSignerUpdate {
  org?: string;
  dept?: string;
  title?: string;
  name?: string;
  orderIndex?: number;
}

export interface RequirementItem {
  id: string;
  projectId: string;
  category: string;
  /** 요구사항 본문. 제목(title)이 없는 예전 항목은 여기에 요구사항명이 들어 있다 */
  description: string | null;
  /** 첫 상위 요구사항(예전 칸). 목록은 parentRequirementIds */
  parentRequirementId: string | null;
  /** 상위 요구사항(체계 요구사항) 여러 개 */
  parentRequirementIds?: string[];
  /** 관련 Use Case(id) */
  useCaseIds?: string[];
  /** 이 요구사항을 상위로 둔 요구사항(체계 요구사항이 할당된 곳). 추적표 조회에만 있다 */
  allocatedTo?: string[];
  /** 요구사항 제목(SRS 표의 [제목]) */
  title: string | null;
  /** 출처(근거 문서)와 그 항목 번호 */
  source: string | null;
  sourceRef?: string | null;
  /** 검증 방법(만족여부 판단 방법) 코드: DEMO·TEST·ANALYSIS·INSPECTION. SSRS 4장 표에 들어간다 */
  verificationMethods?: string[];
  /** 설계 할당(CSC/CSU id). 추적 연결(요구사항 → 그 CSC/CSU의 설계 식별자)로 저장된다 */
  allocatedUnitIds?: string[];
  /** 세부 구분(SRS·SSRS의 절을 정한다). 비면 기능구분의 기본 절 */
  subcategory: string | null;
  /** 설계 결정사항(SDD 2.7.x): 구현 개요와 결정사항(한 줄에 한 항목) */
  designOverview: string | null;
  designDecisions: string | null;
  /** 담당 CSCI·CSC/CSU(선택). 없으면 체계 수준 */
  deviceId: string | null;
  softwareUnitId: string | null;
  deviceName?: string | null;
  softwareUnitName?: string | null;
}

export interface DesignItem {
  id: string;
  projectId: string;
  type: string;
  category: string | null;
  description: string | null;
  deviceId: string | null;
  softwareUnitId: string | null;
}

export interface TestCase {
  id: string;
  projectId: string;
  category: string | null;
  /** 시험명 */
  description: string | null;
  deviceId: string | null;
  softwareUnitId: string | null;
  status: TestStatus;
  purpose: string | null;
  assumptions: string | null;
  problems: string | null;
  testDate: string | null;
  testPlace: string | null;
  tester: string | null;
  witness: string | null;
  resultSummary: string | null;
  spec: TestSpec;
}

/** 시험 명세(STD 7장)의 고정 표와 절차. 표의 행 이름은 RequirementMeta.testSpecRows */
export interface TestSpec {
  preconditions: SpecPair[];
  inputs: SpecPair[];
  expected: string[];
  criteria: string[];
  steps: SpecStep[];
  haltActions: string;
}

export interface TraceabilityLink {
  id: string;
  requirementId: string;
  designId: string | null;
  testId: string | null;
  deviceId: string | null;
  softwareUnitId: string | null;
  deviceName: string | null;
  softwareUnitName: string | null;
  softwareUnitLevel: "CSC" | "CSU" | null;
}

export interface TraceabilityLinkCreate {
  requirementId: string;
  designId?: string;
  testId?: string;
  /** 생략하고 softwareUnitId만 주면 그 CSU/CSC가 속한 CSCI로 자동 채워짐 */
  deviceId?: string;
  softwareUnitId?: string;
  sourceFileId?: string;
}

export interface TraceabilityMatrixRow {
  requirement: RequirementItem;
  /** 연결된 설계(표에 쓰는 칸만) */
  designs: {
    id: string;
    projectId: string;
    type: DesignItemType;
    category: string | null;
    description: string | null;
  }[];
  /** 연결된 시험(표에 쓰는 칸만) */
  tests: {
    id: string;
    projectId: string;
    description: string | null;
  }[];
  hasCoverageGap: boolean;
}

export interface Device {
  id: string;
  projectId: string;
  name: string;
  drawingNo: string | null;
  partNo: string | null;
  /** 용도(SPS 디바이스 목록) */
  purpose: string | null;
  /** 식별자(요구사항·설계·시험)에 쓰는 CSCI 약어로 사용자가 정한 것 */
  idCode: string | null;
  /** 식별자에 실제로 쓰는 약어(idCode, 없으면 autoCode) — 서버가 계산 */
  code: string;
  /** 약어를 비우면 쓰이는 값(장비 식별자의 첫 마디) — 서버가 계산 */
  autoCode: string;
  /** 하드웨어 패밀리 트리의 상위 장비 id. 최상위면 null */
  parentDeviceId: string | null;
}

export interface SoftwareUnit {
  id: string;
  deviceId: string;
  parentUnitId: string | null;
  level: SoftwareUnitLevel;
  name: string;
  designIdentifier: string | null;
  orderIndex: number;
}

/** 외부 라이브러리(별첨1-15 범례, 별첨1-17 칸). 적용 디바이스는 여러 개 */
export interface ExternalLibrary {
  id?: string;
  code?: string | null;
  name?: string;
  version?: string | null;
  libraryType?: LibraryType;
  manufacturer?: string | null;
  origin?: "DOMESTIC" | "FOREIGN" | null;
  swKind?: "OS" | "MIDDLEWARE" | "DBMS" | "LIBRARY" | "APPLICATION" | "OTHER" | null;
  language?: string | null;
  loc?: number | null;
  supplier?: string | null;
  supplyForm?: string | null;
  license?: string | null;
  notes?: string | null;
  deviceIds?: string[];
}

/** 산출 파일 한 줄(SPS 2.1~2.3) */
export interface ArtifactFile {
  id?: string;
  deviceId?: string;
  kind?: "EXECUTABLE" | "PROJECT" | "SOURCE" | "OTHER";
  seq?: number | null;
  filename?: string;
  version?: string | null;
  sizeBytes?: number | null;
  checksum?: string | null;
  fileDate?: string | null;
  loc?: number | null;
  swPartNo?: string | null;
  description?: string | null;
  /** 개발 또는 외부 라이브러리 식별자 */
  swCategory?: string | null;
  notes?: string | null;
}

/** 엑셀 업로드 공용 응답 */
export interface ImportResult {
  importedCount?: number;
  skippedRows?: {
    row?: number;
    reason?: string;
  }[];
}

export interface ExportJob {
  id: string;
  /** 확정 버전 id, 작성 중인 내용이면 문서 id */
  documentVersionId: string;
  draft?: boolean;
  status: "QUEUED" | "RENDERING" | "DONE" | "FAILED";
  downloadUrl: string | null;
  error?: string;
}

export type SoftwareUnitLevel = "CSC" | "CSU";

/** 프로젝트 홈 "도식" 카드의 한 줄(GET /projects/:id/diagrams). 최신 저장본 기준. */
export interface ProjectDiagram {
  blockId: string;
  documentId: string;
  documentTypeCode: string;
  deviceName: string | null;
  sectionId: string;
  chapterNo: string;
  sectionTitle: string;
  caption: string;
  diagramType: string | null;
  /** AUTO: 자동 생성 · AI_UNREVIEWED: 확인하지 않은 AI 초안 · SAMPLE: 양식 예시 그대로 · EDITED: 작성함 */
  status: "AUTO" | "AI_UNREVIEWED" | "SAMPLE" | "EDITED";
  updatedAt: string;
}

/** 절 내용 제한: NO_CONTENT=구분용(삽입 금지), FIXED=표준 문안·고정 형식, EDIT_ONLY=기존 블록 첨삭만 */
export type ContentLock = "NONE" | "NO_CONTENT" | "FIXED" | "EDIT_ONLY";

export type RequirementLevel = "REQUIRED" | "CONDITIONAL" | "OPTIONAL";

export interface SectionTailoringRecord {
  chapterNo: string;
  title: string;
  action: "REMOVED" | "NOT_APPLICABLE";
  reason: string | null;
  createdAt: string;
}

export type ProjectDocumentDetail = ProjectDocument & {
  sections: DocumentSection[];
  removedSections: SectionTailoringRecord[];
};

/** 사용자 관리 화면의 한 행(관리자 전용 API) */
export interface ManagedUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  affiliation: string | null;
  department: string | null;
  jobTitle: string | null;
  active: boolean;
  mustChangePassword: boolean;
  /** 로그인 실패가 반복되어 잠겨 있는지 */
  locked: boolean;
  createdAt: string;
}

export type Capability = "READ" | "EDIT" | "CREATE_PROJECT";

/** 이 프로젝트에서 내 역할과 권한 */
export interface ProjectAccess {
  role: UserRole;
  isOwner: boolean;
  capabilities: Capability[];
}

export interface ProjectMember {
  userId: string;
  name: string;
  email: string;
  affiliation: string | null;
  department: string | null;
  jobTitle: string | null;
  /** 사용자의 기본 역할 */
  defaultRole: UserRole;
  /** 이 프로젝트에서 따로 준 역할(없으면 null = 기본 역할) */
  role: UserRole | null;
  isOwner: boolean;
  active: boolean;
}

export interface PermissionTable {
  capabilities: {
    id: Capability;
    label: string;
  }[];
  roles: {
    role: UserRole;
    label: string;
    capabilities: Capability[];
  }[];
}

export interface AuditLogEntry {
  id: string;
  at: string;
  actorId: string | null;
  actorName: string | null;
  actorRole: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  projectId: string | null;
  detail: Record<string, unknown> | null;
  ip: string | null;
}

export type CheckSeverity = "ERROR" | "WARNING" | "INFO";

export interface CheckFinding {
  severity: CheckSeverity;
  code: string;
  message: string;
  chapterNo?: string;
}

/** 작성 규칙 점검 결과 — ERROR는 고쳐야 할 것, WARNING/INFO는 알려 주기만 한다(어느 것도 확정을 막지 않는다). */
export interface CheckResult {
  mode: "VERSION" | "LIVE";
  findings: CheckFinding[];
  summary: {
    errors: number;
    warnings: number;
    infos: number;
  };
}

/** 서버가 알려 주는 도식 유형 (GET /diagram-types). approximation이 있으면 Mermaid가 직접 지원하지 않아 다른 표현으로 근사한다. */
export interface DiagramTypeInfo {
  id: string;
  label: string;
  usedIn: string;
  approximation?: string;
}

export interface AiDraftMeta {
  model: string;
  generatedAt: string;
  /** 사람이 내용을 확인했는지 */
  reviewed: boolean;
}

/** LLM 연결 설정(관리자). API 키는 저장 여부만 온다 */
export interface LlmSettings {
  /** AI 기능(모두 선택 기능)을 보일지 */
  aiEnabled: boolean;
  configured: boolean;
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  allowRemote: boolean;
  updatedAt: string | null;
  /** 설정하지 않았을 때 쓰는 로컬 Ollama */
  fallback: {
    baseUrl: string;
    model: string;
  } | null;
}

/** 사용자가 기능마다 켜고 끄는 AI 기능(서버 services/aiFeatures.ts) */
export type AiFeatureId = "diagram" | "section-draft" | "section-check" | "requirement-quality" | "requirement-trace" | "change-impact" | "change-summary" | "review-questions" | "consistency" | "test-draft" | "requirement-extract" | "requirement-derive" | "hwp-headers" | "function-desc" | "ask-docs" | "caption-draft" | "reason-draft" | "glossary-draft";

export interface LlmStatus {
  /** 내가 켠 기능 */
  features: AiFeatureId[];
  /** 거짓이면 AI 버튼을 보이지 않는다(관리자가 껐거나 설정을 쓸 수 없음) */
  enabled: boolean;
  model: string | null;
  remoteHost: string | null;
}

/** LLM이 만든 도식 초안(저장 전) */
export interface AiDiagramDraft {
  diagramType: string;
  mermaidSource: string;
  model: string;
  attempts: number;
  generatedAt: string;
  durationMs: number;
  /** 설명에 나온 이름 중 결과에 빠진 것 */
  missingNames: string[];
  prompt: string;
}

/** 작성 진도(서버가 절 단위로 센다): 작성됨·작성 중·미작성·제외(해당없음·구분용) 절 수 */
export interface ProgressCounts {
  done: number;
  inProgress: number;
  notStarted: number;
  excluded: number;
}

export type SectionProgressState = "DONE" | "IN_PROGRESS" | "NOT_STARTED" | "EXCLUDED";

export interface DocumentProgress {
  documentId: string;
  documentTypeCode: string;
  deviceName: string | null;
  status: string;
  applicable: boolean;
  percent: number | null;
  counts: ProgressCounts;
  sections?: {
    sectionId: string;
    chapterNo: string;
    title: string;
    state: SectionProgressState;
  }[];
}

export interface ReportFormStatus {
  available: boolean;
  /** 내려받은 뒤 한글에서 채울 항목 */
  blanks: string[];
}

export interface ReportCheck {
  /** 이 문서를 가리키는 것이 분명해 새 번호로 바꾸는 곳 */
  changed: {
    section: string;
    from: string;
    to: string;
  }[];
  /** 그대로 두어 사람이 확인할 번호(최대 300) */
  review: {
    section: string;
    found: string;
    context: string;
  }[];
  reviewTotal: number;
}

export interface ProjectProgress {
  percent: number;
  documents: DocumentProgress[];
  documentCount: number;
  /** 버전을 한 번 이상 확정한 문서 수 */
  confirmedCount: number;
}

/** 요구사항 자료를 문서에 반영하지 못한 문서(서버 메모리, GET/POST /projects/:id/requirement-sync) */
export interface RequirementSyncFailure {
  documentId: string;
  documentTypeCode: string;
  at: string;
}

/** 프로젝트 홈 개요: 문서별 작성 규칙 점검 건수 */
export interface DocumentCheckSummary {
  documentId: string;
  errors: number;
  warnings: number;
}

export interface ScheduleItem {
  id: string;
  kind: "TASK" | "MILESTONE";
  groupName: string | null;
  name: string;
  startDate: string;
  endDate: string | null;
  sortOrder: number;
}

export type ImportMode = "new" | "merge";

export type ImportPolicy = "newer" | "local" | "incoming";

export interface ImportReport {
  dryRun: boolean;
  mode: ImportMode;
  policy: ImportPolicy;
  package: {
    projectName: string;
    exportedAt: string | null;
    exportedBy: string | null;
    appVersion: string | null;
  };
  project: {
    id: string | null;
    name: string;
  };
  counts: Record<string, {
    added: number;
    updated: number;
    unchanged: number;
    skipped: number;
  }>;
  conflicts: {
    table: string;
    label: string;
    fields: string[];
    taken: "incoming" | "local";
  }[];
  warnings: string[];
  users: {
    matched: number;
    unmatched: string[];
  };
  assets: {
    added: number;
    existing: number;
    missing: number;
  };
  truncated: boolean;
}

export interface ImportPreview {
  report: ImportReport;
  /** 같은 프로젝트에서 나온 사본 중 내가 합칠 수 있는 프로젝트 */
  related: {
    id: string;
    name: string;
  }[];
}

export interface HwpImportPlan {
  format: "hwp" | "hwpx";
  pages: number | null;
  tablesScanned: number;
  deviceId: string | null;
  units: {
    level: "CSC" | "CSU";
    name: string;
    parentName: string | null;
    designId: string | null;
    status: "new" | "exists";
  }[];
  requirements: {
    id: string;
    name: string;
    category: string;
    deviceId: string | null;
    status: "new" | "exists" | "conflict";
  }[];
  warnings: string[];
  added?: {
    units: number;
    requirements: number;
  };
}

/** 프로젝트 찾기 결과(GET /projects/:id/search) */
export type SearchHit = {
  kind: "document";
  documentId: string;
  documentTypeCode: string;
  deviceName: string | null;
  sectionId: string;
  chapterNo: string;
  sectionTitle: string;
  blockId: string | null;
  field: string;
  snippet: string;
  count: number;
} | {
  kind: "requirement" | "design" | "test";
  id: string;
  tab: string;
  field: string;
  snippet: string;
  count: number;
};

export interface SearchResult {
  q: string;
  hits: SearchHit[];
  truncated: boolean;
}

export type StepResult = "" | "PASS" | "FAIL";

export interface SpecPair {
  condition: string;
  content: string;
}

export interface SpecStep {
  /** 가지 단계(앞 단계의 다른 경우, 순번 "4-1") */
  branch: boolean;
  procedure: string;
  expected: string;
  /** 비어 있으면 시험 전 */
  result: StepResult;
  note: string;
}

export type TestStatus = "NOT_STARTED" | "PASS" | "FAIL" | "BLOCKED";

export interface UseCase {
  id: string;
  projectId: string;
  /** 식별자(UC-AAA-SFR-001). 프로젝트 안에서만 유일하다 */
  code: string;
  name: string | null;
  category: string | null;
  deviceId: string | null;
  requirementIds: string[];
}

/** 화면이 쓰는 고정 목록(GET /projects/:id/requirement-meta) */
export interface Subcategory {
  code: string;
  category: string;
  label: string;
  srs?: string;
  ssrs: string;
  systemOnly?: boolean;
}

/** 기능구분(식별자의 셋째 마디) */
export interface FunctionCode {
  code: string;
  label: string;
}

export interface RequirementMeta {
  functionCodes: FunctionCode[];
  subcategories: Subcategory[];
  decisionSections: Record<string, string>;
  /** 검증 방법(원문 순서: 데모·시험·분석·검사) */
  verificationMethods: {
    code: string;
    label: string;
  }[];
  testSpecRows: {
    preconditions: string[];
    inputs: string[];
    expected: string[];
    criteria: string[];
  };
}

/** 마일스톤(검토회의)별 준비도(GET /projects/:id/milestone-readiness) */
export interface MilestoneReadiness {
  code: "SRR" | "SFR" | "SSR" | "PDR" | "CDR" | "TRR";
  name: string;
  docs: string[];
  date: string | null;
  status: "ready" | "warnings" | "blocked";
  findings: {
    code: string;
    severity: "error" | "warning";
    message: string;
    basis: string;
    items: string[];
    count: number;
  }[];
}

/** 요구사항 기준선(검토회의 시점의 요구사항·시험·연결). 문서 버전을 묶는 형상 기준선과는 다르다 */
export interface RequirementBaseline {
  id: string;
  milestone: string;
  name: string;
  note: string | null;
  createdAt: string;
  createdByName: string | null;
  requirements: number;
  tests: number;
}

export interface BaselineChange {
  id: string;
  kind: "added" | "removed" | "changed";
  name: string;
  changes: {
    field: string;
    label: string;
    before: string;
    after: string;
  }[];
}

export interface BaselineDiff {
  requirements: BaselineChange[];
  tests: BaselineChange[];
  summary: {
    added: number;
    removed: number;
    changed: number;
  };
}
