import { createContext, type ReactNode } from "react";

// KRDS 도움 패널(help panel)의 내용과 열림 상태. 화면(페이지)이 useHelp()로 자기 도움말을 등록하면
// 오른쪽 가장자리의 "도움말" 버튼과 패널이 나타난다. 편집기처럼 맥락이 바뀌는 화면은 내용을 바꿔 다시 등록한다.
export interface HelpTopic {
  title: string;
  body: ReactNode;
}
export interface HelpTask {
  title: string;
  steps: string[];
}
export interface HelpLink {
  label: string;
  /** 앱 안의 이동 경로 */
  to: string;
}
export interface HelpContent {
  /** 화면 이름(패널 제목) */
  title: string;
  /** 이 화면이 무엇인지 한두 문장 */
  summary: ReactNode;
  /** 맥락 안내(예: 지금 보고 있는 절의 작성 가이드)를 맨 앞에 따로 보여 준다 */
  context?: { title: string; body: ReactNode };
  topics?: HelpTopic[];
  /** "따라하기" 탭: 순서대로 하면 되는 작업들 */
  tasks?: HelpTask[];
  related?: HelpLink[];
}

export interface HelpState {
  content: HelpContent | null;
  open: boolean;
  setOpen: (open: boolean) => void;
  setContent: (content: HelpContent | null) => void;
}

export const HelpContext = createContext<HelpState | null>(null);
