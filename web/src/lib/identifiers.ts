import type { Device } from "../api/types";

// 서버 services/identifiers.ts의 deviceToken과 같은 규칙: 지정한 약어, 없으면 장비 식별자의 첫 마디(영문 대문자·숫자, 최대 10자).
export const deviceCode = (d: Pick<Device, "id" | "idCode">): string =>
  d.idCode || (d.id.split(/[^A-Za-z0-9]+/).find(Boolean)?.toUpperCase().slice(0, 10) ?? "DEV");

export const FUNCTION_CODES: { code: string; label: string }[] = [
  { code: "SFR", label: "소프트웨어기능" },
  { code: "IEIR", label: "내·외부 인터페이스" },
  { code: "IDR", label: "내부 데이터처리" },
  { code: "SSR", label: "안전 및 보안" },
  { code: "ECRR", label: "환경 및 컴퓨터자원" },
  { code: "SQR", label: "소프트웨어품질" },
  { code: "ETR", label: "기타(인원·교육·군수)" },
];
