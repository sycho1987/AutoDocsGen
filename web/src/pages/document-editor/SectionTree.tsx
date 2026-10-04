import { useState } from "react";
import type { DocumentSection, SectionTailoringRecord } from "../../api/types";

type ActionPanel = "edit" | "remove" | "na" | null;

const LEVEL_LABEL = { CONDITIONAL: "조건부", OPTIONAL: "생략 가능" } as const;

export function SectionTreeRow({
  section,
  active,
  busy,
  readOnly = false,
  onSelect,
  onRename,
  onDelete,
  onMarkNotApplicable,
  onClearNotApplicable,
}: {
  section: DocumentSection;
  active: boolean;
  busy: boolean;
  /** 편집 권한이 없으면 절을 고르기만 할 수 있다(수정·삭제·해당없음 숨김) */
  readOnly?: boolean;
  onSelect: () => void;
  onRename: (chapterNo: string, title: string) => void;
  onDelete: (reason?: string) => void;
  onMarkNotApplicable: (reason?: string) => void;
  onClearNotApplicable: () => void;
}) {
  const [panel, setPanel] = useState<ActionPanel>(null);
  const [chapterNo, setChapterNo] = useState(section.chapterNo);
  const [title, setTitle] = useState(section.title);
  const [reason, setReason] = useState("");

  const level = section.requirementLevel;
  const isOwn = level === null; // 직접 추가한 절
  const removalNeedsReason = level === "CONDITIONAL";
  const naNeedsReason = !section.naAllowed;

  function close() {
    setPanel(null);
    setReason("");
  }

  const label = (
    <>
      {section.chapterNo} {section.title}
      {section.notApplicable && <span className="badge badge-neutral ml-1">해당없음</span>}
      {level && level !== "REQUIRED" && <span className="badge badge-warning ml-1">{LEVEL_LABEL[level]}</span>}
    </>
  );

  if (readOnly && !section.locked) {
    return (
      <div className={`section-tree-item ${active ? "active" : ""}`} onClick={onSelect}>
        {label}
      </div>
    );
  }

  if (section.locked) {
    return (
      <div className="row between gap-1">
        <div className={`section-tree-item ${active ? "active" : ""} flex-1`} onClick={onSelect}>
          {section.chapterNo} {section.title}
        </div>
        <span className="hint" title="하위 절을 묶는 표준 목차 구분용 절이라 수정·삭제할 수 없습니다">
          🔒 고정
        </span>
      </div>
    );
  }

  if (panel === "edit") {
    return (
      <div className="stack gap-1 p-1 sunken">
        <div className="row gap-1">
          <input className="input w-6rem" value={chapterNo} onChange={(e) => setChapterNo(e.target.value)} />
          <input className="input flex-1" value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="row">
          <button
            className="btn btn-primary"
            disabled={busy || !chapterNo || !title}
            onClick={() => {
              onRename(chapterNo, title);
              close();
            }}
          >
            저장
          </button>
          <button className="btn btn-ghost" onClick={close}>
            취소
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="stack gap-1">
      <div className={`section-tree-item ${active ? "active" : ""}`} onClick={onSelect}>
        {label}
      </div>

      {active && panel === null && (
        <div className="row gap-1 pl-3">
          <button
            className="btn btn-ghost"
            title="장번호·제목 수정"
            disabled={busy}
            onClick={() => {
              setChapterNo(section.chapterNo);
              setTitle(section.title);
              setPanel("edit");
            }}
          >
            수정
          </button>
          {!isOwn &&
            (section.notApplicable ? (
              <button className="btn btn-ghost" title="'해당없음' 표시 해제" disabled={busy} onClick={onClearNotApplicable}>
                해당없음 해제
              </button>
            ) : (
              <button className="btn btn-ghost" title="절은 유지하고 내용을 '해당없음'으로 표시" disabled={busy} onClick={() => setPanel("na")}>
                해당없음
              </button>
            ))}
          {level === "REQUIRED" ? (
            <span className="hint" title="표준 목차의 필수 절은 삭제할 수 없습니다. 해당 사항이 없으면 '해당없음'으로 표시하세요.">
              필수 절
            </span>
          ) : (
            <button
              className="btn btn-ghost"
              title="목차에서 삭제"
              disabled={busy}
              onClick={() => {
                if (isOwn) {
                  if (window.confirm(`"${section.chapterNo} ${section.title}" 절을 삭제할까요?`)) onDelete();
                } else {
                  setPanel("remove");
                }
              }}
            >
              삭제
            </button>
          )}
        </div>
      )}

      {active && panel === "remove" && (
        <div className="stack gap-1 p-2 sunken">
          {section.ruleNote && <span className="hint">조건: {section.ruleNote}</span>}
          <span className="hint">하위 절이 있으면 함께 제외됩니다. 제외한 절은 목록에서 복원할 수 있습니다(내용은 예시 상태로 돌아갑니다).</span>
          <input
            className="input"
            placeholder={removalNeedsReason ? "삭제 사유 (필수)" : "삭제 사유 (선택)"}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="row">
            <button
              className="btn btn-danger"
              disabled={busy || (removalNeedsReason && !reason.trim())}
              onClick={() => {
                onDelete(reason.trim() || undefined);
                close();
              }}
            >
              삭제
            </button>
            <button className="btn btn-ghost" onClick={close}>
              취소
            </button>
          </div>
        </div>
      )}

      {active && panel === "na" && (
        <div className="stack gap-1 p-2 sunken">
          <span className="hint">
            {naNeedsReason
              ? "표준 목차의 필수 절입니다. 해당 사항이 없는 사유를 남기면 절은 유지되고 내용이 '해당없음'으로 표시됩니다."
              : "이 절은 가이드에서 '해당없음' 기재를 허용합니다. 절은 유지되고 내용이 '해당없음'으로 표시됩니다."}
          </span>
          <input
            className="input"
            placeholder={naNeedsReason ? "사유 (필수)" : "사유 (선택)"}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="row">
            <button
              className="btn btn-primary"
              disabled={busy || (naNeedsReason && !reason.trim())}
              onClick={() => {
                onMarkNotApplicable(reason.trim() || undefined);
                close();
              }}
            >
              해당없음으로 표시
            </button>
            <button className="btn btn-ghost" onClick={close}>
              취소
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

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
    <details className="mt-3">
      <summary className="hint">제외한 절 ({removed.length})</summary>
      <div className="stack gap-1 mt-2">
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
