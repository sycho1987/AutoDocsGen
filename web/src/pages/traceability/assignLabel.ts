import type { Device } from "../../api/types";

/** 목록에 보일 담당 표시: "SRV" / "SRV · CSC" / "체계 수준" */
export function assignLabel(item: { deviceId: string | null; softwareUnitId: string | null }, devices: Device[]): string {
  if (!item.deviceId) return "체계 수준";
  const d = devices.find((x) => x.id === item.deviceId);
  return `${d ? d.code : item.deviceId}${item.softwareUnitId ? " · CSC/CSU 지정" : ""}`;
}
