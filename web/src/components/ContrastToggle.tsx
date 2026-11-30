import { useState } from "react";
import { applyContrast, isHighContrast } from "../lib/contrast";

// KRDS 선명한 화면 모드 전환 버튼(헤더 btn-navi, 공식 아이콘 ico_view_mode). 상태는 aria-pressed로 알린다.
export function ContrastToggle() {
  const [high, setHigh] = useState(isHighContrast());
  return (
    <button
      type="button"
      className="btn-navi view-mode"
      aria-pressed={high}
      onClick={() => {
        applyContrast(!high);
        setHigh(!high);
      }}
    >
      선명한 화면
    </button>
  );
}
