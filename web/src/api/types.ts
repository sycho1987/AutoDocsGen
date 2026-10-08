export interface Project {
  id: string;
  name: string;
  modelNo: string | null;
  manualVersion: string;
  managingOrg: string | null;
  deviceAbbr: string | null;
  systemVersion: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentTypeTemplate {
  code: string;
  nameKr: string;
  nameEn: string;
  defaultTarget: boolean;
  /** 매뉴얼 "필수 규격화 대상" — 테일러링으로 제외할 수 없다(mergeableInto 문서에 포함하는 경우만 별도 작성 생략). */
  standardizationRequired: boolean;
  mergeableInto: string | null;
}

export type ProjectDocumentStatus =
  | "TAILORED_OUT"
  | "PLANNED"
  | "DRAFTING"
  | "REVIEW"
  | "APPROVED"
  | "BASELINED";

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
}

export interface Device {
  id: string;
  projectId: string;
  name: string;
  drawingNo: string | null;
  partNo: string | null;
  /** 하드웨어 패밀리 트리의 상위 장비 id. 최상위면 null */
  parentDeviceId: string | null;
}

export type SoftwareUnitLevel = "CSC" | "CSU";

export interface SoftwareUnit {
  id: string;
  deviceId: string;
  parentUnitId: string | null;
  level: SoftwareUnitLevel;
  name: string;
  designIdentifier: string | null;
  orderIndex: number;
}

export type BlockType = "TEXT" | "TABLE" | "IMAGE" | "DIAGRAM";
export type BlockScope = "SHARED" | "LOCAL";

export interface ContentBlockRevision {
  id: string;
  blockId: string;
  revisionNo: number;
  payload: Record<string, unknown>;
  authorId: string | null;
  createdAt: string;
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

/** 절의 작성 규칙 — REQUIRED=필수(삭제 불가), CONDITIONAL=조건 충족 시 사유를 남기고 삭제, OPTIONAL=생략 가능. null=직접 추가한 절 */
export type RequirementLevel = "REQUIRED" | "CONDITIONAL" | "OPTIONAL";

export interface SectionTailoringRecord {
  chapterNo: string;
  title: string;
  action: "REMOVED" | "NOT_APPLICABLE";
  reason: string | null;
  createdAt: string;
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
  naAllowed: boolean;
  contentFlexible: boolean;
  ruleNote: string | null;
  notApplicable: SectionTailoringRecord | null;
  blocks: ContentBlock[];
}

export interface ProjectDocumentDetail extends ProjectDocument {
  sections: DocumentSection[];
  removedSections: SectionTailoringRecord[];
}

export type DocumentVersionStatus = "DRAFT" | "IN_REVIEW" | "APPROVED" | "BASELINED";

export interface Signer {
  org?: string;
  dept?: string;
  title?: string;
  name: string;
}

export interface DocumentVersion {
  id: string;
  projectDocumentId: string;
  versionNo: string;
  revisionDate: string;
  changeSummary: string | null;
  relatedBasis: string | null;
  status: DocumentVersionStatus;
}

export type SignerRole = "AUTHOR" | "REVIEWER" | "APPROVER";

export interface DocumentVersionSigner {
  id: string;
  documentVersionId: string;
  role: SignerRole;
  orderIndex: number;
  org: string | null;
  dept: string | null;
  title: string | null;
  name: string;
  signedDate: string | null;
}

export type ReviewState =
  | "DRAFTING"
  | "REVIEW_REQUESTED"
  | "AGENCY_REVIEW"
  | "REVIEW_MEETING"
  | "RESULT_REFLECTED"
  | "APPROVED"
  | "NOTIFIED";

export interface ReviewWorkflowState {
  id: string;
  entityType: "DOCUMENT_VERSION" | "CR";
  entityId: string;
  state: ReviewState;
  transitionedAt: string;
  comment: string | null;
}

export interface ExportJob {
  id: string;
  documentVersionId: string;
  status: "QUEUED" | "RENDERING" | "DONE" | "FAILED";
  downloadUrl: string | null;
  error?: string;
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

export type UserRole = "AUTHOR" | "REVIEWER" | "APPROVER" | "COMMITTEE_MEMBER" | "REQUESTER" | "ADMIN";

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

export type Capability = "READ" | "EDIT" | "CREATE_PROJECT" | "VERSION_CONFIRM" | "SIGNERS_MANAGE" | "SIGN" | "APPROVE" | "CR_CREATE" | "CR_DECIDE" | "CR_OPINION";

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
  capabilities: { id: Capability; label: string }[];
  roles: { role: UserRole; label: string; capabilities: Capability[] }[];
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

/** 작성 규칙 점검 결과 — ERROR는 승인을 막고(관리자 예외 가능), WARNING/INFO는 알려 주기만 한다. */
export interface CheckResult {
  mode: "VERSION" | "LIVE";
  findings: CheckFinding[];
  summary: { errors: number; warnings: number; infos: number };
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

/** 로컬 LLM이 만든 도식 초안(저장 전) */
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

/** 다이어그램 블록 리비전 payload. svg/renderer는 서버가 저장할 때 만든 인쇄용 결과다(클라이언트가 보내지 않는다). */
export interface DiagramPayload {
  diagramType?: string;
  prompt?: string;
  mermaidSource?: string;
  caption?: string;
  svg?: string;
  renderer?: string;
  /** 로컬 LLM이 만든 초안이면 출처와 사람 확인 여부(확인 전에는 작성 규칙 점검이 경고한다) */
  ai?: AiDraftMeta;
  /** 있으면 CSCI/CSC/CSU 구성에서 자동 생성된 도식(구성이 바뀌면 자동 갱신). 사용자가 코드를 고쳐 저장하면 사라진다. */
  generator?: { kind: string; scope?: string; nodeCount?: number; detail?: "full" | "csc"; sourceChapterNo?: string };
}
