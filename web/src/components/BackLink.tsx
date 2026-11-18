import { Link } from "react-router-dom";

// 프로젝트 안의 화면(추적표·문서 편집기)에서 프로젝트 홈으로 돌아가는 작은 링크. 브레드크럼을 없애고 제목 바로 위에 한 줄로만 둔다.
export function BackLink({ to, label }: { to: string; label: string }) {
  return (
    <Link className="back-link" to={to}>
      <span aria-hidden="true">← </span>
      {label}
    </Link>
  );
}
