import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../api/client";
import type { Project, ProjectProgress } from "../../api/types";
import { ProgramTypeFields } from "../../components/ProgramTypeFields";
import { ProgressRing } from "../../components/ProgressRing";
import { Modal } from "../../components/Modal";
import { ProjectSearch } from "../../components/ProjectSearch";
import { controlError, controlPayload, flexibleDocsOf, LEVEL_LABEL, manualName, type ProgramControl, programTypeName, useProgramTypes } from "../../lib/programType";

// 프로젝트 홈 머리: 이름·사업 유형·작성 진도와 [복제]·[프로젝트 삭제]. 복제할 때 사업 유형·수준을 다시 고를 수 있다.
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
  const [searching, setSearching] = useState(false);
  const [cloneName, setCloneName] = useState("");
  const catalog = useProgramTypes();
  const [cloneControl, setCloneControl] = useState<ProgramControl>({ programType: "SYSTEM_DEV", controlLevel: "STRICT", controlLevelReason: "" });
  const cloneError = catalog ? controlError(catalog.programTypes, cloneControl) : null;

  async function cloneProject() {
    if (!cloneName || !catalog) return;
    setBusy(true);
    try {
      const cloned = await api.post<Project>(`/projects/${projectId}/clone`, { name: cloneName, ...controlPayload(catalog.programTypes, cloneControl) });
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
              {project ? `${manualName(catalog, project.manualVersion)} · ${programTypeName(catalog?.programTypes, project.programType)} · 절차 ${LEVEL_LABEL[project.controlLevel]}` : ""}
              {project?.modelNo ? ` · 모델번호 ${project.modelNo}` : ""}
              {project && progress ? " · " : ""}
              {progress ? `작성 진도 ${progress.percent}% · 작성 대상 ${progress.documentCount}개 · 확정 ${progress.confirmedCount}/${progress.documentCount}` : ""}
            </p>
          </div>
        </div>
        <div className="row">
          <button type="button" className="btn btn-tertiary" onClick={() => setSearching(true)}>
            찾기
          </button>
          <button
            className="btn btn-tertiary"
            disabled={!canClone}
            title={canClone ? undefined : "프로젝트를 만들 수 있는 역할(작성자·관리자)만 복제할 수 있습니다"}
            onClick={() => {
              setCloneName(`${project?.name ?? ""} (복제)`);
              if (project) setCloneControl({ programType: project.programType, controlLevel: project.controlLevel, controlLevelReason: project.controlLevelReason ?? "" });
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

      {searching && (
        <Modal title="프로젝트에서 찾기" onClose={() => setSearching(false)} panelStyle={{ width: "min(48rem, 92vw)", maxHeight: "85vh", overflowY: "auto" }}>
          <p className="hint mb-3">작성 중인 모든 문서의 본문·표·캡션과 절 제목, 요구사항·설계·시험 자료에서 찾습니다(확정 버전·도식 코드는 빼고). 결과를 누르면 그곳으로 가서 찾은 글자를 칠해 보여 줍니다.</p>
          <ProjectSearch
            projectId={projectId}
            label="찾을 글자(두 글자 이상)"
            onPick={(hit, q) => {
              const find = `find=${encodeURIComponent(q)}`;
              navigate(
                hit.kind === "document"
                  ? `/projects/${projectId}/documents/${hit.documentId}?section=${hit.sectionId}&${find}`
                  : `/projects/${projectId}/requirements?tab=${hit.tab}&${find}`
              );
            }}
          />
        </Modal>
      )}

      {cloning && (
        <div className="card row mb-5">
          <div className="field flex-1">
            <label htmlFor="clone-name">새 프로젝트명</label>
            <input id="clone-name" className="input" value={cloneName} onChange={(e) => setCloneName(e.target.value)} />
          </div>
          <span className="hint flex-full">
            기본정보·산출물 선택·개념도·용어집이 복제됩니다. 버전·CR·추적성·베이스라인·CSCI별 문서는 새로 시작합니다. 적용 규정({manualName(catalog, project?.manualVersion)})은 원본과 같습니다.
          </span>
          {catalog && (
            <div className="flex-full">
              <ProgramTypeFields types={catalog.programTypes} value={cloneControl} onChange={setCloneControl} flexibleDocs={flexibleDocsOf(catalog, project?.manualVersion)} />
            </div>
          )}
          <button className="btn btn-primary" disabled={busy || !cloneName || !catalog || !!cloneError} onClick={cloneProject}>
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
