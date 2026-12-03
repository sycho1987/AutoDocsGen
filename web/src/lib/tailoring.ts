import type { DocumentTypeTemplate, ProjectDocument } from "../api/types";

/** 산출물 하나에 대한 선택: 작성 / 제외 / (mergeableInto 문서에) 포함 */
export type TailoringMode = "WRITE" | "EXCLUDE" | "MERGE";

export interface TailoringChoice {
  mode: TailoringMode;
  note: string;
  substitute: string;
}

export type TailoringChoices = Record<string, TailoringChoice>;

const blank = (mode: TailoringMode): TailoringChoice => ({ mode, note: "", substitute: "" });

/** 새 프로젝트: 기본 작성 대상만 작성으로 시작한다. */
export function defaultChoices(docTypes: DocumentTypeTemplate[]): TailoringChoices {
  return Object.fromEntries(docTypes.map((t) => [t.code, blank(t.defaultTarget ? "WRITE" : "EXCLUDE")]));
}

/** 기존 프로젝트: 저장된 프로젝트 공통 문서 상태에서 시작한다. 문서가 아직 없으면 제외로 본다. */
export function choicesFromDocuments(docTypes: DocumentTypeTemplate[], documents: ProjectDocument[]): TailoringChoices {
  const common = new Map(documents.filter((d) => !d.deviceId).map((d) => [d.documentTypeCode, d]));
  const codeById = new Map(documents.map((d) => [d.id, d.documentTypeCode]));
  return Object.fromEntries(
    docTypes.map((t) => {
      const doc = common.get(t.code);
      if (!doc || doc.status === "TAILORED_OUT") {
        const merged = doc?.mergedIntoDocumentId ? codeById.get(doc.mergedIntoDocumentId) : undefined;
        return [t.code, { mode: merged ? "MERGE" : "EXCLUDE", note: doc?.tailoringNote ?? "", substitute: doc?.tailoringSubstitute ?? "" }];
      }
      return [t.code, { mode: "WRITE", note: doc.tailoringNote ?? "", substitute: doc.tailoringSubstitute ?? "" }];
    })
  );
}

/**
 * 서버(services/tailoring.ts)와 같은 규칙으로 미리 검사해 문제가 있는 문서의 안내 문구를 돌려준다.
 * 이미 제외 상태로 저장돼 있던 문서는 그대로 두면 문제 삼지 않는다(서버도 새로 제외하는 항목만 검사한다).
 */
export function validateChoices(
  docTypes: DocumentTypeTemplate[],
  choices: TailoringChoices,
  initial: TailoringChoices
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const t of docTypes) {
    const c = choices[t.code];
    if (c.mode === "WRITE") continue;
    const wasExcluded = initial[t.code]?.mode !== "WRITE";
    if (c.mode === "MERGE") {
      if (!t.mergeableInto) errors[t.code] = "다른 문서에 포함할 수 없는 문서입니다.";
      else if (choices[t.mergeableInto]?.mode !== "WRITE") errors[t.code] = `${t.mergeableInto}가 작성 대상이어야 포함할 수 있습니다.`;
    }
    // 필수 규격화 대상(유연이면 필수 문서)도 뺄 수 있다(작성 여부는 사용자가 정한다). 기본 작성 대상이므로 사유를 남긴다.
    if (!errors[t.code] && t.defaultTarget && !wasExcluded && !c.note.trim()) {
      errors[t.code] = t.standardizationRequired ? "규정상 필수 문서를 제외·포함하려면 사유를 입력하세요." : "기본 작성 대상을 제외·포함하려면 사유를 입력하세요.";
    }
  }
  return errors;
}

/** PUT /projects/:id/documents 본문. 이미 작성 중인 문서는 기존 진행 상태를 유지한다. */
export function buildTailoringPayload(
  docTypes: DocumentTypeTemplate[],
  choices: TailoringChoices,
  existing: ProjectDocument[] = []
) {
  const statusByCode = new Map(existing.filter((d) => !d.deviceId).map((d) => [d.documentTypeCode, d.status]));
  return docTypes.map((t) => {
    const c = choices[t.code];
    if (c.mode === "WRITE") {
      const prev = statusByCode.get(t.code);
      return { documentTypeCode: t.code, status: prev && prev !== "TAILORED_OUT" ? prev : "PLANNED", tailoringNote: c.note.trim() || undefined };
    }
    return {
      documentTypeCode: t.code,
      status: "TAILORED_OUT",
      tailoringNote: c.note.trim() || undefined,
      tailoringSubstitute: c.mode === "EXCLUDE" ? c.substitute.trim() || undefined : undefined,
      mergedIntoDocumentTypeCode: c.mode === "MERGE" ? t.mergeableInto ?? undefined : undefined,
    };
  });
}
