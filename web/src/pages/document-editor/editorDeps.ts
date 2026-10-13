// 문서 편집기의 동작 함수(절·블록·버전)가 공통으로 받는 의존성.
export interface EditorDeps {
  projectId?: string;
  documentId?: string;
  /** 요청 동안 busy를 켜고 실패하면 notice에 오류를 띄운다(usePageActions의 run). */
  run: (action: () => Promise<void>) => Promise<void>;
  setNotice: (message: string | null) => void;
  showError: (err: unknown) => void;
  /** 문서 상세(목차·블록)와 작성 진도를 다시 읽는다. */
  reloadDetail: () => Promise<void>;
}
