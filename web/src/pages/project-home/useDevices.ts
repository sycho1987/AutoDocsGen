import { useState } from "react";
import { api, ApiError } from "../../api/client";
import type { Device, SoftwareUnit, SoftwareUnitLevel } from "../../api/types";

interface Deps {
  projectId?: string;
  run: (action: () => Promise<void>) => Promise<void>;
  showError: (err: unknown) => void;
  /** 프로젝트 정보·문서·장비 등을 다시 읽는다 */
  reload: () => Promise<void>;
}

// 프로젝트 홈의 CSCI/장비와 CSC/CSU 구성: 목록·펼침 상태와 추가·수정·삭제 동작.
export function useDevices({ projectId, run, showError, reload }: Deps) {
  const [devices, setDevices] = useState<Device[]>([]);
  const [expandedDeviceId, setExpandedDeviceId] = useState<string | null>(null);
  const [unitsByDevice, setUnitsByDevice] = useState<Record<string, SoftwareUnit[]>>({});

  async function loadUnits(deviceId: string) {
    const units = await api.get<SoftwareUnit[]>(`/projects/${projectId}/devices/${deviceId}/units`);
    setUnitsByDevice((prev) => ({ ...prev, [deviceId]: units }));
  }

  /** 삭제 요청: 확인 → 딸린 데이터가 있으면 서버가 409로 영향을 알려 주므로, 그 내용을 보여 주고 한 번 더 확인한 뒤 다시 요청한다. */
  async function deleteWithConfirm(path: string, firstQuestion?: string): Promise<boolean> {
    try {
      if (firstQuestion && !window.confirm(firstQuestion)) return false;
      await api.delete(path);
    } catch (err) {
      if (!(err instanceof ApiError) || err.status !== 409) throw err;
      if (!window.confirm(`${err.detail ?? err.message}\n\n계속 삭제할까요?`)) return false;
      await api.delete(`${path}?confirm=true`);
    }
    return true;
  }

  return {
    devices,
    setDevices,
    expandedDeviceId,
    unitsByDevice,

    addDevice(id: string, name: string, parentDeviceId?: string, idCode?: string) {
      return run(async () => {
        await api.post(`/projects/${projectId}/devices`, { id, name, ...(parentDeviceId ? { parentDeviceId } : {}), ...(idCode ? { idCode } : {}) });
        await reload();
      });
    },

    setDeviceParent(deviceId: string, parentDeviceId: string | null) {
      return run(async () => {
        await api.patch(`/projects/${projectId}/devices/${deviceId}`, { parentDeviceId });
        await reload();
      });
    },

    updateDevice(deviceId: string, patch: { id?: string; name?: string; idCode?: string | null }) {
      return run(async () => {
        const updated = await api.patch<Device>(`/projects/${projectId}/devices/${encodeURIComponent(deviceId)}`, patch);
        if (updated.id !== deviceId) {
          // 식별자가 바뀌면 화면에 들고 있던 구성 캐시도 새 식별자 기준으로 다시 불러온다.
          setUnitsByDevice(({ [deviceId]: _old, ...rest }) => rest);
          if (expandedDeviceId === deviceId) {
            setExpandedDeviceId(updated.id);
            await loadUnits(updated.id);
          }
        }
        await reload();
      });
    },

    deleteDevice(deviceId: string, name: string) {
      return run(async () => {
        const path = `/projects/${projectId}/devices/${encodeURIComponent(deviceId)}`;
        if (!(await deleteWithConfirm(path, `CSCI/장비 '${name}'(${deviceId})을(를) 삭제할까요?`))) return;
        if (expandedDeviceId === deviceId) setExpandedDeviceId(null);
        await reload();
      });
    },

    /** 펼친 CSCI의 CSC/CSU를 다시 읽는다(한글 문서 가져오기처럼 밖에서 구성이 바뀌었을 때). */
    refreshUnits() {
      return expandedDeviceId ? loadUnits(expandedDeviceId) : Promise.resolve();
    },

    toggleDeviceExpand(deviceId: string) {
      if (expandedDeviceId === deviceId) {
        setExpandedDeviceId(null);
        return;
      }
      setExpandedDeviceId(deviceId);
      loadUnits(deviceId).catch(showError);
    },

    addUnit(deviceId: string, level: SoftwareUnitLevel, name: string, designIdentifier: string, parentUnitId?: string) {
      return run(async () => {
        await api.post(`/projects/${projectId}/devices/${deviceId}/units`, { level, name, designIdentifier: designIdentifier || undefined, parentUnitId });
        await loadUnits(deviceId);
      });
    },

    updateUnit(unitId: string, patch: { name?: string; designIdentifier?: string }) {
      if (!expandedDeviceId) return;
      return run(async () => {
        await api.patch(`/units/${unitId}`, patch);
        await loadUnits(expandedDeviceId);
      });
    },

    deleteUnit(unitId: string) {
      if (!expandedDeviceId) return;
      return run(async () => {
        if (!(await deleteWithConfirm(`/units/${unitId}`))) return;
        await loadUnits(expandedDeviceId);
      });
    },
  };
}
