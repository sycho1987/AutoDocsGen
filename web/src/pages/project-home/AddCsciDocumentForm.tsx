import { useState } from "react";
import type { Device, DocumentTypeTemplate } from "../../api/types";

export function AddCsciDocumentForm({
  docTypes,
  devices,
  busy,
  onAdd,
}: {
  docTypes: DocumentTypeTemplate[];
  devices: Device[];
  busy: boolean;
  onAdd: (documentTypeCode: string, deviceId: string) => void;
}) {
  const [documentTypeCode, setDocumentTypeCode] = useState("");
  const [deviceId, setDeviceId] = useState("");

  if (devices.length === 0) {
    return <p className="hint">CSCI별로 문서를 추가하려면 먼저 위에서 CSCI/장비를 등록하세요.</p>;
  }

  return (
    <div className="row">
      <select className="select" aria-label="추가할 문서 종류" value={documentTypeCode} onChange={(e) => setDocumentTypeCode(e.target.value)}>
        <option value="">문서종류 선택</option>
        {docTypes.map((t) => (
          <option key={t.code} value={t.code}>
            {t.code} · {t.nameKr}
          </option>
        ))}
      </select>
      <select className="select" aria-label="문서를 만들 CSCI/장비" value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
        <option value="">CSCI/장비 선택</option>
        {devices.map((d) => (
          <option key={d.id} value={d.id}>
            {d.id} · {d.name}
          </option>
        ))}
      </select>
      <button
        className="btn btn-primary"
        disabled={busy || !documentTypeCode || !deviceId}
        onClick={() => {
          onAdd(documentTypeCode, deviceId);
          setDocumentTypeCode("");
          setDeviceId("");
        }}
      >
        + CSCI별 문서 추가
      </button>
    </div>
  );
}
