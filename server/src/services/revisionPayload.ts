import { renderMermaid } from "./diagramRender";
import { unprocessable } from "../http";
import { assertValidAssetUrl, assetNameOf } from "./uploads";

const isScalar = (v: unknown) => v === null || ["string", "number", "boolean"].includes(typeof v);

/**
 * 렌더링(미리보기·PDF·한글·Word)이 기대하는 payload 모양인지 확인한다. 모양이 틀린 블록 하나가 문서 전체의 출력을 500으로 만들지 않게 저장 전에 거절한다(422).
 * 표: rows는 행(배열)의 배열, 칸은 글자·숫자, columns는 글자 배열. 글·캡션·도식 코드는 글자.
 */
export function assertPayloadShape(p: Record<string, unknown>): void {
  for (const key of ["markdown", "caption", "mermaidSource"]) {
    if (p[key] !== undefined && typeof p[key] !== "string") throw unprocessable(`${key}는 글자여야 합니다.`);
  }
  if (p.rows !== undefined) {
    if (!Array.isArray(p.rows) || !p.rows.every((r) => Array.isArray(r) && r.every(isScalar))) throw unprocessable("표의 rows는 행(칸의 배열)의 배열이어야 합니다.");
    if (p.columns !== undefined && (!Array.isArray(p.columns) || !p.columns.every(isScalar))) throw unprocessable("표의 columns는 열 이름의 배열이어야 합니다.");
  } else if (p.columns !== undefined && !Array.isArray(p.columns)) throw unprocessable("표의 columns는 열 이름의 배열이어야 합니다.");
}

/**
 * 리비전 payload를 저장하기 전에 다듬는다.
 *  - 다이어그램(mermaidSource)이 있으면 서버가 검증·렌더링해 svg를 payload에 함께 저장한다(문법 오류는 422).
 *  - 클라이언트가 보낸 svg/renderer는 신뢰하지 않고 버린다 — 저장된 svg는 미리보기·PDF HTML에 그대로 들어가므로 서버가 만든 것만 허용한다.
 */
export async function prepareRevisionPayload(payload: unknown): Promise<unknown> {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return payload;
  const p = { ...(payload as Record<string, unknown>) };
  assertValidAssetUrl(p); // 우리가 발급한 이미지 경로만 허용(임의의 주소·경로 저장 방지)
  assertPayloadShape(p);
  delete p.svg;
  delete p.renderer;
  p.ai = sanitizeAi(p.ai);
  if (p.ai === undefined) delete p.ai;
  if (typeof p.mermaidSource === "string" && p.mermaidSource.trim()) {
    const { svg, renderer } = await renderMermaid(p.mermaidSource);
    p.svg = svg;
    p.renderer = renderer;
  }
  return p;
}

export type DiagramCache = Map<string, { svg: string; renderer: string } | null>;

/** 옛 서버에 모양이 틀린 채 저장돼 있던 표·글을 렌더링할 수 있는 모양으로 고친다(가져오기 전체를 거절하지 않게). 고쳤으면 true. */
function repairPayloadShape(p: Record<string, unknown>): boolean {
  let repaired = false;
  for (const key of ["markdown", "caption", "mermaidSource"]) {
    if (p[key] !== undefined && typeof p[key] !== "string") {
      p[key] = p[key] === null ? "" : String(p[key]);
      repaired = true;
    }
  }
  const cell = (c: unknown) => (isScalar(c) ? c : JSON.stringify(c));
  if (p.rows !== undefined) {
    const rows = Array.isArray(p.rows) ? p.rows : [];
    const fixed = rows.filter(Array.isArray).map((r: unknown[]) => r.map(cell));
    if (!Array.isArray(p.rows) || fixed.length !== rows.length || rows.some((r) => Array.isArray(r) && !r.every(isScalar))) repaired = true;
    p.rows = fixed;
  }
  if (p.columns !== undefined && (!Array.isArray(p.columns) || !p.columns.every(isScalar))) {
    p.columns = Array.isArray(p.columns) ? p.columns.map(cell) : [];
    repaired = true;
  }
  return repaired;
}

/**
 * 프로젝트 이전 파일에서 온 리비전 payload를 저장 전에 다듬는다. 파일은 외부에서 온 것이라 믿지 않는다:
 *  - 파일에 든 svg/renderer는 버린다(화면·미리보기 HTML에 그대로 들어가므로). 그림이 있던 도식은 서버가 다시 그린 것(cache)만 넣는다.
 *    render=true면 cache에 없는 코드를 지금 그린다(가져오기는 트랜잭션 밖에서 미리 그려 cache를 채운다 — prerender).
 *    그릴 수 없으면(옛 문법, Chrome 없음) svg 없이 저장한다 — 화면·PDF는 코드를 보여 주고, 편집기에서 다시 저장하면 그려진다.
 *  - 발급하지 않은 형식의 assetUrl은 지운다. 모양이 틀린 표·글은 고친다(repaired). ai 표시는 정해진 모양만.
 *  - 객체가 아닌 payload는 거절한다(422).
 */
export async function prepareImportedPayload(
  payload: unknown,
  opts: { render: boolean; cache: DiagramCache }
): Promise<{ payload: unknown; rendered: boolean; repaired: boolean }> {
  // DB에 따라 payload가 JSON 문자열로 들어 있을 수 있다. 같은 모양으로 돌려준다.
  let value = payload;
  const asText = typeof payload === "string";
  if (asText) {
    try {
      value = JSON.parse(payload as string);
    } catch {
      value = null;
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw unprocessable("이전 파일을 읽을 수 없습니다: 블록 내용(payload)이 올바르지 않습니다.");
  const p = { ...(value as Record<string, unknown>) };
  let repaired = repairPayloadShape(p);
  if (p.assetUrl !== undefined && !assetNameOf(p.assetUrl)) {
    delete p.assetUrl;
    repaired = true;
  }
  // 원본에 그림이 있던 도식만 다시 그린다(그림 없이 저장된 양식 예시는 그대로 그림 없이 둔다 — 원본과 같은 내용).
  const hadSvg = typeof p.svg === "string" && p.svg !== "";
  delete p.svg;
  delete p.renderer;
  p.ai = sanitizeAi(p.ai);
  if (p.ai === undefined) delete p.ai;
  let rendered = true;
  if (hadSvg && typeof p.mermaidSource === "string" && p.mermaidSource.trim()) {
    let hit = opts.cache.get(p.mermaidSource);
    if (hit === undefined && opts.render) {
      hit = await renderMermaid(p.mermaidSource).catch(() => null);
      opts.cache.set(p.mermaidSource, hit);
    }
    if (hit) {
      p.svg = hit.svg;
      p.renderer = hit.renderer;
    } else rendered = false;
  }
  return { payload: asText ? JSON.stringify(p) : p, rendered, repaired };
}

/** AI 초안 표시는 우리가 정한 모양만 저장한다(임의의 값을 문서에 끼워 넣지 못하게). 모양이 맞지 않으면 버린다. */
function sanitizeAi(value: unknown): { model: string; generatedAt: string; reviewed: boolean } | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const v = value as Record<string, unknown>;
  if (typeof v.model !== "string" || typeof v.generatedAt !== "string" || Number.isNaN(Date.parse(v.generatedAt))) return undefined;
  return { model: v.model.slice(0, 80), generatedAt: new Date(v.generatedAt).toISOString(), reviewed: v.reviewed === true };
}
