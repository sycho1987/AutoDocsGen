import { useState } from "react";
import { ApiError, downloadFile } from "../../api/client";
import type { ImportReport } from "../../api/types";
import { EditCard } from "../../components/EditCard";
import { ProjectImportDialog } from "../../components/ProjectImportDialog";

// 프로젝트 홈 "프로젝트 이전" 카드: 이 프로젝트를 파일(zip)로 내보내 다른 설치(기관·업체)로 옮기거나, 같은 프로젝트에서 나온 사본의 파일을 합친다.
// 파일에는 문서 내용·이미지·버전·작성자 명단·추적성·참여자·감사 기록이 모두 들어간다. 소유자(또는 관리자)만 쓸 수 있다.
export function TransferCard({ projectId, projectName, isOwner, onMerged }: { projectId: string; projectName: string; isOwner: boolean; onMerged: (report: ImportReport) => void }) {
  const [exporting, setExporting] = useState(false);
  const [merging, setMerging] = useState(false);
  const [message, setMessage] = useState<{ kind: "error" | "info"; text: string } | null>(null);

  async function exportPackage() {
    setExporting(true);
    setMessage(null);
    try {
      await downloadFile(`/projects/${projectId}/package`);
      setMessage({ kind: "info", text: "이전 파일을 내려받았습니다. 파일에는 프로젝트의 모든 내용이 들어 있으니 보안 규정에 맞는 매체와 방법으로 옮기세요." });
    } catch (err) {
      setMessage({ kind: "error", text: err instanceof ApiError ? err.detail ?? err.message : "내보내지 못했습니다." });
    } finally {
      setExporting(false);
    }
  }

  return (
    <EditCard
      anchorId="card-transfer"
      title="프로젝트 이전"
      hint="여러 기관·업체에 설치된 서버 사이에서 이 프로젝트의 작성 현황을 옮깁니다. 내보낸 파일(zip)을 다른 서버의 [이전 파일 가져오기]로 가져오면 같은 내용의 새 프로젝트가 만들어지고, 이후 양쪽에서 작업한 내용은 [이전 파일 합치기]로 다시 합칠 수 있습니다."
      editing={false}
    >
      {!isOwner && <p className="hint mb-3">프로젝트 소유자(또는 관리자)만 이전 파일을 내보내거나 합칠 수 있습니다.</p>}
      <div className="row gap-3 mb-3">
        <button type="button" className="btn btn-primary" disabled={!isOwner || exporting} onClick={exportPackage}>
          {exporting ? "만드는 중…" : "이전 파일 내보내기(zip)"}
        </button>
        <button type="button" className="btn btn-tertiary" disabled={!isOwner} onClick={() => setMerging(true)}>
          이전 파일 합치기
        </button>
      </div>
      <ul className="hint">
        <li>파일에는 문서 내용·이미지·버전·작성자 명단·추적 자료·참여자(이메일)·감사 기록이 모두 들어갑니다. 암호화되어 있지 않으므로 보안 규정에 따라 전달하세요.</li>
        <li>받는 서버에 같은 이메일의 계정이 있으면 참여자·작성자로 연결되고, 없으면 연결되지 않습니다.</li>
        <li>합칠 때 삭제한 내용은 반영되지 않습니다. 양쪽에서 쓴 블록은 이력이 모두 남습니다.</li>
      </ul>
      {message && (
        <div role={message.kind === "error" ? "alert" : "status"} className={`banner ${message.kind === "error" ? "banner-danger" : "banner-info"} mt-3`}>
          {message.text}
        </div>
      )}
      {merging && (
        <ProjectImportDialog
          mode="merge"
          target={{ id: projectId, name: projectName }}
          onClose={() => setMerging(false)}
          onDone={(report) => {
            setMerging(false);
            setMessage({ kind: "info", text: "이전 파일을 합쳤습니다." });
            onMerged(report);
          }}
        />
      )}
    </EditCard>
  );
}
