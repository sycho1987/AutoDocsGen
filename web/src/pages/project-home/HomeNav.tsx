import { useEffect, useState } from "react";

export interface HomeNavItem {
  id: string;
  title: string;
  /** 한 줄 요약(건수·상태) */
  summary: string;
}

// 프로젝트 홈 왼쪽의 카드 목록: 카드마다 한 줄 요약을 보여 주고, 누르면 그 카드로 이동한다. 화면에 보이는 카드가 강조된다.
export function HomeNav({ items }: { items: HomeNavItem[] }) {
  const [active, setActive] = useState(items[0]?.id ?? "");

  useEffect(() => {
    const els = items.map((i) => document.getElementById(i.id)).filter((e): e is HTMLElement => !!e);
    if (els.length === 0 || typeof IntersectionObserver === "undefined") return;
    const visible = new Map<string, number>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) visible.set(e.target.id, e.boundingClientRect.top);
          else visible.delete(e.target.id);
        }
        // 화면에 보이는 카드 중 가장 위에 있는 것을 강조한다.
        const top = [...visible.entries()].sort((a, b) => a[1] - b[1])[0];
        if (top) setActive(top[0]);
      },
      { rootMargin: "-10% 0px -60% 0px" }
    );
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, [items]);

  function go(id: string) {
    const el = document.getElementById(id);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "start" });
    setActive(id);
    const heading = el.querySelector<HTMLElement>("h2");
    heading?.setAttribute("tabindex", "-1");
    heading?.focus({ preventScroll: true });
  }

  return (
    <nav className="home-nav" aria-label="프로젝트 개요 메뉴">
      <p className="home-nav-head">프로젝트 개요</p>
      <ul>
        {items.map((i) => (
          <li key={i.id}>
            <a
              href={`#${i.id}`}
              className={active === i.id ? "active" : undefined}
              aria-current={active === i.id ? "location" : undefined}
              onClick={(e) => {
                e.preventDefault();
                go(i.id);
              }}
            >
              <span className="home-nav-title">{i.title}</span>
              <span className="home-nav-summary">{i.summary}</span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
