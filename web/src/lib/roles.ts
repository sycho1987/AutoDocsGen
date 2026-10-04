import type { UserRole } from "../api/types";

export const ROLE_LABELS: Record<UserRole, string> = {
  AUTHOR: "작성자",
  REVIEWER: "검토자",
  APPROVER: "승인자",
  COMMITTEE_MEMBER: "위원회 위원",
  REQUESTER: "요청자",
  ADMIN: "관리자",
};
export const ROLES = Object.keys(ROLE_LABELS) as UserRole[];
/** 프로젝트 안에서 따로 줄 수 있는 역할(관리자 제외) */
export const PROJECT_ROLES = ROLES.filter((r) => r !== "ADMIN");
