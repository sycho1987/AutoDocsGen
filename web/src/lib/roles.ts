import type { UserRole } from "../api/types";

// 역할은 작성(편집 가능)·보기·관리자뿐이다(서버 permissions.ts). 승인·서명 절차가 없으므로 승인자·위원·요청자 역할은 없다.
export const ROLE_LABELS: Record<UserRole, string> = {
  AUTHOR: "작성",
  REVIEWER: "보기",
  ADMIN: "관리자",
};
export const ROLES = Object.keys(ROLE_LABELS) as UserRole[];
/** 프로젝트 안에서 따로 줄 수 있는 역할(관리자 제외) */
export const PROJECT_ROLES = ROLES.filter((r) => r !== "ADMIN");
