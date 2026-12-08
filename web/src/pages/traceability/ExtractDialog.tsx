import { useMemo, useRef, useState } from "react";
import { api, ApiError } from "../../api/client";
import type { RequirementMeta } from "../../api/traceability-types";
import { AiProgress } from "../../components/AiFeature";
import { FileUploadButton } from "../../components/FileUploadButton";
import { Modal } from "../../components/Modal";
import { useAiRequest } from "../../lib/useAi";
import { useConfirmDiscard, useUnsavedChanges } from "../../lib/unsavedChanges";

// 제안요청서·체계 규격 같은 원문에서 요구사항을 뽑는다(선택 기능). 원문의 모든 문장을 왼쪽에 두고 뽑은 것을 오른쪽에 두어 빠진 것을 눈으로 찾게 한다.
// 원문은 서버에 저장하지 않고 이 창이 들고 있다가 조금씩 보낸다. 본문은 원문 그대로이고, 고른 것만 체계 요구사항으로 추가한다.
interface Line {
  text: string;
  clause: string;
}
interface Source {
  format: string;
  pages: number | null;
  lines: Line[];
  truncated: boolean;
}
interface Item {
  lines: number[];
  title: string;
  text: string;
  category: string;
  subcategory: string;
  existing: string | null;
  picked: boolean;
  /** 추가한 뒤의 식별자 */
  added?: string;
}
const panelStyle = { width: "min(120rem, 96vw)", height: "auto", maxHeight: "92vh", overflowY: "auto" } as const;

/** 한 번에 보낼 만큼씩 나눈다 */
function batches(lines: Line[]): [number, number][] {
  const out: [number, number][] = [];
  let from = 0;
  let size = 0;
  lines.forEach((l, i) => {
    if (i > from && (i - from >= 25 || size + l.text.length > 5000)) {
      out.push([from, i]);
      from = i;
      size = 0;
    }
    size += l.text.length;
  });
  if (from < lines.length) out.push([from, lines.length]);
  return out;
}

export function ExtractDialog({ projectId, meta, onClose, onChanged }: { projectId: string; meta: RequirementMeta | null; onClose: () => void; onChanged: () => Promise<unknown> }) {
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [source, setSource] = useState<Source | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [done, setDone] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const stop = useRef(false);
  const ai = useAiRequest<{ model: string; items: Omit<Item, "picked">[] }>();
  const parts = useMemo(() => batches(source?.lines ?? []), [source]);
  const chosen = items.filter((i) => i.picked && !i.added);
  useUnsavedChanges(chosen.length > 0);
  const confirmDiscard = useConfirmDiscard();
  const close = () => {
    if (confirmDiscard()) onClose();
  };
  const fail = (err: unknown) => setError(err instanceof ApiError ? err.detail ?? err.message : "요청에 실패했습니다.");

  async function read(file?: File) {
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      if (file) form.append("file", file);
      else form.append("text", text);
      setSource(await api.postForm<Source>(`/projects/${projectId}/source-text`, form));
      setItems([]);
      setDone(0);
      setMessage(null);
      if (file && !name) setName(file.name.replace(/\.[^.]+$/, "").slice(0, 300));
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  async function extract() {
    if (!source) return;
    stop.current = false;
    for (let n = done; n < parts.length && !stop.current; n++) {
      const [from, to] = parts[n];
      const r = await ai.request(`/projects/${projectId}/ai-extract-requirements`, { lines: source.lines.slice(from, to).map((l) => l.text) });
      if (!r) return; // 오류는 AiProgress가 보이고, 다시 누르면 이어서 한다
      setItems((prev) => {
        const taken = new Set(prev.flatMap((i) => i.lines));
        return [...prev, ...r.items.map((i) => ({ ...i, lines: i.lines.map((k) => k + from), picked: !i.existing })).filter((i) => !i.lines.some((k) => taken.has(k)))];
      });
      setDone(n + 1);
    }
  }

  async function add() {
    setBusy(true);
    setError(null);
    let count = 0;
    try {
      for (const i of chosen) {
        const line = source!.lines[i.lines[0]];
        const made = await api.post<{ id: string }>(`/projects/${projectId}/requirements`, {
          category: i.category, subcategory: i.subcategory, title: i.title.trim() || undefined, description: i.text, source: name.trim() || undefined, sourceRef: line.clause || undefined,
        });
        count++;
        setItems((prev) => prev.map((x) => (x.lines[0] === i.lines[0] ? { ...x, added: made.id } : x)));
      }
    } catch (err) {
      fail(err);
    } finally {
      if (count) setMessage(`체계 요구사항 ${count}건을 추가했습니다.`);
      await onChanged();
      setBusy(false);
    }
  }

  const change = (at: number, patch: Partial<Item>) => setItems((prev) => prev.map((x) => (x.lines[0] === at ? { ...x, ...patch } : x)));
  const starts = new Map(items.map((i) => [i.lines[0], i]));
  const covered = new Set(items.flatMap((i) => i.lines.slice(1)));
  const kinds = meta?.subcategories ?? [];
  const seen = source && done > 0 ? parts[done - 1][1] : 0; // 여기까지 AI가 보았다

  return (
    <Modal title="원문에서 요구사항 뽑기" onClose={close} panelStyle={panelStyle}>
      <div className="stack">
        <p className="hint">
          제안요청서·체계 규격의 문장 가운데 요구사항인 것을 AI가 골라 줍니다. 원문은 서버에 저장하지 않습니다. <strong>비밀·대외비 자료는 이 서버와 LLM에 넣어도 되는지 먼저 확인하세요.</strong>
        </p>
        {error && <div role="alert" className="banner banner-danger">{error}</div>}
        {message && <div role="status" className="banner banner-info">{message}</div>}
        {!source ? (
          <>
            <FileUploadButton accept=".hwp,.hwpx,.pdf" label="한글·PDF 파일 선택" disabled={busy} onFile={(f) => void read(f)} />
            <div className="field">
              <label htmlFor="extract-text">또는 글 붙여넣기</label>
              <textarea id="extract-text" className="textarea" maxLength={500000} value={text} onChange={(e) => setText(e.target.value)} />
            </div>
            <div>
              <button type="button" className="btn btn-secondary" disabled={busy || !text.trim()} onClick={() => void read()}>
                붙여넣은 글 읽기
              </button>
            </div>
            {busy && <p role="status">원문을 읽는 중입니다…</p>}
          </>
        ) : (
          <>
            <div className="field">
              <label htmlFor="extract-name">출처(문서 이름)</label>
              <input id="extract-name" className="input" maxLength={300} aria-describedby="extract-name-hint" value={name} onChange={(e) => setName(e.target.value)} />
              <span id="extract-name-hint" className="hint">추가하는 요구사항의 출처에 들어갑니다. 조항 번호는 출처 항목에 들어갑니다.</span>
            </div>
            {source.truncated && <p role="status" className="banner banner-warning">원문이 길어 앞의 {source.lines.length}문장만 읽었습니다. 나머지는 나누어 올리세요.</p>}
            <div className="row">
              {done < parts.length &&
                (ai.running ? (
                  <button type="button" className="btn btn-tertiary" onClick={() => (stop.current = true)}>
                    이번 묶음까지만 하기
                  </button>
                ) : (
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void extract()}>
                    {done === 0 ? "요구사항 뽑기" : "이어서 뽑기"}
                  </button>
                ))}
              <button
                type="button"
                className="btn btn-text"
                disabled={ai.running || busy}
                onClick={() => {
                  if (chosen.length && !window.confirm("추가하지 않은 요구사항이 사라집니다. 계속할까요?")) return;
                  setSource(null);
                  setItems([]);
                }}
              >
                다른 원문 고르기
              </button>
              <span className="hint" role="status">
                문장 {source.lines.length}개 · {done}/{parts.length}묶음 처리 · 요구사항 {items.length}건
              </span>
            </div>
            <AiProgress running={ai.running} error={ai.error} />
            <div className="table-wrap dialog-table">
              <table>
                <caption className="sr-only">원문과 뽑은 요구사항</caption>
                <thead>
                  <tr>
                    <th scope="col">조항</th>
                    <th scope="col" className="extract-col">원문</th>
                    <th scope="col" className="extract-col">요구사항</th>
                  </tr>
                </thead>
                <tbody>
                  {source.lines.map((l, n) => {
                    const i = starts.get(n);
                    return (
                      <tr key={n}>
                        <td className="nowrap">{l.clause}</td>
                        <td>{l.text}</td>
                        {i ? (
                          <td rowSpan={i.lines.length}>
                            {i.added ? (
                              <span className="badge badge-info">{i.added} 추가함</span>
                            ) : (
                              <div className="stack gap-1">
                                <label className="row gap-1">
                                  <input type="checkbox" checked={i.picked} onChange={(e) => change(n, { picked: e.target.checked })} /> 추가
                                  {i.existing && <span className="badge badge-warning">{i.existing}과 같은 글</span>}
                                </label>
                                <input className="input" aria-label={`${n + 1}번째 문장의 요구사항 제목`} maxLength={300} value={i.title} onChange={(e) => change(n, { title: e.target.value })} />
                                <select
                                  className="select"
                                  aria-label={`${n + 1}번째 문장의 세부 구분`}
                                  value={i.subcategory}
                                  onChange={(e) => change(n, { subcategory: e.target.value, category: kinds.find((k) => k.code === e.target.value)?.category ?? i.category })}
                                >
                                  {kinds.map((k) => (
                                    <option key={k.code} value={k.code}>
                                      {k.category} · {k.label}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}
                          </td>
                        ) : (
                          !covered.has(n) && (
                            <td>
                              {n < seen && (
                                <button
                                  type="button"
                                  className="btn btn-text"
                                  aria-label={`${n + 1}번째 문장을 요구사항으로`}
                                  onClick={() => setItems((prev) => [...prev, { lines: [n], title: "", text: l.text, category: "SFR", subcategory: "FUNCTION", existing: null, picked: true }])}
                                >
                                  + 요구사항으로
                                </button>
                              )}
                            </td>
                          )
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="row justify-end">
              <button type="button" className="btn btn-tertiary" onClick={close}>
                닫기
              </button>
              <button type="button" className="btn btn-primary" disabled={busy || ai.running || chosen.length === 0} onClick={() => void add()}>
                {busy ? "추가하는 중…" : `고른 ${chosen.length}건을 체계 요구사항으로 추가`}
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
