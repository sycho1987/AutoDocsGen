// KRDS "선명한 화면 모드"(고대비). html 요소의 data-krds-mode 속성으로 켜고, 선택은 브라우저에 저장한다.
const KEY = "autodocsgen_contrast";

export function isHighContrast(): boolean {
  try {
    return localStorage.getItem(KEY) === "high";
  } catch {
    return false;
  }
}

export function applyContrast(high: boolean) {
  if (high) document.documentElement.setAttribute("data-krds-mode", "high-contrast");
  else document.documentElement.removeAttribute("data-krds-mode");
  try {
    if (high) localStorage.setItem(KEY, "high");
    else localStorage.removeItem(KEY);
  } catch {
    // 저장이 막힌 환경에서는 이번 방문에만 적용된다.
  }
}

/** 앱 시작 시 저장된 선택을 적용한다(깜빡임 방지를 위해 렌더링 전에 호출). */
export function initContrast() {
  if (isHighContrast()) document.documentElement.setAttribute("data-krds-mode", "high-contrast");
}
