import MarkdownIt from "markdown-it";
import { assetDataUri } from "../services/uploads";
import { escapeHtml } from "./format";

// 업로드 이미지는 공개 주소가 없으므로 PDF·미리보기 HTML에 data URI로 직접 넣는다(자기완결적이라 인증·네트워크가 필요 없다).
export function assetImgHtml(assetUrl: unknown): string {
  const src = assetDataUri(assetUrl);
  return src ? `<img src="${src}" alt="" />` : `<p class="hint">(이미지를 불러올 수 없습니다)</p>`;
}

const md = new MarkdownIt();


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
// 해시값·긴 함수 이름처럼 줄을 바꿀 자리(공백·하이픈·빗금)가 없는 글자가 길면 표가 종이 밖으로 밀린다. 그런 글자에만 줄바꿈 자리를 넣는다.
const UNBREAKABLE = /[^\s\-–/]{33,}/gu;
const BREAK_EVERY = /.{16}(?=.)/gu;
const BREAK_MARK = "\u0001";
export function cellHtml(text: string): string {
  const marked = text.replace(UNBREAKABLE, (run) => run.replace(BREAK_EVERY, (part) => part + BREAK_MARK));
  return escapeHtml(marked)
    .replace(IDENTIFIER, (m) => (m.length <= 24 ? `<span class="nowrap">${m}</span>` : m))
    .replaceAll(BREAK_MARK, "<wbr>");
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
    // 저장할 때 모양을 검증하지만(revisionPayload.ts), 예전에 저장된 깨진 표 하나가 문서 전체 출력을 막지 않게 여기서도 걸러 낸다.
    const columns = Array.isArray(payload.columns) ? (payload.columns as unknown[]).map(String) : [];
    const rows = (payload.rows as unknown[]).filter(Array.isArray) as unknown[][];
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
      ${assetImgHtml(payload.assetUrl)}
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
