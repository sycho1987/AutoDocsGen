import { z } from "zod";

// 여러 라우트가 함께 쓰는 입력 검증 규칙.

/** 새로 정하는 비밀번호의 최소 조건(관리자가 만들거나 초기화하는 경우와 본인이 바꾸는 경우 모두). */
export const MIN_PASSWORD_LENGTH = 8;
export const passwordSchema = z.string().min(MIN_PASSWORD_LENGTH, `비밀번호는 ${MIN_PASSWORD_LENGTH}자 이상이어야 합니다.`).max(128);

/** 서명란에 쓰는 프로필(소속·부서·직책/직급). 앞뒤 공백은 제거하고 길이를 제한한다. */
export const profileText = z.string().trim().max(100);
export const profileFields = { affiliation: profileText.optional(), department: profileText.optional(), jobTitle: profileText.optional() };

/**
 * 사람이 정하는 식별자(장비·요구사항·설계·시험 id). 주소 경로에 그대로 들어가므로 경로를 바꾸는 글자(/ \ ? # %)와 제어 문자, "."·".."은 받지 않는다
 * (화면이 `/devices/<id>`를 부를 때 `../members/…` 같은 id가 다른 API를 가리키게 되는 것을 막는다).
 */
export const ID_FORBIDDEN = /[/\\?#%\u0000-\u001f]/;
export const isSafeId = (s: string) => s.length <= 100 && !ID_FORBIDDEN.test(s) && s !== "." && s !== "..";
export const idSchema = z.string().trim().min(1).max(100).refine(isSafeId, "식별자에 / \\ ? # % 와 제어 문자는 쓸 수 없습니다.");
/** 장절번호: 하위 절을 찾는 LIKE 검색에 쓰이므로 와일드카드 %와 경로 글자를 받지 않는다. */
export const chapterNoSchema = z.string().trim().min(1).max(40).regex(/^[^%/\\?#\u0000-\u001f]+$/, "장절번호에 % / \\ ? # 은 쓸 수 없습니다.");

/** 사유·메모·변경 요약처럼 짧은 글 칸의 길이 한도 */
export const NOTE = z.string().max(2000);

/** 빈 문자열은 "없음(null)"으로 저장한다. undefined는 "바꾸지 않음". */
export const orNull = (v: string | undefined): string | null | undefined => (v === undefined ? undefined : v.trim() || null);
