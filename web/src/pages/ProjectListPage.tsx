import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, ApiError } from "../api/client";
import type { Project } from "../api/types";
import { useAuth } from "../auth/useAuth";
import { ProgressRing } from "../components/ProgressRing";
import { ProjectImportDialog } from "../components/ProjectImportDialog";
import { projectListHelp } from "../help/content";
import { useHelp } from "../help/useHelp";

export function ProjectListPage() {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const role = useAuth().user?.role;
  const navigate = useNavigate();
  const [importing, setImporting] = useState(false);
  const canCreate = role === "AUTHOR" || role === "ADMIN"; // 서버 권한표의 CREATE_PROJECT와 같다
  useHelp(useMemo(() => projectListHelp(canCreate), [canCreate]));

  useEffect(() => {
    api
      .get<Project[]>("/projects")
      .then(setProjects)
      .catch((err) => setError(err instanceof ApiError ? err.detail ?? err.message : "프로젝트 목록을 불러오지 못했습니다."));
  }, []);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>프로젝트</h1>
          <p>산출문서를 관리할 프로젝트를 선택하거나 새로 만드세요.</p>
        </div>
        {canCreate && (
          <div className="row">
            <button type="button" className="btn btn-tertiary" onClick={() => setImporting(true)}>
              이전 파일 가져오기
            </button>
            <Link to="/projects/new" className="btn btn-primary">
              + 새 프로젝트
            </Link>
          </div>
        )}
      </div>
      {importing && (
        <ProjectImportDialog
          mode="new"
          onClose={() => setImporting(false)}
          onDone={(report) => {
            setImporting(false);
            if (report.project.id) navigate(`/projects/${report.project.id}`);
          }}
        />
      )}

      {error && <div role="alert" className="banner banner-danger mb-4">{error}</div>}
      {projects === null && !error && <p>불러오는 중...</p>}
      {projects?.length === 0 && (
        <div className="card empty-state">{canCreate ? "아직 프로젝트가 없습니다. 새 프로젝트를 만들어 보세요." : "참여 중인 프로젝트가 없습니다. 프로젝트 소유자에게 참여자로 추가해 달라고 요청하세요."}</div>
      )}

      <div className="stack">
        {projects?.map((p) => (
          <Link key={p.id} to={`/projects/${p.id}`} className="card-link">
            <div className="row between">
              <div className="row">
                {p.progressPercent !== undefined && <ProgressRing percent={p.progressPercent} label={`${p.name} 산출문서 작성 진도`} />}
                <div>
                  <h3>{p.name}</h3>
                  {p.modelNo && <div className="meta">모델번호 {p.modelNo}</div>}
                  {p.documentCount !== undefined && (
                    <div className="meta">
                      작성 대상 문서 {p.documentCount}개 · 확정 {p.confirmedCount ?? 0}개
                    </div>
                  )}
                </div>
              </div>
              <div className="meta text-right">
                <div>최초 생성일 {p.createdAt.slice(0, 10)}</div>
                <div>최종 수정일 {p.updatedAt.slice(0, 10)}</div>
              </div>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
