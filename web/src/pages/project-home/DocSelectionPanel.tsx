import { useState } from "react";
import type { ControlLevel, DocumentTypeTemplate, ProjectDocument } from "../../api/types";
import { EditFooter } from "../../components/EditCard";
import { TailoringTable } from "../../components/TailoringTable";
import { buildTailoringPayload, choicesFromDocuments, validateChoices, type TailoringChoices } from "../../lib/tailoring";

export function DocSelectionPanel({
  controlLevel,
  docTypes,
  documents,
  busy,
  onSave,
  onCancel,
}: {
  onCancel: () => void;
  /** 프로젝트의 절차 적용 수준. docTypes는 이 수준에 맞춘 규칙이다. */
  controlLevel: ControlLevel;
  docTypes: DocumentTypeTemplate[];
  documents: ProjectDocument[];
  busy: boolean;
  onSave: (payload: ReturnType<typeof buildTailoringPayload>) => void;
}) {
  if (docTypes.length === 0) return <p>불러오는 중...</p>;
  return <DocSelectionForm controlLevel={controlLevel} docTypes={docTypes} documents={documents} busy={busy} onSave={onSave} onCancel={onCancel} />;
}

function DocSelectionForm({ controlLevel, docTypes, documents, busy, onSave, onCancel }: React.ComponentProps<typeof DocSelectionPanel>) {
  const [initial] = useState(() => choicesFromDocuments(docTypes, documents));
  const [choices, setChoices] = useState<TailoringChoices>(initial);
  const errors = validateChoices(docTypes, choices, initial);
  const hasErrors = Object.keys(errors).length > 0;

  return (
    <div className="stack mb-3">
      {controlLevel === "FLEXIBLE" ? (
        <p className="hint">
          유연 프로젝트는 <strong>SRS·SDD·STD</strong>만 제외할 수 없고, 나머지 문서는 사유 없이 고르거나 뺄 수 있습니다. SDP를 빼면 테일러링 결과는 이 화면에만
          남습니다. 이미 작성 중인 문서는 제외해도 내용이 지워지지 않고, 다시 작성으로 바꾸면 이어서 작성할 수 있습니다.
        </p>
      ) : (
      <p className="hint">
        매뉴얼 테일러링 지침에 따라 <strong>필수 규격화 대상</strong>은 제외할 수 없고(IDD·DBDD는 SDD에, SIG는 SPS에 포함하는 경우만 별도 작성 생략 가능),
        기본 작성 대상을 제외하거나 포함할 때는 사유를 남겨야 합니다. 이 결과는 SDP 3.2 표에 자동으로 반영됩니다. 이미 작성 중인 문서는
        제외해도 내용이 지워지지 않고, 다시 작성으로 바꾸면 이어서 작성할 수 있습니다.
      </p>
      )}
      <TailoringTable
        level={controlLevel}
        docTypes={docTypes}
        choices={choices}
        initial={initial}
        errors={errors}
        onChange={(code, patch) => setChoices((prev) => ({ ...prev, [code]: { ...prev[code], ...patch } }))}
      />
      <EditFooter busy={busy} saveDisabled={hasErrors} onSave={() => onSave(buildTailoringPayload(docTypes, choices, documents))} onCancel={onCancel} />
    </div>
  );
}
