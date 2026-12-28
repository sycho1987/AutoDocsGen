import { AuthImage } from "../../../components/AuthImage";
import { DiagramDownloadButtons } from "../../../components/DiagramDownloadButtons";
import type { AiDraftMeta, ContentBlock } from "../../../api/types";
import { sourceOf } from "./generatorSource";

/** 읽기 화면: 저장된 내용을 그대로 보여 준다(문서에 들어가는 모양에 가깝게). 내려받기는 최신 저장본만 주므로 이전 내용을 볼 때는 downloads를 끈다. */
export function BlockView({ block, downloads = true }: { block: ContentBlock; downloads?: boolean }) {
  const p = (block.latestRevision?.payload ?? {}) as Record<string, unknown>;
  const caption = typeof p.caption === "string" && p.caption ? p.caption : "";
  if (block.blockType === "TEXT") {
    const md = typeof p.markdown === "string" ? p.markdown : "";
    return <div className="block-view mt-2 text-pre">{md.trim() ? md : <span className="hint">(내용 없음)</span>}</div>;
  }
  if (block.blockType === "TABLE") {
    const columns = Array.isArray(p.columns) ? (p.columns as string[]) : [];
    const rows = Array.isArray(p.rows) ? (p.rows as string[][]) : [];
    const generator = p.generator as { kind: string } | undefined;
    return (
      <div className="stack mt-2">
        {generator && <span className="badge badge-info">자동 생성 · {sourceOf(generator.kind)}</span>}
        {caption && <strong className="block-caption">표 · {caption}</strong>}
        {columns.length === 0 ? (
          <span className="hint">(표 내용 없음)</span>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {columns.map((c, i) => (
                    <th key={i} scope="col">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => (
                  <tr key={i}>
                    {row.map((cell, j) => (
                      <td key={j}>{cell}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  }
  if (block.blockType === "IMAGE") {
    const assetUrl = typeof p.assetUrl === "string" ? p.assetUrl : "";
    return (
      <div className="stack mt-2">
        {assetUrl ? (
          <div className="image-frame">
            <AuthImage assetUrl={assetUrl} alt={caption} />
          </div>
        ) : (
          <span className="hint">(이미지 없음)</span>
        )}
        {caption && <strong className="block-caption">그림 · {caption}</strong>}
      </div>
    );
  }
  const svg = typeof p.svg === "string" ? p.svg : "";
  const ai = p.ai as AiDraftMeta | undefined;
  const generator = p.generator as { kind: string } | undefined;
  return (
    <div className="stack mt-2">
      <div className="row gap-1">
        {generator && <span className="badge badge-info">자동 생성 · {sourceOf(generator.kind)}</span>}
        {ai && <span className={`badge ${ai.reviewed ? "badge-info" : "badge-warning"}`}>{ai.reviewed ? "AI 초안 · 확인함" : "AI 초안 · 확인 필요"}</span>}
      </div>
      {svg ? <div className="diagram-view" dangerouslySetInnerHTML={{ __html: svg }} /> : <span className="hint">(저장된 도식 없음)</span>}
      {caption && <strong className="block-caption">그림 · {caption}</strong>}
      {svg && downloads && <DiagramDownloadButtons blockId={block.id} name={caption ? `도식 "${caption}"` : "도식"} />}
    </div>
  );
}
