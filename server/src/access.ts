import { NextFunction, Request, Response } from "express";
import { pool } from "./db";
import { isUuid } from "./http";
import { Capability, can, ROLE_LABELS, rolesWith, UserRole } from "./permissions";

// 접근 통제: 모든 /api/v1 요청(로그인·관리자 전용 라우터 제외)을 (프로젝트, 필요한 능력)으로 분류해 검사한다.
//  1) 프로젝트 참여자가 아니면 404(존재를 알리지 않음). 전체 관리자는 모든 프로젝트에 접근한다.
//  2) 참여자의 유효 역할 = 프로젝트에서 따로 준 역할 ?? 사용자의 기본 역할. 역할이 필요한 능력을 갖지 않으면 403.
//  3) 소유자 전용 동작(참여자 관리·프로젝트 삭제)은 프로젝트 소유자 또는 전체 관리자만.
// 새 라우트를 추가하면 아래 RULES에 분류를 추가해야 한다. 분류가 없는 경로는 거절(403)하고,
// test/access.test.ts가 등록된 모든 라우트가 분류되어 있는지 검사한다.

export interface ProjectAccess {
  projectId: string;
  role: UserRole;
  isOwner: boolean;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      access?: ProjectAccess;
    }
  }
}

/** 리소스 id → 소속 프로젝트 id */
const LOOKUPS: Record<string, string> = {
  document: `SELECT project_id AS p FROM project_documents WHERE id = $1`,
  version: `SELECT pd.project_id AS p FROM document_versions dv JOIN project_documents pd ON pd.id = dv.project_document_id WHERE dv.id = $1`,
  section: `SELECT pd.project_id AS p FROM document_sections ds JOIN project_documents pd ON pd.id = ds.project_document_id WHERE ds.id = $1`,
  block: `SELECT COALESCE(cb.owner_project_id, (SELECT pd.project_id FROM document_sections ds JOIN project_documents pd ON pd.id = ds.project_document_id WHERE ds.id = cb.owner_section_id),
            (SELECT pd.project_id FROM section_block_bindings sbb JOIN document_sections ds ON ds.id = sbb.section_id JOIN project_documents pd ON pd.id = ds.project_document_id WHERE sbb.block_id = cb.id LIMIT 1)) AS p
          FROM content_blocks cb WHERE cb.id = $1`,
  signer: `SELECT pd.project_id AS p FROM document_version_signers s JOIN document_versions dv ON dv.id = s.document_version_id JOIN project_documents pd ON pd.id = dv.project_document_id WHERE s.id = $1`,
  unit: `SELECT d.project_id AS p FROM software_units su JOIN devices d ON d.id = su.device_id WHERE su.id = $1`,
  device: `SELECT project_id AS p FROM devices WHERE id = $1`,
  link: `SELECT r.project_id AS p FROM traceability_links tl JOIN requirement_items r ON r.id = tl.requirement_id WHERE tl.id = $1`,
  requirement: `SELECT project_id AS p FROM requirement_items WHERE id = $1`,
  cr: `SELECT project_id AS p FROM configuration_change_requests WHERE cr_no = $1`,
  decision: `SELECT cr.project_id AS p FROM control_board_decisions d JOIN configuration_change_requests cr ON cr.cr_no = d.cr_no WHERE d.id = $1`,
  baseline: `SELECT project_id AS p FROM baselines WHERE id = $1`,
};
type LookupKind = keyof typeof LOOKUPS | "project" | "body-requirement";

type Need = Capability | "OWNER" | "NONE";
interface Rule {
  methods: readonly string[];
  re: RegExp;
  need: Need;
  /** 프로젝트를 어디서 알아내는가: 경로의 프로젝트 id(project), 리소스 id, 본문의 요구사항 id */
  from?: LookupKind;
  /** need가 전체 역할 기준일 때(프로젝트 만들기) — 프로젝트가 있으면 그 프로젝트의 읽기 권한도 확인한다 */
  global?: boolean;
}

const ALL = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
const WRITE = ["POST", "PUT", "PATCH", "DELETE"] as const;
const SEG = "([^/]+)";

export const RULES: readonly Rule[] = [
  // ---- 프로젝트와 무관 ----
  { methods: ["GET"], re: /^\/document-types(\/[^/]+\/sections|\/program-types)?$/, need: "NONE" },
  { methods: ["GET"], re: /^\/(diagram-types|excel-template)$/, need: "NONE" },
  { methods: ["GET"], re: /^\/permissions$/, need: "NONE" }, // 역할별 권한표(화면 안내용)
  { methods: ["GET"], re: /^\/assets\/[^/]+$/, need: "NONE" }, // 이미지: 라우트가 참여 프로젝트를 확인한다
  { methods: ["GET"], re: /^\/exports\/[^/]+(\/file)?$/, need: "NONE" }, // 내보내기 작업·파일: 라우트가 요청한 본인(또는 관리자)만 허용
  { methods: ["GET"], re: /^\/projects$/, need: "NONE" }, // 목록은 라우트가 참여 프로젝트만 돌려준다
  { methods: ["POST"], re: /^\/projects$/, need: "CREATE_PROJECT", global: true },
  { methods: ["POST"], re: /^\/project-imports(\/preview)?$/, need: "CREATE_PROJECT", global: true }, // 합치기(merge)는 라우트가 대상 프로젝트 소유자를 확인한다
  { methods: ALL, re: /^\/(users|audit-logs)(\/.*)?$/, need: "NONE" }, // 관리자 전용 라우터가 따로 막는다
  // ---- 프로젝트 (경로의 프로젝트 id) ----
  { methods: ["POST"], re: new RegExp(`^/projects/${SEG}/clone$`), need: "CREATE_PROJECT", from: "project", global: true },
  { methods: ["DELETE"], re: new RegExp(`^/projects/${SEG}$`), need: "OWNER", from: "project" },
  { methods: ["GET"], re: new RegExp(`^/projects/${SEG}/package$`), need: "OWNER", from: "project" }, // 프로젝트 이전 파일(전체 사본)
  { methods: ["GET"], re: new RegExp(`^/projects/${SEG}/(members|access)$`), need: "READ", from: "project" },
  { methods: WRITE, re: new RegExp(`^/projects/${SEG}/members(/.*)?$`), need: "OWNER", from: "project" },
  { methods: ["GET"], re: new RegExp(`^/projects/${SEG}/member-candidates$`), need: "OWNER", from: "project" },
  { methods: ["POST"], re: new RegExp(`^/projects/${SEG}/change-requests$`), need: "CR_CREATE", from: "project" },
  // 형상 기준선 설정은 승인 권한(기준선은 사업관리부서가 승인하는 기록이다)
  { methods: ["POST"], re: new RegExp(`^/projects/${SEG}/baselines$`), need: "APPROVE", from: "project" },
  { methods: ["GET"], re: new RegExp(`^/projects/${SEG}(/.*)?$`), need: "READ", from: "project" },
  { methods: WRITE, re: new RegExp(`^/projects/${SEG}(/.*)?$`), need: "EDIT", from: "project" },
  // ---- 문서 · 버전 ----
  { methods: ["GET"], re: new RegExp(`^/documents/${SEG}/versions$`), need: "READ", from: "document" },
  { methods: ["POST"], re: new RegExp(`^/documents/${SEG}/versions$`), need: "VERSION_CONFIRM", from: "document" },
  { methods: ["GET"], re: new RegExp(`^/documents/${SEG}/change-control$`), need: "READ", from: "document" },
  { methods: ["GET"], re: new RegExp(`^/document-versions/${SEG}(/(checks|preview|docx|hwpx|workflow|signers))?$`), need: "READ", from: "version" },
  { methods: ["POST"], re: new RegExp(`^/document-versions/${SEG}/exports$`), need: "READ", from: "version" }, // PDF 만들기(읽기성 작업)
  // 작성 중인 문서의 미리보기·내보내기(확정·검토·승인 없이, 읽기 권한)
  { methods: ["GET"], re: new RegExp(`^/documents/${SEG}/(preview|docx|hwpx)$`), need: "READ", from: "document" },
  { methods: ["POST"], re: new RegExp(`^/documents/${SEG}/exports$`), need: "READ", from: "document" },
  { methods: ["POST"], re: new RegExp(`^/document-versions/${SEG}/workflow$`), need: "APPROVE", from: "version" },
  { methods: ["POST"], re: new RegExp(`^/document-versions/${SEG}/signers$`), need: "SIGNERS_MANAGE", from: "version" },
  { methods: ["PATCH", "DELETE"], re: new RegExp(`^/signers/${SEG}$`), need: "SIGNERS_MANAGE", from: "signer" },
  { methods: ["POST"], re: new RegExp(`^/signers/${SEG}/sign$`), need: "SIGN", from: "signer" },
  // ---- 블록 · 절 · 구성 ----
  { methods: ["GET"], re: new RegExp(`^/blocks/${SEG}/(revisions|diagram-image)$`), need: "READ", from: "block" },
  { methods: ["POST"], re: new RegExp(`^/blocks/${SEG}/diagram-preview$`), need: "NONE" }, // 저장하지 않는 시작 코드 생성
  { methods: WRITE, re: new RegExp(`^/blocks/${SEG}(/.*)?$`), need: "EDIT", from: "block" },
  { methods: WRITE, re: new RegExp(`^/sections/${SEG}/blocks(/.*)?$`), need: "EDIT", from: "section" },
  { methods: ["PATCH", "DELETE"], re: new RegExp(`^/units/${SEG}$`), need: "EDIT", from: "unit" },
  { methods: ["PUT"], re: new RegExp(`^/devices/${SEG}/classification$`), need: "EDIT", from: "device" },
  // ---- 추적성 ----
  { methods: ["POST"], re: /^\/traceability-links$/, need: "EDIT", from: "body-requirement" },
  { methods: ["PATCH", "DELETE"], re: new RegExp(`^/traceability-links/${SEG}$`), need: "EDIT", from: "link" },
  // ---- 변경요청 · 기준선 ----
  { methods: ["GET"], re: new RegExp(`^/change-requests/${SEG}(/(decisions|detail-items))?$`), need: "READ", from: "cr" },
  // 사전검토 시작·보완 요구(transitions)와 심의 결정은 변경 결정 권한
  { methods: ["POST"], re: new RegExp(`^/change-requests/${SEG}/(decisions|transitions)$`), need: "CR_DECIDE", from: "cr" },
  { methods: ["POST"], re: new RegExp(`^/change-requests/${SEG}/detail-items$`), need: "EDIT", from: "cr" },
  { methods: ["DELETE"], re: new RegExp(`^/change-requests/${SEG}/detail-items/[^/]+$`), need: "EDIT", from: "cr" },
  { methods: ["PUT"], re: new RegExp(`^/change-requests/${SEG}/impact-analysis$`), need: "EDIT", from: "cr" },
  { methods: ["POST"], re: new RegExp(`^/decisions/${SEG}/opinions$`), need: "CR_OPINION", from: "decision" },
  { methods: ["GET"], re: new RegExp(`^/baselines/${SEG}$`), need: "READ", from: "baseline" },
];

export function classify(method: string, path: string): { rule: Rule; id?: string } | null {
  for (const rule of RULES) {
    if (!rule.methods.includes(method)) continue;
    const m = rule.re.exec(path);
    if (m) return { rule, id: m[1] };
  }
  return null;
}

async function projectOf(kind: LookupKind, id: string | undefined, req: Request): Promise<string | null | undefined> {
  if (kind === "project") return id ?? null;
  const key = kind === "body-requirement" ? "requirement" : kind;
  const resourceId = kind === "body-requirement" ? (req.body as { requirementId?: unknown } | undefined)?.requirementId : id;
  if (typeof resourceId !== "string" || !resourceId) return undefined; // 본문 오류는 라우트가 422로 처리
  const row = (await pool.query(LOOKUPS[key], [resourceId])).rows[0] as { p: string | null } | undefined;
  return row?.p ?? null;
}


/** 사용자의 이 프로젝트에서의 유효 역할과 소유자 여부. 참여자가 아니면 null. */
export async function accessOf(userId: string, globalRole: string, projectId: string): Promise<ProjectAccess | null> {
  if (globalRole === "ADMIN") return { projectId, role: "ADMIN", isOwner: true };
  const row = (await pool.query(`SELECT role, is_owner AS "isOwner" FROM project_members WHERE project_id = $1 AND user_id = $2`, [projectId, userId])).rows[0];
  if (!row) return null;
  return { projectId, role: (row.role ?? globalRole) as UserRole, isOwner: Boolean(row.isOwner) };
}

const deny = (res: Response, status: number, detail: string) => res.status(status).json({ title: status === 404 ? "Not Found" : "Forbidden", status, detail });
const forbidCapability = (res: Response, cap: Capability, role: string) =>
  deny(res, 403, `이 작업은 ${rolesWith(cap).map((r) => ROLE_LABELS[r]).join("·")} 역할만 할 수 있습니다(현재 역할: ${ROLE_LABELS[role as UserRole] ?? role}).`);

/** /projects/:pid/documents/:docId/sections/:sid, /projects/:pid/devices/:deviceId 처럼 경로에 함께 들어간 하위 id가 정말 그 프로젝트의 것인지 확인한다(다른 프로젝트의 id를 끼워 넣는 것을 막는다). */
async function nestedIdsBelong(path: string, projectId: string): Promise<boolean> {
  const doc = path.match(/^\/projects\/[^/]+\/documents\/([^/]+)/);
  if (doc && doc[1] !== "instances") {
    if (!isUuid(doc[1])) return false;
    if (!(await pool.query(`SELECT 1 FROM project_documents WHERE id = $1 AND project_id = $2`, [doc[1], projectId])).rows[0]) return false;
    const section = path.match(/\/sections\/([^/]+)/);
    if (section && section[1] !== "restore") {
      if (!isUuid(section[1])) return false;
      if (!(await pool.query(`SELECT 1 FROM document_sections WHERE id = $1 AND project_document_id = $2`, [section[1], doc[1]])).rows[0]) return false;
    }
  }
  const device = path.match(/^\/projects\/[^/]+\/devices\/([^/]+)/);
  if (device && device[1] !== "import") {
    // 경로는 인코딩된 그대로라(req.path) 한글·공백이 든 식별자는 풀어서 비교한다. 잘못된 인코딩은 거절.
    let deviceId: string;
    try {
      deviceId = decodeURIComponent(device[1]);
    } catch {
      return false;
    }
    if (!(await pool.query(`SELECT 1 FROM devices WHERE id = $1 AND project_id = $2`, [deviceId, projectId])).rows[0]) return false;
  }
  return true;
}

/** requireAuth 뒤에 둔다. */
export async function authorize(req: Request, res: Response, next: NextFunction) {
  try {
    const user = req.user!;
    const found = classify(req.method, req.path.replace(/\/+$/, "") || "/");
    if (!found) return deny(res, 403, "허용되지 않은 경로입니다.");
    const { rule } = found;
    // 경로 조각은 인코딩된 그대로다. 사람이 정한 식별자(장비 id 등)는 풀어서 조회한다(라우트의 req.params와 같은 값). 잘못된 인코딩은 대상 없음.
    let id = found.id;
    try {
      if (id !== undefined) id = decodeURIComponent(id);
    } catch {
      return deny(res, 404, "대상을 찾을 수 없습니다.");
    }
    if (rule.need === "NONE") return next();

    // 전체 역할 기준 능력(프로젝트 만들기)
    if (rule.global && rule.need !== "OWNER" && !can(user.role, rule.need as Capability)) return forbidCapability(res, rule.need as Capability, user.role);

    if (!rule.from) return next(); // 프로젝트와 무관한 전체 역할 기준 능력만 필요
    const projectId = await projectOf(rule.from, id, req);
    if (projectId === undefined) return next();
    if (projectId === null || (rule.from === "project" && !isUuid(projectId))) return deny(res, 404, "대상을 찾을 수 없습니다.");

    const access = await accessOf(user.id, user.role, projectId);
    if (!access) return deny(res, 404, "대상을 찾을 수 없습니다."); // 참여자가 아니면 존재를 알리지 않는다
    req.access = access;
    if (rule.from === "project" && !(await nestedIdsBelong(req.path, projectId))) return deny(res, 404, "대상을 찾을 수 없습니다.");

    if (rule.need === "OWNER") {
      if (!access.isOwner) return deny(res, 403, "프로젝트 소유자 또는 관리자만 할 수 있습니다.");
    } else if (!rule.global && !can(access.role, rule.need)) {
      return forbidCapability(res, rule.need, access.role);
    }
    next();
  } catch (err) {
    next(err);
  }
}
