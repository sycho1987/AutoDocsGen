import { renderMermaid } from "./diagramRender";
import { assertValidAssetUrl } from "./uploads";

/**
 * 리비전 payload를 저장하기 전에 다듬는다.
 *  - 다이어그램(mermaidSource)이 있으면 서버가 검증·렌더링해 svg를 payload에 함께 저장한다(문법 오류는 422).
 *  - 클라이언트가 보낸 svg/renderer는 신뢰하지 않고 버린다 — 저장된 svg는 미리보기·PDF HTML에 그대로 들어가므로 서버가 만든 것만 허용한다.
 */
export async function prepareRevisionPayload(payload: unknown): Promise<unknown> {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return payload;
  const p = { ...(payload as Record<string, unknown>) };
  assertValidAssetUrl(p); // 우리가 발급한 이미지 경로만 허용(임의의 주소·경로 저장 방지)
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

/** AI 초안 표시는 우리가 정한 모양만 저장한다(임의의 값을 문서에 끼워 넣지 못하게). 모양이 맞지 않으면 버린다. */
function sanitizeAi(value: unknown): { model: string; generatedAt: string; reviewed: boolean } | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const v = value as Record<string, unknown>;
  if (typeof v.model !== "string" || typeof v.generatedAt !== "string" || Number.isNaN(Date.parse(v.generatedAt))) return undefined;
  return { model: v.model.slice(0, 80), generatedAt: new Date(v.generatedAt).toISOString(), reviewed: v.reviewed === true };
}
