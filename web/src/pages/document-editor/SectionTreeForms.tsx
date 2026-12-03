import { useState } from "react";
import type { SectionTailoringRecord } from "../../api/types";

/** 표준 목차에서 제외한 절 목록 — 사유를 보여 주고 복원할 수 있다. */
export function RemovedSections({
  removed,
  busy,
  onRestore,
}: {
  removed: SectionTailoringRecord[];
  busy: boolean;
  onRestore: (chapterNo: string) => void;
}) {
  if (removed.length === 0) return null;
  return (
    <details className="krds-disclosure mt-3">
      <summary>제외한 절 ({removed.length})</summary>
      <div className="expand-in stack gap-1">
        {removed.map((r) => (
          <div key={r.chapterNo} className="row between gap-1">
            <div className="flex-1">
              <div>
                {r.chapterNo} {r.title}
              </div>
              {r.reason && <div className="hint">사유: {r.reason}</div>}
            </div>
            <button className="btn btn-ghost" disabled={busy} onClick={() => onRestore(r.chapterNo)}>
              복원
            </button>
          </div>
        ))}
      </div>
    </details>
  );
}

export function AddSectionForm({
  busy,
  onAdd,
}: {
  busy: boolean;
  onAdd: (chapterNo: string, title: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [chapterNo, setChapterNo] = useState("");
  const [title, setTitle] = useState("");

  if (!open) {
    return (
      <button className="btn btn-ghost mt-2" onClick={() => setOpen(true)}>
        + 목차에 절 추가
      </button>
    );
  }

  return (
    <div className="stack mt-2 p-2 sunken">
      <input className="input" aria-label="장번호 (예: 9 또는 9.1)" placeholder="장번호 (예: 9 또는 9.1)" value={chapterNo} onChange={(e) => setChapterNo(e.target.value)} />
      <input className="input" aria-label="제목" placeholder="제목" value={title} onChange={(e) => setTitle(e.target.value)} />
      <div className="row">
        <button
          className="btn btn-primary"
          disabled={busy || !chapterNo || !title}
          onClick={() => {
            onAdd(chapterNo, title);
            setChapterNo("");
            setTitle("");
            setOpen(false);
          }}
        >
          추가
        </button>
        <button className="btn btn-ghost" onClick={() => setOpen(false)}>
          취소
        </button>
      </div>
    </div>
  );
}
