import { useState } from "react";
import { EditCard } from "../../components/EditCard";
import { HelpOpenButton } from "../../help/HelpPanel";
import { DeviceManager } from "./DeviceManager";
import { HwpImportCard } from "./HwpImportCard";
import { InstalledSoftwareCard } from "./InstalledSoftwareCard";
import { RequirementsCard } from "./RequirementsCard";
import type { useDevices } from "./useDevices";

// 프로젝트 홈 "구성·요구사항" 탭: CSCI/장비 목록(CSC/CSU 포함), 탑재 SW 목록, 요구사항 바로 가기, 한글 문서에서 가져오기.
export function ConfigTab({
  projectId,
  dev,
  canEdit,
  busy,
  onImported,
  onError,
}: {
  projectId: string;
  dev: ReturnType<typeof useDevices>;
  canEdit: boolean;
  busy: boolean;
  /** 한글 문서에서 구성·요구사항을 가져온 뒤 */
  onImported: () => void;
  onError: (err: unknown) => void;
}) {
  const [editingDevices, setEditingDevices] = useState(false);
  return (
    <fieldset disabled={!canEdit} className="fieldset-plain">
      <EditCard
        anchorId="card-devices"
        title="CSCI/장비 목록"
        hint='CSCI가 여러 개인 사업에서, SDD·SRS 같은 문서를 CSCI별로 따로 작성해야 할 때 여기에 등록한 뒤 "문서" 탭에서 CSCI별 문서를 추가하세요.'
        editing={editingDevices}
        canEdit={canEdit}
        onEdit={() => setEditingDevices(true)}
        headerExtra={<HelpOpenButton label="CSCI/CSC/CSU 등록 방법 도움말 열기" />}
      >
        <DeviceManager
          devices={dev.devices}
          busy={busy}
          expandedDeviceId={dev.expandedDeviceId}
          unitsByDevice={dev.unitsByDevice}
          onAdd={dev.addDevice}
          onSetParent={dev.setDeviceParent}
          onDelete={dev.deleteDevice}
          onUpdate={dev.updateDevice}
          onToggleExpand={dev.toggleDeviceExpand}
          onAddUnit={dev.addUnit}
          onDeleteUnit={dev.deleteUnit}
          onUpdateUnit={dev.updateUnit}
          editing={editingDevices}
          onClose={() => setEditingDevices(false)}
        />
      </EditCard>
      <InstalledSoftwareCard projectId={projectId} devices={dev.devices} canEdit={canEdit} onError={onError} onDevicesChanged={onImported} />
      <RequirementsCard projectId={projectId} />
      <HwpImportCard projectId={projectId} devices={dev.devices} canEdit={canEdit} onImported={onImported} onError={onError} />
    </fieldset>
  );
}
