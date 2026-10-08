import { useState } from "react";
import { downloadFile } from "../../api/client";
import type { DocumentVersion, ExportJob } from "../../api/types";

export function ExportPanel({
  latestVersion,
  exportJob,
  busy,
  onPreview,
  onExport,
  onSlidesError,
}: {
  latestVersion: DocumentVersion | null;
  exportJob: ExportJob | null;
  busy: boolean;
  onPreview: (versionId: string) => void;
  onExport: (versionId: string) => void;
  onSlidesError: (message: string) => void;
}) {
  const [theme, setTheme] = useState("midnight");
  const [slidesBusy, setSlidesBusy] = useState(false);
  const [officeBusy, setOfficeBusy] = useState<"docx" | "hwpx" | null>(null);
  if (!latestVersion) {
    return <div className="empty-state">확정된 버전이 있어야 미리보기·내보내기를 사용할 수 있습니다.</div>;
  }
  return (
    <div className="card">
      <div className="row">
        <button className="btn btn-secondary" disabled={busy} onClick={() => onPreview(latestVersion.id)}>
          {latestVersion.versionNo} HTML 미리보기
        </button>
        <button className="btn btn-secondary" disabled={busy} onClick={() => onExport(latestVersion.id)}>
          PDF로 내보내기
        </button>
      </div>
      <div className="row mt-2">
        {(
          [
            ["hwpx", "한글(HWPX)로 내보내기"],
            ["docx", "Word(DOCX)로 내보내기"],
          ] as const
        ).map(([ext, label]) => (
          <button
            key={ext}
            className="btn btn-secondary"
            disabled={busy || officeBusy !== null}
            onClick={async () => {
              setOfficeBusy(ext);
              try {
                await downloadFile(`/document-versions/${latestVersion.id}/${ext}`, `${latestVersion.versionNo}.${ext}`);
              } catch (err) {
                onSlidesError(err instanceof Error ? err.message : "문서를 만들지 못했습니다.");
              } finally {
                setOfficeBusy(null);
              }
            }}
          >
            {officeBusy === ext ? "만드는 중..." : label}
          </button>
        ))}
      </div>
      <span className="hint">한글·Word에서 열 때 다시 조판되므로 쪽 나눔과 목차 쪽번호는 PDF와 다를 수 있습니다. 그림·도식은 이미지로 들어갑니다.</span>
      <div className="row mt-2">
        <select className="select" aria-label="발표자료 테마" value={theme} onChange={(e) => setTheme(e.target.value)}>
          <option value="midnight">미드나이트 (어두운 표지)</option>
          <option value="light">라이트 (밝고 단순)</option>
        </select>
        <button
          className="btn btn-secondary"
          disabled={busy || slidesBusy}
          onClick={async () => {
            setSlidesBusy(true);
            try {
              await downloadFile(`/document-versions/${latestVersion.id}/slides?theme=${theme}`, `발표자료_${latestVersion.versionNo}.pptx`);
            } catch (err) {
              onSlidesError(err instanceof Error ? err.message : "발표자료를 만들지 못했습니다.");
            } finally {
              setSlidesBusy(false);
            }
          }}
        >
          {slidesBusy ? "발표자료 만드는 중..." : "발표자료(PPTX)로 내보내기"}
        </button>
      </div>
      <span className="hint">확정 버전의 절 구조대로 슬라이드를 만듭니다. 텍스트는 요점으로 줄이므로 PowerPoint에서 다듬어 쓰세요.</span>
      {exportJob && (
        <div className="row mt-2">
          {exportJob.status === "DONE" && exportJob.downloadUrl ? (
            <button
              className="btn btn-primary"
              onClick={() =>
                downloadFile(exportJob.downloadUrl!, `${latestVersion.versionNo}.pdf`).catch((err) => onSlidesError(err instanceof Error ? err.message : "PDF를 내려받지 못했습니다."))
              }
            >
              PDF 다운로드
            </button>
          ) : exportJob.status === "FAILED" ? (
            <span className="hint">내보내기 실패: {exportJob.error}</span>
          ) : (
            <span className="hint">PDF 생성 중... ({exportJob.status})</span>
          )}
        </div>
      )}
    </div>
  );
}
