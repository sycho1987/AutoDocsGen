import { useState } from "react";
import { AuthImage } from "../../../components/AuthImage";
import type { ContentBlock } from "../../../api/types";
import { FileUploadButton } from "../../../components/FileUploadButton";
import { CaptionRow } from "./CaptionRow";
import { useUnsavedChanges } from "../../../lib/unsavedChanges";

export function ImageBlockBody({
  block,
  busy,
  onSaveCaption,
  onUpload,
}: {
  block: ContentBlock;
  busy: boolean;
  onSaveCaption: (caption: string) => void;
  onUpload: (file: File, caption: string) => void;
}) {
  const payload = (block.latestRevision?.payload ?? {}) as { assetUrl?: string; caption?: string };
  const [caption, setCaption] = useState(payload.caption ?? "");
  useUnsavedChanges(caption !== (payload.caption ?? ""));
  return (
    <div className="stack mt-2">
      {payload.assetUrl && (
        <div className="image-frame">
          <AuthImage assetUrl={payload.assetUrl} alt={payload.caption ?? ""} />
        </div>
      )}
      <CaptionRow
        placeholder="그림 캡션 (예: 하드웨어/소프트웨어 연계 구조도)"
        caption={caption}
        busy={busy}
        onChange={setCaption}
        onSave={onSaveCaption}
      />
      <span className="hint">캡션은 "그림 N. ○○○" 형태로 그림 아래에 자동 번호와 함께 표시됩니다.</span>
      <FileUploadButton accept="image/*" disabled={busy} label="이미지 선택" onFile={(file) => onUpload(file, caption)} />
    </div>
  );
}
