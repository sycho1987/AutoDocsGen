import { useRef, type KeyboardEvent, type ReactNode } from "react";

export interface TabItem {
  id: string;
  label: string;
  /** 탭 이름 아래의 작은 요약(건수 등) */
  badge?: string;
}

// KRDS 탭(_tab.scss): role=tablist/tab/tabpanel, ←/→/Home/End로 이동. 선택한 탭의 패널만 그린다.
export function Tabs({ items, active, onChange, label, idPrefix, children }: { items: TabItem[]; active: string; onChange: (id: string) => void; label: string; idPrefix: string; children: ReactNode }) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = items.length - 1;
    const target = e.key === "ArrowRight" ? (index === last ? 0 : index + 1) : e.key === "ArrowLeft" ? (index === 0 ? last : index - 1) : e.key === "Home" ? 0 : e.key === "End" ? last : -1;
    if (target < 0) return;
    e.preventDefault();
    const id = items[target].id;
    onChange(id);
    refs.current[id]?.focus();
  }

  return (
    <div>
      <div className="krds-tabs" role="tablist" aria-label={label}>
        {items.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => {
              refs.current[t.id] = el;
            }}
            type="button"
            role="tab"
            id={`${idPrefix}-tab-${t.id}`}
            aria-selected={active === t.id}
            aria-controls={`${idPrefix}-panel-${t.id}`}
            tabIndex={active === t.id ? 0 : -1}
            className={`krds-tab${active === t.id ? " active" : ""}`}
            onClick={() => onChange(t.id)}
            onKeyDown={(e) => onKeyDown(e, i)}
          >
            {t.label}
            {t.badge && <span className="krds-tab-badge">{t.badge}</span>}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${idPrefix}-panel-${active}`} aria-labelledby={`${idPrefix}-tab-${active}`}>
        {children}
      </div>
    </div>
  );
}
