import { useState } from "react";
import type { ControlLevel, DocumentTypeTemplate, ProjectDocument } from "../../api/types";
import { ReasonAi } from "../../components/ReasonAi";
import { EditFooter } from "../../components/EditCard";
import { TailoringTable } from "../../components/TailoringTable";
import { buildTailoringPayload, choicesFromDocuments, validateChoices, type TailoringChoices } from "../../lib/tailoring";

export function DocSelectionPanel({
  projectId,
  controlLevel,
  docTypes,
  documents,
  busy,
  onSave,
  onCancel,
}: {
  projectId: string;
  onCancel: () => void;
  /** 프로젝트의 절차 적용 수준. docTypes는 이 수준에 맞춘 규칙이다. */
  controlLevel: ControlLevel;
  docTypes: DocumentTypeTemplate[];
  documents: ProjectDocument[];
  busy: boolean;
  onSave: (payload: ReturnType<typeof buildTailoringPayload>) => void;
}) {
  if (docTypes.length === 0) return <p>불러오는 중...</p>;
  return <DocSelectionForm projectId={projectId} controlLevel={controlLevel} docTypes={docTypes} documents={documents} busy={busy} onSave={onSave} onCancel={onCancel} />;
}

function DocSelectionForm({ projectId, controlLevel, docTypes, documents, busy, onSave, onCancel }: React.ComponentProps<typeof DocSelectionPanel>) {
  const [initial] = useState(() => choicesFromDocuments(docTypes, documents));
  const [choices, setChoices] = useState<TailoringChoices>(initial);
  const errors = validateChoices(docTypes, choices, initial);
  const left = docTypes.filter((t) => choices[t.code].mode !== "WRITE");
  const [asked, setAsked] = useState("");
  const target = left.find((t) => t.code === asked) ?? left.find((t) => !choices[t.code].note.trim()) ?? left[0];
  const hasErrors = Object.keys(errors).length > 0;

  return (
    <div className="stack mb-3">
      {controlLevel === "FLEXIBLE" ? (
        <p className="hint">
          유연 프로젝트는 <strong>SRS·SDD·통합시험 문서</strong>를 빼려면 사유를 남기고, 나머지 문서는 사유 없이 고르거나 뺄 수 있습니다. SDP를 빼면 테일러링 결과는 이 화면에만
          남습니다. 이미 작성 중인 문서는 제외해도 내용이 지워지지 않고, 다시 작성으로 바꾸면 이어서 작성할 수 있습니다.
        </p>
      ) : (
      <p className="hint">
        <strong>필수 규격화 대상</strong>은 규정상 표시이고 작성 여부는 사업에서 정합니다(IDD·DBDD는 SDD에, SVD·SIG는 SPS에 포함할 수 있음).
        필수 규격화 대상이나 기본 작성 대상을 제외하거나 포함할 때는 사유를 남겨야 합니다. 이 결과는 SDP 3.2 표에 자동으로 반영됩니다. 이미 작성 중인 문서는
        제외해도 내용이 지워지지 않고, 다시 작성으로 바꾸면 이어서 작성할 수 있습니다.
      </p>
      )}
      <TailoringTable
        level={controlLevel}
        docTypes={docTypes}
        choices={choices}
        errors={errors}
        onChange={(code, patch) => setChoices((prev) => ({ ...prev, [code]: { ...prev[code], ...patch } }))}
      />
      {target && (
          <ReasonAi
            key={target.code}
            path={`/projects/${projectId}/ai-document-reason`}
            body={{ documentTypeCode: target.code, action: choices[target.code].mode === "MERGE" ? "merge" : "exclude" }}
            note={choices[target.code].note}
            onPick={(note) => {
              setAsked(target.code);
              setChoices((prev) => ({ ...prev, [target.code]: { ...prev[target.code], note } }));
            }}
          >
            <div className="field">
              <label htmlFor="reason-ai-doc">사유를 쓸 문서</label>
              <select id="reason-ai-doc" className="select" value={target.code} onChange={(e) => setAsked(e.target.value)}>
                {left.map((t) => (
                  <option key={t.code} value={t.code}>
                    {t.code} {t.nameKr}
                  </option>
                ))}
              </select>
            </div>
          </ReasonAi>
      )}
      <EditFooter busy={busy} saveDisabled={hasErrors} onSave={() => onSave(buildTailoringPayload(docTypes, choices, documents))} onCancel={onCancel} />
    </div>
  );
}
