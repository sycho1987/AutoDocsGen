// 별첨1-2 서식 규정 "스타일 설정": 바탕글/본문/규격내용 등 읽는 본문은 신명조(명조 계열) 서체,
// 큰제목/작은제목/규격제목/표제목/그림제목/표내용1(헤더)은 고딕(고딕 계열) 서체를 쓴다.
// 한컴 서체가 없는 환경(macOS 등)에서는 시스템의 명조/고딕 계열 한글 서체로 대체된다.
export const BODY_FONT = `"HY신명조", "신명조", "함초롬바탕", "Batang", "바탕", "AppleMyungjo", "Nanum Myeongjo", "Noto Serif KR", serif`;
export const HEADING_FONT = `"HY견고딕", "HY중고딕", "맑은 고딕", "Malgun Gothic", "Apple SD Gothic Neo", "Nanum Gothic", "Noto Sans KR", sans-serif`;

// 머리말·꼬리말 굵은 선(양식 예시 기준 약 1.2mm)
export const RULE_THICKNESS = "1.2mm";

export const STYLE_TAG = `<style>
  * { box-sizing: border-box; }
  body { font-family: ${BODY_FONT}; color: #000; font-size: 11pt; line-height: 1.6; margin: 0; }

  /* ---- 미리보기(화면): A4 용지 모양으로 보여 준다. PDF는 Chromium 인쇄 여백/머리말/꼬리말을 쓰므로 .print에서는 패딩이 없다. ---- */
  body.screen { background: #e9ecef; padding: 12px 0; }
  body.screen .page { width: 210mm; min-height: 297mm; margin: 0 auto 12px; background: #fff; padding: 36mm 25mm 24mm 30mm; box-shadow: 0 1px 4px rgba(0,0,0,.25); }
  /* 오른쪽 0.3mm: 폭을 꽉 채운 표·상자의 오른쪽 선이 인쇄 영역 끝에서 잘리지 않게 한다. */
  body.print .page { padding: 0 0.3mm 0 0; }
  body.print .page.fixed { height: 232mm; overflow: hidden; }

  /* ---- 표지 ---- */
  .cover { display: flex; flex-direction: column; align-items: center; text-align: center; }
  .cover-meta { align-self: flex-end; text-align: right; font-size: 14pt; line-height: 1.7; margin-top: 5mm; }
  .cover-system { font-family: ${HEADING_FONT}; font-size: 21pt; font-weight: 800; margin-top: 8mm; }
  .cover-csci-box { border: 0.25mm solid #000; padding: 2.5mm 12mm; font-size: 10.5pt; margin-top: 3mm; min-width: 82mm; }
  .cover-doc-title { font-size: 26pt; letter-spacing: 0.08em; margin-top: 4mm; line-height: 1.35; }
  .cover-doc-title-en { font-size: 22pt; line-height: 1.35; }
  .cover-version { font-size: 16pt; margin-top: 3mm; line-height: 1.3; }
  .cover-image-box {
    width: 95mm; height: 62mm; margin-top: 4mm; border: 0.25mm solid #000;
    display: flex; align-items: center; justify-content: center; font-size: 10.5pt; overflow: hidden;
  }
  .cover-image-box img { max-width: 100%; max-height: 100%; object-fit: contain; }
  .cover-date { font-size: 17pt; margin-top: 3mm; }
  /* 기관명은 표지 하단에 큰 글씨 한 줄로 쓴다. */
  .cover-org { font-family: ${HEADING_FONT}; font-size: 26pt; font-weight: 800; letter-spacing: 0.3em; margin-top: 9mm; line-height: 1.3; }

  /* ---- 경고 ---- */
  .warning-frame { border: 0.35mm solid #000; height: 214mm; margin: 4mm 0 0; padding: 16mm 7mm 6mm; display: flex; flex-direction: column; }
  .warning-title { font-size: 38pt; color: #f00; text-align: center; letter-spacing: 0.7em; padding-left: 0.7em; margin: 0 0 16mm; font-weight: 400; line-height: 1.2; }
  .warning-text { font-size: 12.5pt; padding-left: 8mm; }
  .warning-text p { margin: 0 0 1.5mm; }
  .warning-list { list-style: none; padding: 0; margin: 0; }
  .warning-list li::before { content: "● "; }
  .sig-block { margin: 34mm 3mm 0 3mm; }
  .sig-line { display: flex; gap: 3mm; margin-bottom: 6mm; font-size: 11.5pt; border-bottom: 0.25mm solid #000; padding-bottom: 0.8mm; }
  .sig-role { flex: none; white-space: nowrap; }
  .sig-name { flex: 1; white-space: nowrap; }
  .sig-date { flex: none; white-space: nowrap; }

  /* ---- 제·개정 이력서 / 목차 ---- */
  .front-title { font-size: 24pt; text-align: center; font-weight: 400; letter-spacing: 0.1em; margin: 4mm 0 8mm; line-height: 1.3; }
  .toc-title { letter-spacing: 1em; padding-left: 1em; }
  table.history-table { border-collapse: collapse; width: 100%; border: 0.4mm solid #000; }
  table.history-table th { font-family: ${HEADING_FONT}; font-size: 11pt; font-weight: 600; background: #d9d9d9; border: 0.12mm solid #000; border-bottom: 0.4mm solid #000; padding: 3mm 2mm; text-align: center; }
  table.history-table td { font-size: 10pt; border: 0.12mm solid #000; height: 15mm; padding: 1mm 2mm; text-align: center; line-height: 1.5; }
  .toc-item { display: flex; align-items: baseline; font-size: 11pt; line-height: 1.6; white-space: nowrap; }
  .toc-item .toc-text { flex: none; }
  .toc-item .toc-leader { flex: 1; overflow: hidden; margin: 0 1mm; color: #333; letter-spacing: -0.08em; }
  .toc-item .toc-leader::after { content: "······················································································································································"; }
  .toc-item .toc-page { flex: none; min-width: 6mm; text-align: right; }
  .toc-item.lv2 { padding-left: 1.5em; } .toc-item.lv3 { padding-left: 3em; } .toc-item.lv4 { padding-left: 4.5em; } .toc-item.lv5 { padding-left: 6em; }

  /* ---- 본문 ---- */
  .body-section { text-align: justify; word-break: keep-all; overflow-wrap: break-word; letter-spacing: -0.02em; }
  .body-section h2 { font-family: ${HEADING_FONT}; font-size: 11pt; font-weight: 600; margin: 1.6em 0 0.3em; letter-spacing: 0; text-align: left; break-after: avoid; }
  .body-section.lv2 h2 { margin-top: 3.2em; }
  .body-section.first h2, .body-section.no-gap h2 { margin-top: 0; }
  .body-section p { margin: 0 0 0.4em; text-indent: 2.5em; }
  .body-section ul, .body-section ol { margin: 0 0 0.4em; padding-left: 2.5em; }
  .body-section ul { list-style: none; }
  .body-section ul > li::before { content: "○ "; margin-left: -1.4em; display: inline-block; width: 1.4em; }
  .body-section ul ul > li::before { content: "- "; }
  .body-section li p { text-indent: 0; }
  .body-section pre { font-size: 9.5pt; white-space: pre-wrap; margin: 0 0 0.4em 2.5em; }

  figure { margin: 1.6em 0; break-inside: avoid; text-align: center; }
  figure img { max-width: 100%; }
  .diagram { display: flex; justify-content: center; }
  /* 도식 안의 라벨(<p>)이 본문 서식(들여쓰기·자간·줄바꿈 규칙)을 상속하면 렌더링 때 잰 노드 폭보다 글자가 넓어져 끝이 잘린다. 도식 안에서는 초기화한다. */
  .body-section .diagram p { margin: 0; text-indent: 0; }
  .body-section .diagram, .body-section .diagram * { letter-spacing: normal; word-break: normal; text-indent: 0; }
  .diagram svg { max-width: 100%; height: auto; }
  .diagram-fallback { font-size: 9pt; text-align: left; border: 0.2mm dashed #888; padding: 2mm; white-space: pre-wrap; }
  .doc-caption { font-family: ${HEADING_FONT}; font-size: 11pt; font-weight: 600; text-align: center; margin: 0 0 2mm; }
  /* 행이 많은 표는 쪽을 넘어 이어지게 한다(머리행 반복, 행은 쪽 경계에서 잘리지 않음). 캡션만 쪽 끝에 남지 않도록 붙여 둔다. */
  figure.doc-table-long { break-inside: auto; }
  figure.doc-table-long > .doc-caption { break-after: avoid; }
  .nowrap { white-space: nowrap; }
  figure > img + .doc-caption, figure > .diagram + .doc-caption, figure > .diagram-fallback + .doc-caption { margin: 2mm 0 0; }

  table.doc-table { border-collapse: collapse; width: 100%; border: 0.4mm solid #000; text-indent: 0; }
  table.doc-table thead { display: table-header-group; }
  table.doc-table tr { break-inside: avoid; }
  table.doc-table th, table.doc-table td { border: 0.12mm solid #444; padding: 1.2mm 2mm; font-size: 10pt; text-align: center; line-height: 1.5; letter-spacing: -0.03em; }
  table.doc-table th { font-family: ${HEADING_FONT}; font-weight: 600; background: #d9d9d9; border-bottom: 0.4mm solid #000; }
  .hint { color: #666; }
</style>`;
