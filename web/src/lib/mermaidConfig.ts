/** Mermaid 설정. 서버(server/src/services/diagramRender.ts의 MERMAID_CONFIG)와 같아야 미리보기와 저장된 도식의 모양이 같다(server/test/diagram.test.ts가 확인). */
export const MERMAID_CONFIG = {
  startOnLoad: false,
  theme: "neutral" as const,
  securityLevel: "strict" as const,
  // 색을 CSS 계산식(var·color-mix)이 아니라 색 값으로 적는다: 내려받은 SVG를 한글·PowerPoint에서 열어도 색이 보인다.
  output: { cssVariables: false },
  // 본문 폭(155mm)에 넣었을 때 글자가 작아지지 않는 폭, 식별자(D-CON-SFR-103)가 한 줄에 들어가는 줄바꿈 폭.
  gantt: { useWidth: 784 },
  flowchart: { wrappingWidth: 136, padding: 8 },
  // 간트 막대: neutral 기본값은 흰 바탕에서 흐리다.
  themeVariables: { taskBkgColor: "dimgray", taskBorderColor: "dimgray", taskTextColor: "white" },
};
