import { useId, useState, type FormEvent } from "react";
import { api, ApiError } from "../api/client";
import type { SearchHit, SearchResult } from "../api/types";
import { AskDocs } from "./AskDocs";
import { SearchResults } from "./SearchResults";

/** 찾기 칸(레이블 + 입력 + 찾기 버튼)과 결과. 결과를 고르면 onPick(hit, 검색어). 편집기에서는 documentId로 그 문서만 찾는다. */
export function ProjectSearch({
  projectId,
  documentId,
  label,
  onPick,
}: {
  projectId: string;
  documentId?: string;
  label: string;
  onPick: (hit: SearchHit, q: string) => void;
}) {
  const id = useId();
  const [q, setQ] = useState("");
  const [result, setResult] = useState<SearchResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const term = q.trim();
    if (term.length < 2) {
      setError("두 글자 이상 입력하세요.");
      setResult(null);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      setResult(await api.get<SearchResult>(`/projects/${projectId}/search?q=${encodeURIComponent(term)}${documentId ? `&documentId=${encodeURIComponent(documentId)}` : ""}`));
    } catch (err) {
      setResult(null);
      setError(err instanceof ApiError ? (err.detail ?? err.message) : "찾지 못했습니다.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack project-search">
      <form className="row search-form" role="search" onSubmit={submit}>
        <label htmlFor={id} className="sr-only">
          {label}
        </label>
        <input
          id={id}
          className="input"
          type="search"
          value={q}
          maxLength={100}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(e) => setQ(e.target.value)}
          placeholder={label}
        />
        <button type="submit" className="btn btn-secondary" disabled={busy}>
          찾기
        </button>
      </form>
      {error && (
        <p className="krds-hint krds-hint-invalid" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
      {result && <SearchResults hits={result.hits} truncated={result.truncated} showDocument={!documentId} onPick={(h) => onPick(h, result.q)} />}
      <AskDocs projectId={projectId} documentId={documentId} onPick={(h) => onPick(h, "")} />
    </div>
  );
}
