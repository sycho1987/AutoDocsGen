// 역할별 권한표. 역할(사용자의 기본 역할 또는 프로젝트 안에서 따로 준 역할)이 무엇을 할 수 있는지를 한곳에서 정한다.
// 프로젝트 소유자 전용 동작(참여자 관리·프로젝트 삭제)은 역할이 아니라 소유자 여부로 정한다(access.ts).
// 승인·서명 절차를 두지 않으므로(2026-11-26 사용자 결정, 단순성) 역할은 "작성"(AUTHOR)과 "보기"(REVIEWER), 관리자뿐이다.
// DB 열거형의 예전 값(APPROVER·COMMITTEE_MEMBER·REQUESTER)은 마이그레이션 014에서 REVIEWER로 옮겼고 새로 쓰지 않는다.

export const USER_ROLES = ["AUTHOR", "REVIEWER", "ADMIN"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const CAPABILITIES = [
  "READ", //           프로젝트·문서 보기, 미리보기·PDF·발표자료 내보내기
  "EDIT", //           내용 작성·수정: 문서 선택(테일러링), 절·블록, 버전 확정, 작성자·검토자·승인자 명단, CSCI/CSC/CSU, 추적성 데이터, 프로젝트 정보
  "CREATE_PROJECT", // 새 프로젝트 만들기·복제(전체 역할 기준)
] as const;
export type Capability = (typeof CAPABILITIES)[number];

export const CAPABILITY_LABELS: Record<Capability, string> = {
  READ: "보기·내보내기",
  EDIT: "작성·수정",
  CREATE_PROJECT: "프로젝트 만들기",
};

export const ROLE_CAPABILITIES: Record<UserRole, readonly Capability[]> = {
  AUTHOR: ["READ", "EDIT", "CREATE_PROJECT"],
  REVIEWER: ["READ"],
  ADMIN: CAPABILITIES,
};

export const ROLE_LABELS: Record<UserRole, string> = {
  AUTHOR: "작성",
  REVIEWER: "보기",
  ADMIN: "관리자",
};

export const can = (role: string | null | undefined, capability: Capability): boolean =>
  Boolean(role && (ROLE_CAPABILITIES as Record<string, readonly Capability[]>)[role]?.includes(capability));

/** 이 능력을 가진 역할들(오류 안내용) */
export const rolesWith = (capability: Capability): UserRole[] => USER_ROLES.filter((r) => ROLE_CAPABILITIES[r].includes(capability));
