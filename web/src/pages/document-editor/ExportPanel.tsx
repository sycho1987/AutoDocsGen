import { useState } from "react";
import { downloadFile, fetchBytes } from "../../api/client";
import { HwpPreview } from "../../components/HwpPreview";
import type { DocumentVersion, ExportJob } from "../../api/types";

// 미리보기·내보내기는 확정·검토·승인 없이도 쓸 수 있다. 기본 대상은 "지금 작성 중인 내용"이고,
// 확정한 버전이 있으면 그 버전(저장 당시 내용)을 고를 수 있다.
const DRAFT = "draft";

export function ExportPanel({
  documentId,
  latestVersion,
  exportJob,
  busy,
  onPreview,
  onExport,
  onSlidesError,
}: {
  documentId: string;
  latestVersion: DocumentVersion | null;
  exportJob: ExportJob | null;
  busy: boolean;
  onPreview: (base: string) => void;
  onExport: (base: string) => void;
  onSlidesError: (message: string) => void;
}) {
  const [target, setTarget] = useState(DRAFT);
  const [theme, setTheme] = useState("midnight");
  const [slidesBusy, setSlidesBusy] = useState(false);
  const [officeBusy, setOfficeBusy] = useState<"docx" | "hwpx" | null>(null);
  const [hwpPreview, setHwpPreview] = useState(false);

  const useVersion = target !== DRAFT && latestVersion !== null;
  const base = useVersion ? `/document-versions/${latestVersion.id}` : `/documents/${documentId}`;
  const label = useVersion ? latestVersion.versionNo : "작성 중";
  const fileBase = useVersion ? latestVersion.versionNo : "작성중";

  return (
    <div className="card">
      <div className="field mb-3">
        <label htmlFor="export-target">내보낼 내용</label>
        <select id="export-target" className="select" value={useVersion ? target : DRAFT} onChange={(e) => setTarget(e.target.value)}>
          <option value={DRAFT}>지금 작성 중인 내용</option>
          {latestVersion && <option value={latestVersion.id}>{latestVersion.versionNo} (확정한 버전)</option>}
        </select>
        {!useVersion && <span className="hint">확정·검토·승인 전에도 내보낼 수 있습니다. 버전은 확정하지 않은 상태로 표시되고, 이력서 끝에 "작성 중(미확정)" 행이 붙습니다. 서명란은 가장 최근 확정 버전의 것을 씁니다.</span>}
      </div>
      <div className="row">
        <button className="btn btn-tertiary" disabled={busy} onClick={() => onPreview(base)}>
          {label} HTML 미리보기
        </button>
        <button className="btn btn-tertiary" disabled={busy} onClick={() => onExport(base)}>
          PDF로 내보내기
        </button>
      </div>
      <div className="row mt-2">
        {(
          [
            ["hwpx", "한글(HWPX) 내보내기"],
            ["docx", "Word(DOCX) 내보내기"],
          ] as const
        ).map(([ext, text]) => (
          <button
            key={ext}
            className="btn btn-tertiary"
            disabled={busy || officeBusy !== null}
            onClick={async () => {
              setOfficeBusy(ext);
              try {
                await downloadFile(`${base}/${ext}`, `${fileBase}.${ext}`);
              } catch (err) {
                onSlidesError(err instanceof Error ? err.message : "문서를 만들지 못했습니다.");
              } finally {
                setOfficeBusy(null);
              }
            }}
          >
            {officeBusy === ext ? "만드는 중..." : text}
          </button>
        ))}
      </div>
      <div className="row mt-2">
        <button className="btn btn-tertiary" disabled={busy} onClick={() => setHwpPreview(true)}>
          {label} 한글(HWPX) 미리보기
        </button>
      </div>
      {hwpPreview && <HwpPreview title={`한글 미리보기 — ${label}`} load={() => fetchBytes(`${base}/hwpx`)} onClose={() => setHwpPreview(false)} />}
      <span className="hint">한글·Word에서 열 때 다시 조판되므로 쪽 나눔과 목차 쪽번호는 PDF와 다를 수 있습니다. 그림·도식은 이미지로 들어갑니다.</span>
      <div className="row mt-2">
        <select className="select" aria-label="발표자료 테마" value={theme} onChange={(e) => setTheme(e.target.value)}>
          <option value="midnight">미드나이트 (어두운 표지)</option>
          <option value="light">라이트 (밝고 단순)</option>
        </select>
        <button
          className="btn btn-tertiary"
          disabled={busy || slidesBusy}
          onClick={async () => {
            setSlidesBusy(true);
            try {
              await downloadFile(`${base}/slides?theme=${theme}`, `발표자료_${fileBase}.pptx`);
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
      <span className="hint">문서의 절 구조대로 슬라이드를 만듭니다. 텍스트는 요점으로 줄이므로 PowerPoint에서 다듬어 쓰세요.</span>
      {exportJob && (
        <div className="row mt-2">
          {exportJob.status === "DONE" && exportJob.downloadUrl ? (
            <button
              className="btn btn-primary"
              onClick={() => downloadFile(exportJob.downloadUrl!, `${fileBase}.pdf`).catch((err) => onSlidesError(err instanceof Error ? err.message : "PDF를 내려받지 못했습니다."))}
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
