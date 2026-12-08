import type { SearchHit } from "../api/types";

// 찾기 결과 목록(프로젝트 홈의 찾기 창, 편집기의 "이 문서에서 찾기"가 함께 쓴다).
// 문서 결과는 문서별로 묶고(편집기에서는 문서 이름을 뺀다), 요구사항·설계·시험 결과는 그 뒤에 둔다.

const KIND_LABEL: Record<string, string> = { requirement: "요구사항", design: "설계", test: "시험" };

const docLabel = (h: Extract<SearchHit, { kind: "document" }>) => (h.deviceName ? `${h.documentTypeCode} · ${h.deviceName}` : h.documentTypeCode);

export function SearchResults({
  hits,
  truncated,
  showDocument = true,
  onPick,
  label,
}: {
  hits: SearchHit[];
  truncated: boolean;
  /** 결과마다 문서 이름을 보여 줄지(프로젝트 전체 찾기) */
  showDocument?: boolean;
  onPick: (hit: SearchHit) => void;
  /** 찾은 수 대신 보일 이름(문서에 묻기의 근거) */
  label?: string;
}) {
  if (!hits.length) return <p className="hint" role="status">찾은 곳이 없습니다.</p>;
  const groups = new Map<string, SearchHit[]>();
  for (const h of hits) {
    const key = h.kind === "document" ? (showDocument ? docLabel(h) : "이 문서") : KIND_LABEL[h.kind];
    groups.set(key, [...(groups.get(key) ?? []), h]);
  }
  return (
    <div className="stack search-results">
      {label ? <strong>{label}</strong> : <p className="hint" role="status">
        {hits.length}곳을 찾았습니다{truncated ? `(처음 ${hits.length}곳만 보여 줍니다. 검색어를 더 자세히 적으세요)` : ""}.
      </p>}
      {[...groups].map(([group, items]) => (
        <section key={group} aria-label={`${group} ${label ?? "찾기 결과"}`}>
          {showDocument && <h3 className="search-group">{group}</h3>}
          <ul className="search-list">
            {items.map((h, i) => (
              <li key={i}>
                <button type="button" className="btn btn-ghost search-hit" onClick={() => onPick(h)}>
                  <span className="search-where">
                    {h.kind === "document" ? `${h.chapterNo} ${h.sectionTitle}` : h.id} · {h.field}
                    {h.count > 1 ? ` (${h.count}곳)` : ""}
                  </span>
                  {h.field !== "절 제목" && <span className="search-snippet">{h.snippet}</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
