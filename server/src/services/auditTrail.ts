import { NextFunction, Request, Response } from "express";
import { audit } from "./audit";

// 성공한(2xx) 변경 요청 중 감사 대상인 것을 자동으로 기록한다. 라우트마다 기록 코드를 넣지 않아도 되도록 요청 경로로 분류한다.
// (로그인·사용자·프로젝트·참여자 관련 기록은 해당 라우트에서 직접 남긴다.)
const SEG = "([^/]+)";
interface TrailRule {
  method: string;
  re: RegExp;
  action: string;
  targetType: string;
  /** 응답 본문에서 기록에 덧붙일 값 */
  detail?: (req: Request, body: any) => Record<string, unknown>;
}

export const TRAIL: readonly TrailRule[] = [
  { method: "PUT", re: new RegExp(`^/projects/${SEG}/documents$`), action: "DOCUMENTS_SELECTED", targetType: "project", detail: (req) => ({ documents: Array.isArray(req.body) ? req.body.map((d: any) => `${d.documentTypeCode}:${d.action ?? d.status ?? ""}`) : undefined }) },
  { method: "POST", re: new RegExp(`^/projects/${SEG}/documents/instances$`), action: "DOCUMENT_ADDED", targetType: "document", detail: (req) => ({ documentTypeCode: req.body?.documentTypeCode, deviceId: req.body?.deviceId }) },
  { method: "DELETE", re: new RegExp(`^/projects/${SEG}/documents/${SEG}$`), action: "DOCUMENT_DELETED", targetType: "document" },
  { method: "DELETE", re: new RegExp(`^/projects/${SEG}/documents/${SEG}/sections/${SEG}$`), action: "SECTION_REMOVED", targetType: "section", detail: (req) => ({ reason: req.query.reason }) },
  { method: "POST", re: new RegExp(`^/projects/${SEG}/documents/${SEG}/sections/restore$`), action: "SECTION_RESTORED", targetType: "section", detail: (req) => ({ chapterNo: req.body?.chapterNo }) },
  { method: "POST", re: new RegExp(`^/projects/${SEG}/documents/${SEG}/sections/${SEG}/not-applicable$`), action: "SECTION_MARKED_NA", targetType: "section", detail: (req) => ({ reason: req.body?.reason }) },
  { method: "DELETE", re: new RegExp(`^/projects/${SEG}/documents/${SEG}/sections/${SEG}/not-applicable$`), action: "SECTION_NA_CLEARED", targetType: "section" },
  { method: "POST", re: new RegExp(`^/documents/${SEG}/versions$`), action: "VERSION_CONFIRMED", targetType: "document", detail: (req, body) => ({ versionNo: body?.versionNo, versionId: body?.id, changeSummary: req.body?.changeSummary, changeRequestNos: req.body?.changeRequestNos }) },
  { method: "POST", re: new RegExp(`^/document-versions/${SEG}/workflow$`), action: "VERSION_WORKFLOW", targetType: "document_version", detail: (req) => ({ toState: req.body?.toState, comment: req.body?.comment, overrideReason: req.body?.overrideReason }) },
  { method: "POST", re: new RegExp(`^/document-versions/${SEG}/signers$`), action: "SIGNER_ADDED", targetType: "document_version", detail: (req) => ({ role: req.body?.role, name: req.body?.name }) },
  { method: "DELETE", re: new RegExp(`^/signers/${SEG}$`), action: "SIGNER_REMOVED", targetType: "signer" },
  { method: "PATCH", re: new RegExp(`^/signers/${SEG}$`), action: "SIGNER_UPDATED", targetType: "signer", detail: (req) => ({ fields: req.body }) },
  { method: "POST", re: new RegExp(`^/projects/${SEG}/baselines$`), action: "BASELINE_SET", targetType: "baseline", detail: (req, body) => ({ baselineType: req.body?.baselineType, baselineId: body?.id, seq: body?.seq }) },
  { method: "POST", re: new RegExp(`^/decisions/${SEG}/opinions$`), action: "CR_OPINION_ADDED", targetType: "decision", detail: (_req, body) => ({ memberId: body?.memberId, signed: body?.signed }) },
  { method: "PUT", re: new RegExp(`^/change-requests/${SEG}/impact-analysis$`), action: "CR_IMPACT_ANALYSIS", targetType: "change_request", detail: (_req, body) => ({ analystId: body?.analystId }) },
  { method: "POST", re: new RegExp(`^/change-requests/${SEG}/detail-items$`), action: "CR_DETAIL_ADDED", targetType: "change_request", detail: (req) => ({ targetDocumentId: req.body?.targetDocumentId }) },
  { method: "POST", re: new RegExp(`^/signers/${SEG}/sign$`), action: "SIGNED", targetType: "signer", detail: (_req, body) => ({ name: body?.name, role: body?.role }) },
  { method: "DELETE", re: new RegExp(`^/projects/${SEG}/devices/${SEG}$`), action: "DEVICE_DELETED", targetType: "device", detail: (req) => ({ confirmed: req.query.confirm === "true" }) },
  { method: "PATCH", re: new RegExp(`^/projects/${SEG}/devices/${SEG}$`), action: "DEVICE_UPDATED", targetType: "device", detail: (req) => ({ fields: req.body }) },
  { method: "DELETE", re: new RegExp(`^/sections/${SEG}/blocks/${SEG}$`), action: "BLOCK_DELETED", targetType: "block" },
  { method: "POST", re: new RegExp(`^/blocks/${SEG}/diagram-generate$`), action: "DIAGRAM_AI_GENERATED", targetType: "block", detail: (req, body) => ({ diagramType: req.body?.diagramType, model: body?.model, attempts: body?.attempts }) },
  { method: "POST", re: new RegExp(`^/projects/${SEG}/change-requests$`), action: "CR_CREATED", targetType: "change_request", detail: (_req, body) => ({ crNo: body?.crNo, title: body?.title }) },
  { method: "POST", re: new RegExp(`^/change-requests/${SEG}/transitions$`), action: "CR_WORKFLOW", targetType: "change_request", detail: (req) => ({ toStatus: req.body?.toStatus }) },
  { method: "DELETE", re: new RegExp(`^/change-requests/${SEG}/detail-items/${SEG}$`), action: "CR_DETAIL_REMOVED", targetType: "change_request" },
  { method: "POST", re: new RegExp(`^/change-requests/${SEG}/decisions$`), action: "CR_DECIDED", targetType: "change_request", detail: (req) => ({ decision: req.body?.decision }) },
];

/** authorize 뒤에 둔다. 응답이 성공으로 끝나면 해당 동작을 감사 로그에 남긴다. */
export function auditTrail(req: Request, res: Response, next: NextFunction) {
  if (req.method === "GET") return next();
  const path = req.path.replace(/\/+$/, "");
  const rule = TRAIL.find((r) => r.method === req.method && r.re.test(path));
  if (!rule) return next();
  let body: unknown;
  const json = res.json.bind(res);
  res.json = (b: unknown) => {
    body = b;
    return json(b);
  };
  res.on("finish", () => {
    if (res.statusCode >= 400 || !req.user) return;
    const groups = rule.re.exec(path)!.slice(1);
    void audit(
      { id: req.user.id, role: req.user.role },
      rule.action,
      { targetType: rule.targetType, targetId: groups[groups.length - 1], projectId: req.access?.projectId ?? null, detail: rule.detail?.(req, body) },
      req.ip
    );
  });
  next();
}
