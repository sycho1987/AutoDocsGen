// 요구사항·설계·시험 입력의 기능구분·담당 CSCI·담당 CSC/CSU 값.
export interface Assign {
  category: string;
  deviceId: string;
  unitId: string;
}
export const EMPTY_ASSIGN: Assign = { category: "SFR", deviceId: "", unitId: "" };
