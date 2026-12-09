import { useId } from "react";
import { downloadFile } from "../../api/client";
import type { Device } from "../../api/types";
import { DeviceInfo } from "./installed-software/DeviceInfo";
import { Files } from "./installed-software/Files";
import { Libraries } from "./installed-software/Libraries";

// 구성·요구사항 탭 "탑재 SW 목록": 디바이스 정보(SPS 디바이스 목록), 외부 라이브러리(여러 디바이스에 적용), 디바이스별 산출 파일 목록,
// 별첨1-17 체계 탑재 SW 목록 엑셀. 여기서 고치면 SPS 2·2.1~2.3장과 SCS 4장 표가 자동으로 맞춰진다(서버 services/installedSoftware.ts).
// 세 부분은 installed-software/ 아래에 있다: DeviceInfo(디바이스 정보), Libraries(외부 라이브러리), Files(산출 파일).

export function InstalledSoftwareCard({ projectId, devices, canEdit, onError, onDevicesChanged }: {
  projectId: string;
  devices: Device[];
  canEdit: boolean;
  onError: (err: unknown) => void;
  /** 디바이스 정보(도면번호·부품번호·용도)를 바꾼 뒤 장비 목록을 다시 읽는다 */
  onDevicesChanged: () => void;
}) {
  const uid = useId();

  return (
    <section className="card mb-0" aria-labelledby={`${uid}-title`}>
      <div className="row items-center justify-between">
        <h2 id={`${uid}-title`} className="mb-0">
          탑재 SW 목록
        </h2>
        <button type="button" className="btn btn-secondary" onClick={() => downloadFile(`/projects/${projectId}/installed-software.xlsx`, "체계_탑재_SW_목록.xlsx").catch(onError)}>
          체계 탑재 SW 목록(별첨1-17) 엑셀
        </button>
      </div>
      <p className="hint">
        디바이스 정보·외부 라이브러리·산출 파일 목록을 적으면 SPS 2장(디바이스·외부 라이브러리 목록)·2.1~2.3(파일 목록)과 SCS 4장(장치별 탑재 SW 요약) 표가 자동으로 만들어집니다. 표를 문서에서 직접 고치면 그 표의 자동 갱신은 멈춥니다.
      </p>

      <DeviceInfo projectId={projectId} devices={devices} canEdit={canEdit} onError={onError} onChanged={onDevicesChanged} />

      <Libraries projectId={projectId} devices={devices} canEdit={canEdit} onError={onError} />

      <Files projectId={projectId} devices={devices} canEdit={canEdit} onError={onError} />
    </section>
  );
}
