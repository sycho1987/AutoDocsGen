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
  { method: "POST", re: new RegExp(`^/documents/${SEG}/versions$`), action: "VERSION_CONFIRMED", targetType: "document", detail: (req, body) => ({ versionNo: body?.versionNo, versionId: body?.id, changeSummary: req.body?.changeSummary}) },
  { method: "POST", re: new RegExp(`^/documents/${SEG}/signers$`), action: "SIGNER_ADDED", targetType: "document", detail: (req) => ({ role: req.body?.role, name: req.body?.name }) },
  { method: "DELETE", re: new RegExp(`^/document-signers/${SEG}$`), action: "SIGNER_REMOVED", targetType: "signer" },
  { method: "PATCH", re: new RegExp(`^/document-signers/${SEG}$`), action: "SIGNER_UPDATED", targetType: "signer", detail: (req) => ({ fields: req.body }) },
  { method: "DELETE", re: new RegExp(`^/projects/${SEG}/devices/${SEG}$`), action: "DEVICE_DELETED", targetType: "device", detail: (req) => ({ confirmed: req.query.confirm === "true" }) },
  { method: "PATCH", re: new RegExp(`^/projects/${SEG}/devices/${SEG}$`), action: "DEVICE_UPDATED", targetType: "device", detail: (req) => ({ fields: req.body }) },
  { method: "DELETE", re: new RegExp(`^/sections/${SEG}/blocks/${SEG}$`), action: "BLOCK_DELETED", targetType: "block" },
  { method: "POST", re: new RegExp(`^/projects/${SEG}/external-libraries$`), action: "LIBRARY_ADDED", targetType: "library", detail: (req, body) => ({ code: body?.code, name: req.body?.name }) },
  { method: "PATCH", re: new RegExp(`^/external-libraries/${SEG}$`), action: "LIBRARY_UPDATED", targetType: "library", detail: (req) => ({ fields: req.body }) },
  { method: "DELETE", re: new RegExp(`^/external-libraries/${SEG}$`), action: "LIBRARY_DELETED", targetType: "library" },
  { method: "DELETE", re: new RegExp(`^/artifact-files/${SEG}$`), action: "ARTIFACT_FILE_DELETED", targetType: "file" },
  { method: "POST", re: new RegExp(`^/projects/${SEG}/artifact-files/import$`), action: "ARTIFACT_FILES_REPLACED", targetType: "project", detail: (req, body) => ({ deviceId: req.body?.deviceId, kind: req.body?.kind, importedCount: body?.importedCount }) },
  { method: "POST", re: new RegExp(`^/projects/${SEG}/requirements/${SEG}/ai-review$`), action: "REQUIREMENT_AI_REVIEWED", targetType: "requirement", detail: (req, body) => ({ aspect: req.body?.aspect, model: body?.model }) },
  { method: "POST", re: new RegExp(`^/projects/${SEG}/requirements/${SEG}/ai-decisions$`), action: "AI_SUGGESTION_DECIDED", targetType: "requirement", detail: (req) => ({ kind: req.body?.kind, decision: req.body?.decision }) },
  // AI 도우미를 쓴 사실과 모델만 남긴다(보낸 글과 제안은 남기지 않는다).
  ...(
    [
      [`^/projects/${SEG}/requirements/${SEG}/ai-impact$`, "requirement", "change-impact"],
      [`^/sections/${SEG}/ai-draft$`, "section", "section-draft"],
      [`^/sections/${SEG}/ai-check$`, "section", "section-check"],
      [`^/documents/${SEG}/ai-change-summary$`, "document", "change-summary"],
      [`^/projects/${SEG}/milestones/${SEG}/ai-questions$`, "milestone", "review-questions"],
      [`^/projects/${SEG}/ai-consistency$`, "project", "consistency"],
      [`^/projects/${SEG}/test-cases/${SEG}/ai-draft$`, "test", "test-draft"],
      [`^/projects/${SEG}/ai-extract-requirements$`, "project", "requirement-extract"],
      [`^/projects/${SEG}/requirements/${SEG}/ai-derive$`, "requirement", "requirement-derive"],
      [`^/projects/${SEG}/hwp-import/ai-headers$`, "project", "hwp-headers"],
      [`^/projects/${SEG}/ai-describe-code$`, "project", "function-desc"],
      [`^/projects/${SEG}/ai-ask$`, "project", "ask-docs"],
      [`^/blocks/${SEG}/ai-caption$`, "block", "caption-draft"],
      [`^/sections/${SEG}/ai-reason$`, "section", "reason-draft"],
      [`^/projects/${SEG}/ai-document-reason$`, "project", "reason-draft"],
      [`^/projects/${SEG}/ai-terms$`, "project", "glossary-draft"],
    ] as const
  ).map(([re, targetType, feature]): TrailRule => ({ method: "POST", re: new RegExp(re), action: "AI_ASSIST_USED", targetType, detail: (_req, body) => ({ feature, model: body?.model }) })),
  { method: "POST", re: new RegExp(`^/blocks/${SEG}/diagram-generate$`), action: "DIAGRAM_AI_GENERATED", targetType: "block", detail: (req, body) => ({ diagramType: req.body?.diagramType, model: body?.model, attempts: body?.attempts }) },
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
