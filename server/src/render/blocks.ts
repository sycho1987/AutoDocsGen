import MarkdownIt from "markdown-it";
import { escapeHtml } from "./format";

const md = new MarkdownIt();

// 업로드 이미지는 서버가 정적 서빙하는 경로(/uploads)이므로 PDF/미리보기 모두 이 서버의 절대 주소로 가져온다.
export const ASSET_ORIGIN = `http://localhost:${process.env.PORT || 3001}`;

// 편집기 textarea에서 줄을 바꿔 입력한 문장(예: "○ 항목" 여러 줄)은 마크다운 기본 동작으로는 한 문단으로 합쳐져 버린다.
// 별첨1-2 서식처럼 줄마다 별도 문단(각각 들여쓰기)이 되도록, 목록 항목이 아닌 연속된 줄 사이에 빈 줄을 넣어 준다.
const LIST_LINE = /^\s*([-*+]|\d+[.)])\s/;
export function paragraphizeMarkdown(src: string): string {
  const lines = src.split("\n");
  const out: string[] = [];
  lines.forEach((line, i) => {
    out.push(line);
    const next = lines[i + 1];
    if (next !== undefined && line.trim() && next.trim() && !LIST_LINE.test(line) && !LIST_LINE.test(next) && !/^(\s{4}|\t|```)/.test(next)) {
      out.push("");
    }
  });
  return out.join("\n");
}

// 이 행 수를 넘는 표는 한 쪽에 붙여 두지 않고 쪽을 넘어 이어지도록 허용한다(머리행은 쪽마다 반복). 그 이하는 통째로 한 쪽에 둔다.
export const LONG_TABLE_ROWS = 12;

// 하이픈이 들어간 식별자(FUNC-001, R-AAA-SFR-001 등)는 하이픈에서 줄바꿈되면 읽기 어려우므로 한 덩어리로 유지한다.
// 너무 긴 토큰(24자 초과)은 표 밖으로 넘칠 수 있어 줄바꿈을 허용한다.
const IDENTIFIER = /[A-Za-z0-9_.]+(?:[-–][A-Za-z0-9_.]+)+/g;
export function cellHtml(text: string): string {
  return escapeHtml(text).replace(IDENTIFIER, (m) => (m.length <= 24 ? `<span class="nowrap">${m}</span>` : m));
}

export interface CaptionCounters {
  table: number;
  figure: number;
}

// 별첨1-2 서식 규정: 표 번호·제목은 상단 중앙정렬, 그림 번호·제목은 하단 중앙정렬, 둘 다 문서 전체에서 순서대로 자동 부여한다.
export function renderBlockHtml(payload: Record<string, unknown>, counters: CaptionCounters): string {
  const caption = typeof payload.caption === "string" ? payload.caption : "";
  const captionText = (label: string, no: number) => `${label} ${no}${caption ? `. ${escapeHtml(caption)}` : ""}`;

  if (typeof payload.markdown === "string") {
    return md.render(paragraphizeMarkdown(payload.markdown));
  }
  if (Array.isArray(payload.rows)) {
    counters.table += 1;
    const columns = (payload.columns as string[]) ?? [];
    const rows = payload.rows as string[][];
    const longTable = rows.length > LONG_TABLE_ROWS;
    return `<figure class="doc-figure${longTable ? " doc-table-long" : ""}">
      <figcaption class="doc-caption">${captionText("표", counters.table)}</figcaption>
      <table class="doc-table"><thead><tr>${columns
        .map((c) => `<th>${cellHtml(c)}</th>`)
        .join("")}</tr></thead><tbody>${rows
        .map((r) => `<tr>${r.map((c) => `<td>${cellHtml(String(c))}</td>`).join("")}</tr>`)
        .join("")}</tbody></table>
    </figure>`;
  }
  if (typeof payload.assetUrl === "string") {
    counters.figure += 1;
    return `<figure class="doc-figure">
      <img src="${ASSET_ORIGIN}${payload.assetUrl}" />
      <figcaption class="doc-caption">${captionText("그림", counters.figure)}</figcaption>
    </figure>`;
  }
  if (typeof payload.mermaidSource === "string") {
    counters.figure += 1;
    // svg는 저장할 때 서버가 렌더링해 둔 것이다(services/blocks.ts prepareRevisionPayload). 없거나 렌더링에 실패했으면 코드를 그대로 보여 준다.
    const body =
      typeof payload.svg === "string" && payload.svg
        ? `<div class="diagram">${payload.svg}</div>`
        : `<pre class="diagram-fallback">${escapeHtml(payload.mermaidSource)}</pre>`;
    return `<figure class="doc-figure">
      ${body}
      <figcaption class="doc-caption">${captionText("그림", counters.figure)}</figcaption>
    </figure>`;
  }
  return `<pre>${escapeHtml(JSON.stringify(payload))}</pre>`;
}
