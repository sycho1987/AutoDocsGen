import { buildBody } from "./body";
import { loadVersionData } from "./data";
import { escapeHtml, shortVersion } from "./format";
import { buildCoverHtml, buildHistoryHtml, buildTocHtml, buildWarningHtml } from "./frontMatter";
import { STYLE_TAG } from "./styles";

function wrapHtmlDocument(title: string, bodyInner: string, mode: "print" | "screen"): string {
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<!-- 문서에는 스크립트와 외부 자원이 필요 없다. 본문(마크다운 이미지 등)이 외부 주소를 가리켜도 PDF를 만드는 서버(Chrome)가 그 주소로 요청하지 않게 막는다. -->
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:" />
<title>${title}</title>
${STYLE_TAG}
</head>
<body class="${mode}">
  ${bodyInner}
</body>
</html>`;
}

async function buildParts(versionId: string) {
  const data = await loadVersionData(versionId);
  if (!data) return null;
  const { version } = data;
  const { tocEntries, chapters } = buildBody(data.snapshot, data.sections);
  return {
    title: `${escapeHtml(version.nameKr)} ${escapeHtml(version.versionNo)}`,
    // 머리말: "{체계명} {모델번호} {문서명}(v버전)" (별첨1-2 서식 예시). 장절번호·제목은 머리말 오른쪽 박스에 따로 표시한다.
    headerTitle: `${escapeHtml(version.projectName)}${version.modelNo ? ` ${escapeHtml(version.modelNo)}` : ""} ${escapeHtml(
      version.nameKr
    )}(${escapeHtml(shortVersion(version.versionNo, "v"))})`,
    docNumber: escapeHtml(version.documentTypeCode),
    coverHtml: buildCoverHtml(data),
    warningHtml: buildWarningHtml(data.signers),
    historyHtml: buildHistoryHtml(data),
    tocEntries,
    chapters,
  };
}

// HTML 미리보기: 머리말/꼬리말/쪽번호 없이 A4 용지 모양으로 표지부터 본문까지 이어서 보여준다.
export async function renderDocumentVersionHtml(versionId: string): Promise<string | null> {
  const parts = await buildParts(versionId);
  if (!parts) return null;
  const body = [
    parts.coverHtml,
    parts.warningHtml,
    parts.historyHtml,
    buildTocHtml(parts.tocEntries, null),
    ...parts.chapters.map((c) => c.html),
  ].join("\n");
  return wrapHtmlDocument(parts.title, body, "screen");
}

export interface PrintChunk {
  html: string;
  /** 머리말 오른쪽 박스에 표시할 "장절번호 제목". null이면 박스를 표시하지 않는다(표지). */
  headerLabel: string | null;
}

export interface BodyPrintChunk extends PrintChunk {
  /** 이 장에 속한 절들의 장절번호 — PDF 개요(outline)에서 각 절이 시작하는 쪽을 찾아 목차 쪽번호를 만드는 데 쓴다. */
  sectionNos: string[];
}

export interface PrintPlan {
  /** 머리말 왼쪽에 표시할 문서명. 이미 HTML 이스케이프되어 있다. */
  headerTitle: string;
  /** 꼬리말 오른쪽에 표시할 문서번호. 이미 HTML 이스케이프되어 있다. */
  docNumber: string;
  /** 표지, 경고, 제·개정 이력서 — 쪽번호를 매기지 않는다. */
  front: PrintChunk[];
  /** 본문 쪽수를 알아낸 뒤(목차 쪽번호가 필요하므로) 목차 인쇄 단위를 만든다. 쪽번호를 매기지 않는다. */
  buildToc: (bodyStartPages: Map<string, number>) => PrintChunk;
  /** 1단계 항목(장) 단위 본문 — 첫 장이 1쪽. */
  body: BodyPrintChunk[];
}

// 표지~목차는 쪽번호 없이, 본문 1장부터 1쪽으로 번호를 매긴다(SDD 등 별첨1-3~ 양식 예시와 동일).
// 각 쪽 머리말의 "장절번호 제목"은 장이 바뀔 때마다 갱신되어야 하는데, Chromium/Puppeteer의 헤더/푸터는 인쇄 단위(문서) 전체에
// 고정된 내용만 지원하므로 장 단위로 별도 PDF를 렌더링한 뒤 병합해서 구현한다(services/pdfExport.ts).
export async function renderDocumentVersionPrintPlan(versionId: string): Promise<PrintPlan | null> {
  const parts = await buildParts(versionId);
  if (!parts) return null;
  const wrap = (inner: string) => wrapHtmlDocument(parts.title, inner, "print");
  return {
    headerTitle: parts.headerTitle,
    docNumber: parts.docNumber,
    front: [
      { html: wrap(parts.coverHtml), headerLabel: null },
      { html: wrap(parts.warningHtml), headerLabel: "경 고" },
      { html: wrap(parts.historyHtml), headerLabel: "제·개정 이력서" },
    ],
    buildToc: (pages) => ({ html: wrap(buildTocHtml(parts.tocEntries, pages)), headerLabel: "목 차" }),
    body: parts.chapters.map((c) => ({
      html: wrap(c.html),
      headerLabel: `${escapeHtml(c.chapterNo)} ${escapeHtml(c.title)}`,
      sectionNos: c.sectionNos,
    })),
  };
}
