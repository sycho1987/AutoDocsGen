import { z } from "zod";

// 여러 라우트가 함께 쓰는 입력 검증 규칙.

/** 새로 정하는 비밀번호의 최소 조건(관리자가 만들거나 초기화하는 경우와 본인이 바꾸는 경우 모두). */
export const MIN_PASSWORD_LENGTH = 8;
export const passwordSchema = z.string().min(MIN_PASSWORD_LENGTH, `비밀번호는 ${MIN_PASSWORD_LENGTH}자 이상이어야 합니다.`).max(128);

/** 서명란에 쓰는 프로필(소속·부서·직책/직급). 앞뒤 공백은 제거하고 길이를 제한한다. */
export const profileText = z.string().trim().max(100);
export const profileFields = { affiliation: profileText.optional(), department: profileText.optional(), jobTitle: profileText.optional() };

/** 빈 문자열은 "없음(null)"으로 저장한다. undefined는 "바꾸지 않음". */
export const orNull = (v: string | undefined): string | null | undefined => (v === undefined ? undefined : v.trim() || null);
