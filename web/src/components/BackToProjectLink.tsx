import { Link } from "react-router-dom";

export function BackToProjectLink({ projectId }: { projectId: string }) {
  return (
    <Link className="btn btn-ghost mb-2" to={`/projects/${projectId}`}>
      ← 프로젝트 개요로
    </Link>
  );
}
