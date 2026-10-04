import { useState } from "react";
import { applyContrast, isHighContrast } from "../lib/contrast";

// KRDS 선명한 화면 모드 전환 버튼. 상태는 aria-pressed로 알린다.
export function ContrastToggle() {
  const [high, setHigh] = useState(isHighContrast());
  return (
    <button
      type="button"
      className="krds-contrast-toggle"
      aria-pressed={high}
      onClick={() => {
        applyContrast(!high);
        setHigh(!high);
      }}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2" />
        <path d="M12 3a9 9 0 0 1 0 18Z" fill="currentColor" />
      </svg>
      선명한 화면
    </button>
  );
}
