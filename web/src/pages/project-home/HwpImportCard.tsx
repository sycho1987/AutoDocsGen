import { useState } from "react";
import type { Device } from "../../api/types";
import { EditCard } from "../../components/EditCard";
import { HwpImportDialog } from "../../components/HwpImportDialog";

// 프로젝트 홈 "한글 문서에서 가져오기" 카드: 이미 한글로 쓴 산출물의 표에서 구성·식별자·추적 연결을 읽어 넣는다(편집 권한).
export function HwpImportCard({ projectId, devices, canEdit, onImported }: { projectId: string; devices: Device[]; canEdit: boolean; onImported: () => void }) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  return (
    <EditCard
      anchorId="card-hwp-import"
      title="한글 문서에서 가져오기"
      hint="이미 한글(HWP·HWPX)로 작성한 SRS·SDD·STD의 표에서 CSC/CSU 구성, 요구사항·설계·시험 식별자, 추적 연결을 읽어 이 프로젝트에 넣습니다. 같은 것이 있으면 파일 내용으로 덮어씁니다."
      editing={false}
    >
      {!canEdit && <p className="hint mb-3">편집 권한이 있는 참여자만 가져올 수 있습니다.</p>}
      <div className="row gap-3 mb-3">
        <button type="button" className="btn btn-primary" disabled={!canEdit} onClick={() => { setMessage(null); setOpen(true); }}>
          한글 파일에서 가져오기
        </button>
      </div>
      <ul className="hint">
        <li>구성표(구분·명칭·설계식별자), 식별자가 든 표(요구사항·시험 목록 등), 추적표(요구사항·설계·시험 식별자 열)를 알아봅니다. 식별자 부여 규칙을 설명하는 표는 건너뜁니다.</li>
        <li>식별자는 프로젝트의 식별자 규칙(예: R-SRV-SFR-001) 형식만 읽습니다. 장비명 뒤 괄호 설명은 떼고 읽습니다.</li>
        <li>문서 본문(문단)은 가져오지 않습니다.</li>
      </ul>
      {message && <div role="status" className="banner banner-info mt-3">{message}</div>}
      {open && (
        <HwpImportDialog
          projectId={projectId}
          devices={devices}
          onClose={() => setOpen(false)}
          onDone={(r) => {
            setOpen(false);
            const c = r.counts;
            setMessage(`${r.fileName}에서 가져왔습니다: CSC/CSU 추가 ${c.unitsAdded}·변경 ${c.unitsUpdated}, 식별자 추가 ${c.itemsAdded}·덮어씀 ${c.itemsUpdated}, 추적 연결 ${c.linksAdded}건(기존 ${c.linksRemoved}건 바꿈).`);
            onImported();
          }}
        />
      )}
    </EditCard>
  );
}
