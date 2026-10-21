import { useState } from "react";
import { ApiError, downloadFile } from "../api/client";

/**
 * 도식 하나를 이미지 파일로 내려받는 버튼(최신 저장본 기준). SVG는 다른 프로그램에서도 글자가 보이는 SVG 글자로, PNG는 화면과 같은 그림을 한글 본문 폭(155mm)·300dpi로.
 * 읽기 권한만 있어도 쓸 수 있으므로 편집 권한으로 막는 fieldset 밖에 둔다.
 */
export function DiagramDownloadButtons({ blockId, name, compact = false }: { blockId: string; name: string; compact?: boolean }) {
  const [busy, setBusy] = useState<"svg" | "png" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function download(format: "svg" | "png") {
    setBusy(format);
    setError(null);
    try {
      await downloadFile(`/blocks/${blockId}/diagram-image?format=${format}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail ?? err.message : "내려받지 못했습니다.");
    } finally {
      setBusy(null);
    }
  }

  const cls = compact ? "btn btn-ghost" : "btn btn-tertiary";
  return (
    <span className="row gap-1">
      <button type="button" className={cls} disabled={busy !== null} aria-label={`${name} SVG로 내려받기`} onClick={() => download("svg")}>
        {compact ? "SVG" : "SVG 내려받기"}
      </button>
      <button type="button" className={cls} disabled={busy !== null} aria-label={`${name} PNG로 내려받기`} onClick={() => download("png")}>
        {busy === "png" ? "PNG 만드는 중…" : compact ? "PNG" : "PNG 내려받기"}
      </button>
      {error && (
        <span role="alert" className="hint text-danger">
          {error}
        </span>
      )}
    </span>
  );
}
