// 역할별 권한표. 역할(사용자의 기본 역할 또는 프로젝트 안에서 따로 준 역할)이 무엇을 할 수 있는지를 한곳에서 정한다.
// 프로젝트 소유자 전용 동작(참여자 관리·프로젝트 삭제)은 역할이 아니라 소유자 여부로 정한다(access.ts).

export const USER_ROLES = ["AUTHOR", "REVIEWER", "APPROVER", "COMMITTEE_MEMBER", "REQUESTER", "ADMIN"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const CAPABILITIES = [
  "READ", //           프로젝트·문서 보기, 미리보기·PDF·발표자료 내보내기
  "EDIT", //           내용 작성·수정: 문서 선택(테일러링), 절·블록, CSCI/CSC/CSU, 추적성 데이터, 프로젝트 정보
  "CREATE_PROJECT", // 새 프로젝트 만들기·복제(전체 역할 기준)
  "VERSION_CONFIRM", // 버전 확정
  "SIGNERS_MANAGE", // 작성자·검토자·승인자 명단 관리
  "SIGN", //           서명
  "APPROVE", //        승인(검토 단계 전이)
  "CR_CREATE", //      변경요청 등록
  "CR_DECIDE", //      통제위원회 결정 등록, 변경요청 워크플로
  "CR_OPINION", //     위원 의견 등록
] as const;
export type Capability = (typeof CAPABILITIES)[number];

export const CAPABILITY_LABELS: Record<Capability, string> = {
  READ: "보기·내보내기",
  EDIT: "작성·수정",
  CREATE_PROJECT: "프로젝트 만들기",
  VERSION_CONFIRM: "버전 확정",
  SIGNERS_MANAGE: "서명자 명단 관리",
  SIGN: "서명",
  APPROVE: "승인",
  CR_CREATE: "변경요청 등록",
  CR_DECIDE: "변경 결정",
  CR_OPINION: "위원 의견",
};

export const ROLE_CAPABILITIES: Record<UserRole, readonly Capability[]> = {
  AUTHOR: ["READ", "EDIT", "CREATE_PROJECT", "VERSION_CONFIRM", "SIGNERS_MANAGE", "SIGN", "CR_CREATE"],
  REVIEWER: ["READ", "SIGN"],
  APPROVER: ["READ", "SIGN", "APPROVE", "CR_DECIDE"],
  COMMITTEE_MEMBER: ["READ", "CR_DECIDE", "CR_OPINION"],
  REQUESTER: ["READ", "CR_CREATE"],
  ADMIN: CAPABILITIES,
};

export const ROLE_LABELS: Record<UserRole, string> = {
  AUTHOR: "작성자",
  REVIEWER: "검토자",
  APPROVER: "승인자",
  COMMITTEE_MEMBER: "위원회 위원",
  REQUESTER: "요청자",
  ADMIN: "관리자",
};

export const can = (role: string | null | undefined, capability: Capability): boolean =>
  Boolean(role && (ROLE_CAPABILITIES as Record<string, readonly Capability[]>)[role]?.includes(capability));

/** 이 능력을 가진 역할들(오류 안내용) */
export const rolesWith = (capability: Capability): UserRole[] => USER_ROLES.filter((r) => ROLE_CAPABILITIES[r].includes(capability));
