// 화면에 보이는 시스템 이름(브라우저 탭 제목, 푸터). 영문 코드명(AutoDocsGen)은 화면에 쓰지 않는다.
export const APP_NAME = "기술문서 자동생성/버전관리";
export const pageTitle = (page?: string) => (page ? `${page} | ${APP_NAME}` : APP_NAME);
