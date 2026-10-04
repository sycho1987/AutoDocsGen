import { useEffect, useMemo, useState, type ReactNode } from "react";
import { HelpContext, type HelpContent } from "./helpState";

// KRDS 도움 패널의 내용·열림 상태를 앱 전체에 공급한다.
export function HelpProvider({ children }: { children: ReactNode }) {
  const [content, setContent] = useState<HelpContent | null>(null);
  const [open, setOpen] = useState(false);
  const value = useMemo(() => ({ content, open, setOpen, setContent }), [content, open]);
  // 넓은 화면에서는 패널이 열려 있는 동안 본문이 패널만큼 비켜 준다(KRDS help-panel-flexible).
  useEffect(() => {
    document.body.classList.toggle("help-open", open && content !== null);
    return () => document.body.classList.remove("help-open");
  }, [open, content]);
  return <HelpContext.Provider value={value}>{children}</HelpContext.Provider>;
}
