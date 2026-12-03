import { useEffect, useId, useRef, useState } from "react";
import { useLocation } from "react-router-dom";

// KRDS 드롭다운(krds-drop-wrap, 공식 common/_dropdown.scss)의 열고 닫기.
// 버튼은 aria-expanded로 열림 상태를 알리고, Esc·바깥 클릭·포커스가 밖으로 나가거나 화면을 옮기면 닫힌다(Esc는 버튼으로 포커스를 돌려준다).
export function useDropdown() {
  const { pathname } = useLocation();
  // 열린 화면의 주소를 기억해 두면, 다른 화면으로 이동했을 때 자동으로 닫힌 상태가 된다(이동 감지용 effect가 필요 없다).
  const [openAt, setOpenAt] = useState<string | null>(null);
  const open = openAt === pathname;
  const setOpen = (next: boolean) => setOpenAt(next ? pathname : null);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpenAt(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenAt(null);
        buttonRef.current?.focus();
      }
    };
    const onFocusOut = (e: FocusEvent) => {
      if (e.relatedTarget && !rootRef.current?.contains(e.relatedTarget as Node)) setOpenAt(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    const root = rootRef.current;
    root?.addEventListener("focusout", onFocusOut);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      root?.removeEventListener("focusout", onFocusOut);
    };
  }, [open]);

  return { open, setOpen, rootRef, buttonRef, menuId, pathname };
}
