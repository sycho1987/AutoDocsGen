import { useEffect, useState } from "react";
import { api } from "../../api/client";
import type { BlockHistoryEntry, ContentBlock, ContentBlockRevision } from "../../api/types";
import { Modal } from "../../components/Modal";
import { type Kind, type Part, diffTable, diffText } from "../../lib/revisionDiff";
import { BlockView } from "./blocks/BlockView";

const timeOf = (iso: string) => new Date(iso).toLocaleString("ko-KR", { dateStyle: "medium", timeStyle: "short" });
const whoOf = (h: BlockHistoryEntry) => (h.auto ? "자동 생성" : (h.authorName ?? "양식 예시"));
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 블록의 이전 내용을 골라 지금 내용과 비교하고 되돌린다. 되돌리기는 새로 저장하는 것이라 이력은 사라지지 않는다. */
export function BlockHistoryModal({ block, canRestore, blockedReason, onClose, onRestored }: {
  block: ContentBlock;
  canRestore: boolean;
  /** 되돌릴 수 없는 이유(고정 절, 보기 권한) */
  blockedReason?: string;
  onClose: () => void;
  onRestored: (notice: string) => void;
}) {
  const latestId = block.latestRevision?.id ?? "";
  const [list, setList] = useState<BlockHistoryEntry[] | null>(null);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<ContentBlockRevision | null>(null);
  const [showDiff, setShowDiff] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    api
      .get<BlockHistoryEntry[]>(`/blocks/${block.id}/history`)
      .then((h) => {
        if (!alive) return;
        setList(h);
        // 처음에는 바로 앞 내용을 고른다(방금 잘못 저장한 것을 되돌리는 경우가 가장 많다).
        setChosenId(h.find((x) => x.id !== latestId)?.id ?? null);
      })
      .catch((e) => alive && setError(errorText(e)));
    return () => {
      alive = false;
    };
  }, [block.id, latestId]);

  useEffect(() => {
    if (!chosenId) return;
    let alive = true;
    api
      .get<ContentBlockRevision>(`/blocks/${block.id}/revisions/${chosenId}`)
      .then((r) => {
        if (!alive) return;
        setLoaded(r);
        setError("");
      })
      .catch((e) => alive && setError(errorText(e)));
    return () => {
      alive = false;
    };
  }, [block.id, chosenId]);

  const entry = list?.find((h) => h.id === chosenId);
  const shown = loaded && loaded.id === chosenId ? loaded : null;
  const earlier = list?.filter((h) => h.id !== latestId) ?? [];

  async function restore() {
    if (!entry) return;
    setBusy(true);
    setError("");
    try {
      await api.post(`/blocks/${block.id}/revisions/${entry.id}/restore`, { latestRevisionId: latestId });
      onRestored(`${timeOf(entry.createdAt)}의 내용으로 되돌렸습니다. 되돌리기 전 내용도 "이전 내용"에 남아 있습니다.`);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  return (
    <Modal title="이전 내용" onClose={onClose}>
      {error && <div className="banner banner-danger" role="alert">{error}</div>}
      <div className="history-layout">
        <nav aria-label="저장한 때">
          {!list && !error && <p className="hint" role="status">불러오는 중...</p>}
          {list && earlier.length === 0 && <p className="hint">이전 내용이 없습니다.</p>}
          <ol className="history-list">
            {earlier.map((h) => (
              <li key={h.id}>
                <button type="button" className="history-item" aria-current={h.id === chosenId || undefined} onClick={() => setChosenId(h.id)}>
                  <span className="history-time">{timeOf(h.createdAt)}</span>
                  <span className="hint">{h.revisionNo}번째 저장 · {whoOf(h)}</span>
                  {h.versions.map((v) => (
                    <span key={v} className="badge badge-info">{v}</span>
                  ))}
                </button>
              </li>
            ))}
          </ol>
        </nav>

        <section className="history-content" aria-label="고른 이전 내용">
          {chosenId && !shown && !error && <p className="hint" role="status">불러오는 중...</p>}
          {shown && (
            <>
              <label className="row">
                <input type="checkbox" checked={showDiff} onChange={(e) => setShowDiff(e.target.checked)} />
                지금 내용과 비교
              </label>
              {showDiff ? <Comparison block={block} previous={shown} /> : <BlockView block={{ ...block, latestRevision: shown }} downloads={false} />}
            </>
          )}
        </section>
      </div>

      <div className="history-footer">
        {canRestore ? (
          <span className="hint">
            {block.scope === "SHARED" && "공유 블록이라 이 블록을 쓰는 모든 문서에 반영됩니다. "}
            {entry?.auto && "자동 생성된 내용이지만, 되돌리면 직접 고친 것으로 보아 자료가 바뀌어도 자동으로 갱신되지 않습니다. "}
            확정한 버전은 바뀌지 않습니다.
          </span>
        ) : (
          <span className="hint">{blockedReason}</span>
        )}
        {canRestore && (
          <button type="button" className="btn btn-primary" disabled={!shown || busy} onClick={restore}>
            이 내용으로 되돌리기
          </button>
        )}
      </div>
    </Modal>
  );
}

type Payload = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : "");
const cells = (v: unknown): string[] => (Array.isArray(v) ? v.map((c) => (c === null || c === undefined ? "" : String(c))) : []);
const tableOf = (p: Payload) => ({ columns: cells(p.columns), rows: Array.isArray(p.rows) ? p.rows.map(cells) : [] });

/** 색만으로 가르지 않게 추가는 밑줄, 삭제는 취소선을 함께 쓴다(ins/del). */
function Parts({ parts }: { parts: Part[] }) {
  return parts.map((p, i) =>
    p.kind === "add" ? <ins key={i} className="diff-add">{p.text}</ins> : p.kind === "del" ? <del key={i} className="diff-del">{p.text}</del> : <span key={i}>{p.text}</span>
  );
}

const ROW_LABEL: Record<Kind | "change", string> = { same: "", add: "생김", del: "없어짐", change: "바뀜" };

function Comparison({ block, previous }: { block: ContentBlock; previous: ContentBlockRevision }) {
  const now = (block.latestRevision?.payload ?? {}) as Payload;
  const old = (previous.payload ?? {}) as Payload;
  const caption = diffText(str(now.caption), str(old.caption));
  const captionLine = caption.length > 0 && (
    <strong className="block-caption">
      {block.blockType === "TABLE" ? "표" : "그림"} · <Parts parts={caption} />
    </strong>
  );

  if (block.blockType === "IMAGE" || block.blockType === "DIAGRAM") {
    const key = block.blockType === "IMAGE" ? "assetUrl" : "mermaidSource";
    const same = str(now[key]) === str(old[key]);
    return (
      <div className="stack">
        {same && <p className="hint">{caption.some((p) => p.kind !== "same") ? "그림은 지금과 같고 제목만 다릅니다." : "지금 내용과 같습니다."}</p>}
        <div className="history-pair">
          <figure>
            <figcaption>이전</figcaption>
            <BlockView block={{ ...block, latestRevision: previous }} downloads={false} />
          </figure>
          <figure>
            <figcaption>지금</figcaption>
            <BlockView block={block} downloads={false} />
          </figure>
        </div>
      </div>
    );
  }

  if (block.blockType === "TEXT") {
    const parts = diffText(str(now.markdown), str(old.markdown));
    return (
      <div className="stack">
        <Legend changed={parts.some((p) => p.kind !== "same")} />
        <div className="block-view">{parts.length ? <Parts parts={parts} /> : <span className="hint">(내용 없음)</span>}</div>
      </div>
    );
  }

  const d = diffTable(tableOf(now), tableOf(old));
  const changed = [...d.columns, ...d.rows].some((x) => x.kind !== "same") || caption.some((p) => p.kind !== "same");
  return (
    <div className="stack">
      <Legend changed={changed} />
      {captionLine}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">변경</th>
              {d.columns.map((c, i) => (
                <th key={i} scope="col">
                  <Parts parts={[{ kind: c.kind, text: c.name }]} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {d.rows.map((r, i) => (
              <tr key={i}>
                <td>{ROW_LABEL[r.kind]}</td>
                {r.cells.map((c, j) => (
                  <td key={j}>
                    <Parts parts={c} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Legend({ changed }: { changed: boolean }) {
  if (!changed) return <p className="hint">지금 내용과 같습니다.</p>;
  return (
    <p className="hint">
      <ins className="diff-add">되돌리면 생기는 것</ins> · <del className="diff-del">되돌리면 없어지는 것</del>
    </p>
  );
}
