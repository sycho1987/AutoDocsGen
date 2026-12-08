import { useState, type ChangeEvent } from "react";

/**
 * KRDS file_upload 컴포넌트 패턴(숨김 input + "파일 선택" 버튼 label + 파일명 표시)을 따르는
 * 공용 파일 업로드 컨트롤. 브라우저 기본 <input type="file"> 테두리 대신 .btn 스타일을 사용한다.
 */
export function FileUploadButton({
  accept,
  disabled,
  label = "파일 선택",
  onFile,
  onFiles,
}: {
  accept: string;
  disabled?: boolean;
  label?: string;
  onFile?: (file: File) => void;
  /** 여러 파일을 한 번에 고르게 한다 */
  onFiles?: (files: File[]) => void;
}) {
  const [fileName, setFileName] = useState<string | null>(null);

  return (
    <div className="file-upload-row">
      <label className="btn btn-tertiary" style={{ cursor: disabled ? "not-allowed" : "pointer" }}>
        {label}
        <input
          type="file"
          accept={accept}
          disabled={disabled}
          multiple={!!onFiles}
          className="hidden"
          onChange={(e: ChangeEvent<HTMLInputElement>) => {
            const files = [...(e.target.files ?? [])];
            if (files.length) {
              setFileName(files.length > 1 ? `${files[0].name} 외 ${files.length - 1}개` : files[0].name);
              onFile?.(files[0]);
              onFiles?.(files);
            }
            e.target.value = "";
          }}
 />
      </label>
      <span className="hint">{fileName ?? "선택된 파일 없음"}</span>
    </div>
  );
}
