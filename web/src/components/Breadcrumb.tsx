import { Link } from "react-router-dom";

// KRDS 브레드크럼(Breadcrumb): 홈에서 현재 화면까지의 경로. 마지막 항목이 현재 화면이며 링크가 아니고 aria-current="page"를 갖는다.
export interface Crumb {
  label: string;
  to?: string;
}

export function Breadcrumb({ items }: { items: Crumb[] }) {
  const all: Crumb[] = [{ label: "프로젝트 목록", to: "/" }, ...items];
  return (
    <nav className="breadcrumb" aria-label="현재 위치">
      <ol>
        {all.map((c, i) => {
          const last = i === all.length - 1;
          return (
            <li key={`${i}-${c.label}`}>
              {last || !c.to ? (
                <span aria-current={last ? "page" : undefined}>{c.label}</span>
              ) : (
                <Link to={c.to}>
                  {i === 0 && (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <path d="M3 10.5L12 3L21 10.5V19.5C21 20.3284 20.3284 21 19.5 21H14.25V16.5C14.25 15.6716 13.5784 15 12.75 15H11.25C10.4216 15 9.75 15.6716 9.75 16.5V21H4.5C3.67157 21 3 20.3284 3 19.5V10.5Z" fill="currentColor" />
                    </svg>
                  )}
                  {c.label}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
