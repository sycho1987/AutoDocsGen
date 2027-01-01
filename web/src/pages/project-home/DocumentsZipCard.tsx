import { useState } from "react";
import { downloadFile, errorText } from "../../api/client";
import { useReportForm } from "../../lib/useReportForm";

type Format = "hwpx" | "docx" | "report";

// 문서 탭 "모두 내려받기": 작성 대상 문서를 작성 중인 내용으로 한글·Word·일반보고서(서식이 있는 서버만)로 만들어 zip 하나로 받는다(읽기 권한).
export function DocumentsZipCard({ projectId, count }: { projectId: string; count: number }) {
  const [busy, setBusy] = useState<Format | null>(null);
  const reportForm = useReportForm();
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  async function download(format: Format) {
    setBusy(format);
    setMessage({ error: false, text: `문서 ${count}개를 만드는 중입니다. 문서가 많으면 1분 넘게 걸릴 수 있습니다.` });
    try {
      await downloadFile(`/projects/${projectId}/documents-export?format=${format}`);
      setMessage(null);
    } catch (err) {
      setMessage({ error: true, text: errorText(err, "내려받지 못했습니다.") });
    } finally {
      setBusy(null);
    }
  }
  if (count === 0) return null;
  return (
    <section className="card mb-5" aria-labelledby="docs-zip">
      <h2 id="docs-zip">모두 내려받기</h2>
      <p className="hint">작성 대상 문서 {count}개를 지금 작성 중인 내용으로 만들어 zip 하나로 받습니다(제외한 문서는 빠집니다).</p>
      <div className="row">
        <button type="button" className="btn btn-secondary" disabled={busy !== null} onClick={() => void download("hwpx")}>
          {busy === "hwpx" ? "만드는 중..." : "한글로 모두 내려받기"}
        </button>
        <button type="button" className="btn btn-secondary" disabled={busy !== null} onClick={() => void download("docx")}>
          {busy === "docx" ? "만드는 중..." : "Word로 모두 내려받기"}
        </button>
        {reportForm && (
          <button type="button" className="btn btn-secondary" disabled={busy !== null} onClick={() => void download("report")}>
            {busy === "report" ? "만드는 중..." : "일반보고서로 모두 내려받기"}
          </button>
        )}
      </div>
      {reportForm && <p className="hint mt-2">일반보고서는 기관 서식의 한글 파일입니다. 한글에서 채울 빈칸과 장절번호를 확인할 곳이 zip 안의 확인할_곳.txt에 들어 있습니다.</p>}
      {message && (
        <p role={message.error ? "alert" : "status"} className={message.error ? "text-danger mt-2" : "hint mt-2"}>
          {message.text}
        </p>
      )}
    </section>
  );
}
