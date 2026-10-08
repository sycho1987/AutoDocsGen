import { useState } from "react";
import type { DocumentTypeTemplate, ProjectDocument } from "../../api/types";
import { EditFooter } from "../../components/EditCard";
import { TailoringTable } from "../../components/TailoringTable";
import { buildTailoringPayload, choicesFromDocuments, validateChoices, type TailoringChoices } from "../../lib/tailoring";

export function DocSelectionPanel({
  docTypes,
  documents,
  busy,
  onSave,
  onCancel,
}: {
  onCancel: () => void;
  docTypes: DocumentTypeTemplate[];
  documents: ProjectDocument[];
  busy: boolean;
  onSave: (payload: ReturnType<typeof buildTailoringPayload>) => void;
}) {
  if (docTypes.length === 0) return <p>불러오는 중...</p>;
  return <DocSelectionForm docTypes={docTypes} documents={documents} busy={busy} onSave={onSave} onCancel={onCancel} />;
}

function DocSelectionForm({ docTypes, documents, busy, onSave, onCancel }: React.ComponentProps<typeof DocSelectionPanel>) {
  const [initial] = useState(() => choicesFromDocuments(docTypes, documents));
  const [choices, setChoices] = useState<TailoringChoices>(initial);
  const errors = validateChoices(docTypes, choices, initial);
  const hasErrors = Object.keys(errors).length > 0;

  return (
    <div className="stack mb-3">
      <p className="hint">
        매뉴얼 테일러링 지침에 따라 <strong>필수 규격화 대상</strong>은 제외할 수 없고(IDD·DBDD는 SDD에, SIG는 SPS에 포함하는 경우만 별도 작성 생략 가능),
        기본 작성 대상을 제외하거나 포함할 때는 사유를 남겨야 합니다. 이 결과는 SDP 3.2 표에 자동으로 반영됩니다. 이미 작성 중인 문서는
        제외해도 내용이 지워지지 않고, 다시 작성으로 바꾸면 이어서 작성할 수 있습니다.
      </p>
      <TailoringTable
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
