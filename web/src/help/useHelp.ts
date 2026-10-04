import { useContext, useEffect } from "react";
import { HelpContext, type HelpContent, type HelpState } from "./helpState";

export function useHelpPanelState(): HelpState {
  const ctx = useContext(HelpContext);
  if (!ctx) throw new Error("useHelp must be used within HelpProvider");
  return ctx;
}

/** 이 화면의 도움말을 등록한다. content는 useMemo로 안정시켜 넘긴다(바뀔 때만 다시 등록). */
export function useHelp(content: HelpContent | null) {
  const { setContent } = useHelpPanelState();
  useEffect(() => {
    setContent(content);
    return () => setContent(null);
  }, [content, setContent]);
}
