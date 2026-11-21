import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../api/client";
import type { Project, ProjectProgress } from "../../api/types";
import { ProgressRing } from "../../components/ProgressRing";

// 프로젝트 홈 머리: 이름·작성 진도와 [복제]·[프로젝트 삭제].
export function HomeHeader({
  projectId,
  project,
  progress,
  canClone,
  isOwner,
  busy,
  setBusy,
  onError,
}: {
  projectId: string;
  project: Project | null;
  progress: ProjectProgress | null;
  /** 프로젝트를 만들 수 있는 역할(작성자·관리자)만 복제할 수 있다 */
  canClone: boolean;
  /** 프로젝트 소유자 또는 관리자만 삭제할 수 있다 */
  isOwner: boolean;
  busy: boolean;
  setBusy: (b: boolean) => void;
  onError: (err: unknown) => void;
}) {
  const navigate = useNavigate();
  const [cloning, setCloning] = useState(false);
  const [cloneName, setCloneName] = useState("");

  async function cloneProject() {
    if (!cloneName) return;
    setBusy(true);
    try {
      const cloned = await api.post<Project>(`/projects/${projectId}/clone`, { name: cloneName });
      navigate(`/projects/${cloned.id}`);
    } catch (err) {
      onError(err);
      setBusy(false);
    }
  }

  async function deleteProject() {
    if (!window.confirm(`"${project?.name}" 프로젝트를 삭제하시겠습니까?\n산출물·버전·추적성·형상관리 데이터가 모두 함께 삭제되며 되돌릴 수 없습니다.`)) {
      return;
    }
    setBusy(true);
    try {
      await api.delete(`/projects/${projectId}`);
      navigate("/");
    } catch (err) {
      onError(err);
      setBusy(false);
    }
  }

  return (
    <>
      <div className="page-header home-header">
        <div className="row gap-3 home-title">
          {progress && <ProgressRing percent={progress.percent} label="프로젝트 산출문서 작성 진도" size={56} />}
          <div>
            <h1>{project?.name ?? "불러오는 중..."}</h1>
            <p>
              {project?.modelNo ? `모델번호 ${project.modelNo}` : ""}
              {project?.modelNo && progress ? " · " : ""}
              {progress ? `작성 진도 ${progress.percent}% · 작성 대상 ${progress.documentCount}개 · 승인 ${progress.approvedCount}/${progress.documentCount}` : ""}
            </p>
          </div>
        </div>
        <div className="row">
          <button
            className="btn btn-tertiary"
            disabled={!canClone}
            title={canClone ? undefined : "프로젝트를 만들 수 있는 역할(작성자·관리자)만 복제할 수 있습니다"}
            onClick={() => {
              setCloneName(`${project?.name ?? ""} (복제)`);
              setCloning(true);
            }}
          >
            복제
          </button>
          <button className="btn btn-danger" disabled={busy || !isOwner} title={isOwner ? undefined : "프로젝트 소유자 또는 관리자만 삭제할 수 있습니다"} onClick={deleteProject}>
            프로젝트 삭제
          </button>
        </div>
      </div>

      {cloning && (
        <div className="card row mb-5">
          <div className="field flex-1">
            <label htmlFor="clone-name">새 프로젝트명</label>
            <input id="clone-name" className="input" value={cloneName} onChange={(e) => setCloneName(e.target.value)} />
          </div>
          <span className="hint flex-full">
            기본정보·산출물 선택·개념도·용어집이 복제됩니다. 버전·CR·추적성·베이스라인·CSCI별 문서는 새로 시작합니다.
          </span>
          <button className="btn btn-primary" disabled={busy || !cloneName} onClick={cloneProject}>
            복제 생성
          </button>
          <button className="btn btn-ghost" onClick={() => setCloning(false)}>
            취소
          </button>
        </div>
      )}
    </>
  );
}
