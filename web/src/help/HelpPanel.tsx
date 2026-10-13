import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useHelpPanelState } from "./useHelp";

// KRDS "도움 패널"(help panel): 화면 오른쪽에 접었다 펼치는 도움말 영역.
//  - "도움말" 버튼으로 열고 "도움말 접어두기"로 닫는다. 열려 있어도 본문은 그대로 쓸 수 있다(모달이 아님).
//  - 탭: "도움"(화면 설명·맥락 안내·주제별 도움말·관련 화면) / "따라하기"(순서대로 따라 할 작업, 있을 때만)
//  - 접근성: role=complementary + 이름, 탭은 role=tablist(화살표 키 이동), 열면 패널 제목으로 포커스를 옮기고 닫으면 버튼으로 돌려준다, Esc로 닫기.
const HelpIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <circle cx="12" cy="12" r="10" fill="currentColor" />
    <path d="M9.6 9.6a2.4 2.4 0 1 1 3.4 2.2c-.7.4-1 .8-1 1.6" strokeWidth="1.8" strokeLinecap="round" style={{ stroke: "var(--color-bg-surface)" }} />
    <circle cx="12" cy="16.9" r="1.1" style={{ fill: "var(--color-bg-surface)" }} />
  </svg>
);

export function HelpPanel() {
  const { content, open, setOpen } = useHelpPanelState();
  // 화면(도움말 내용)이 바뀌면 "도움" 탭으로 돌아온다 — 탭 선택을 화면 제목과 함께 보관해 파생한다.
  const [tabState, setTabState] = useState<{ title: string; tab: "help" | "tasks" }>({ title: "", tab: "help" });
  const tab = tabState.title === content?.title ? tabState.tab : "help";
  const setTab = (next: "help" | "tasks") => setTabState({ title: content?.title ?? "", tab: next });
  const panelId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  // 열릴 때 패널 제목으로, 닫힐 때 "도움말" 버튼으로 포커스를 옮긴다.
  useEffect(() => {
    if (open && !wasOpen.current) titleRef.current?.focus();
    if (!open && wasOpen.current) openerRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  if (!content) return null;
  const hasTasks = Boolean(content.tasks?.length);

  function onTabKeyDown(e: React.KeyboardEvent) {
    if (!hasTasks || (e.key !== "ArrowRight" && e.key !== "ArrowLeft")) return;
    e.preventDefault();
    const next = tab === "help" ? "tasks" : "help";
    setTab(next);
    document.getElementById(`${panelId}-tab-${next}`)?.focus();
  }

  return (
    <>
      {!open && (
        <button ref={openerRef} type="button" className="krds-help-open" aria-expanded={false} aria-controls={panelId} onClick={() => setOpen(true)}>
          <HelpIcon />
          도움말
        </button>
      )}
      {open && (
        <aside
          id={panelId}
          className="krds-help-panel"
          aria-label={`${content.title} 도움말`}
          onKeyDown={(e) => {
            if (e.key === "Escape") setOpen(false);
          }}
        >
          <div className="krds-help-head">
            <h2 className="krds-help-title" tabIndex={-1} ref={titleRef}>
              {content.title}
            </h2>
            <button type="button" className="krds-help-fold" onClick={() => setOpen(false)}>
              <span className="sr-only">도움말</span> 접어두기
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M6 3l5 5-5 5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>

          {hasTasks && (
            <div className="krds-help-tabs" role="tablist" aria-label="도움말 종류" onKeyDown={onTabKeyDown}>
              {(["help", "tasks"] as const).map((key) => (
                <button
                  key={key}
                  id={`${panelId}-tab-${key}`}
                  type="button"
                  role="tab"
                  aria-selected={tab === key}
                  aria-controls={`${panelId}-panel-${key}`}
                  tabIndex={tab === key ? 0 : -1}
                  className={`krds-help-tab${tab === key ? " active" : ""}`}
                  onClick={() => setTab(key)}
                >
                  {key === "help" ? "도움" : "따라하기"}
                </button>
              ))}
            </div>
          )}

          <div className="krds-help-body">
            {tab === "help" && (
              <section id={`${panelId}-panel-help`} role={hasTasks ? "tabpanel" : undefined} aria-labelledby={hasTasks ? `${panelId}-tab-help` : undefined}>
                <div className="krds-help-summary">{content.summary}</div>
                {content.context && (
                  <div className="krds-help-context">
                    <h3 className="krds-help-h">{content.context.title}</h3>
                    <div className="krds-help-text">{content.context.body}</div>
                  </div>
                )}
                {content.topics?.map((topic) => (
                  <div key={topic.title} className="krds-help-topic">
                    <h3 className="krds-help-h">{topic.title}</h3>
                    <div className="krds-help-text">{topic.body}</div>
                  </div>
                ))}
                {content.related && content.related.length > 0 && (
                  <div className="krds-help-topic">
                    <h3 className="krds-help-h">관련 화면</h3>
                    <ul className="krds-help-links">
                      {content.related.map((l) => (
                        <li key={l.to}>
                          <Link to={l.to}>{l.label} ›</Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="krds-help-topic">
                  <h3 className="krds-help-h">기타 문의</h3>
                  <p className="krds-help-text">권한·계정 문제는 프로젝트 소유자 또는 시스템 관리자에게 문의해 주세요.</p>
                </div>
              </section>
            )}
            {tab === "tasks" && hasTasks && (
              <section id={`${panelId}-panel-tasks`} role="tabpanel" aria-labelledby={`${panelId}-tab-tasks`}>
                <ol className="krds-help-tasks">
                  {content.tasks!.map((task, i) => (
                    <li key={task.title}>
                      <h3 className="krds-help-h">
                        Task {i + 1}: {task.title}
                      </h3>
                      <details>
                        <summary>전체 {task.steps.length}단계</summary>
                        <ol className="krds-help-steps">
                          {task.steps.map((s) => (
                            <li key={s}>{s}</li>
                          ))}
                        </ol>
                      </details>
                    </li>
                  ))}
                </ol>
              </section>
            )}
          </div>
        </aside>
      )}
    </>
  );
}

/** 화면 안의 작은 도움말 아이콘 버튼 — 눌러서 도움 패널을 연다(예: 절 제목 옆). */
export function HelpOpenButton({ label }: { label: string }) {
  const { open, setOpen } = useHelpPanelState();
  return (
    <button type="button" className="help-popover-trigger" aria-expanded={open} aria-label={label} onClick={() => setOpen(true)}>
      <HelpIcon />
    </button>
  );
}
