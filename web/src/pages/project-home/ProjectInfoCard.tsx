import { useState } from "react";
import type { Project } from "../../api/types";
import { EditCard, EditFooter } from "../../components/EditCard";
import { useUnsavedChanges } from "../../lib/unsavedChanges";

export interface ProjectFields {
  name: string;
  modelNo: string;
  managingOrg: string;
  deviceAbbr: string;
  systemVersion: string;
}

const dash = (v: string | null | undefined) => (v && v.trim() ? v : "(미입력)");

// 프로젝트 정보: 모든 산출문서의 표지와 1장 개요에 공통으로 들어가는 값.
export function ProjectInfoCard({
  project,
  busy,
  canEdit,
  editing,
  onEdit,
  onSave,
  onCancel,
}: {
  project: Project | null;
  busy: boolean;
  canEdit: boolean;
  editing: boolean;
  onEdit: () => void;
  onSave: (fields: ProjectFields) => void;
  onCancel: () => void;
}) {
  return (
    <EditCard
      anchorId="card-info"
      title="프로젝트 정보"
      hint="사업명·모델번호·장비약어·체계 버전번호는 모든 산출문서의 표지와 1.1 적용범위 표에 공통으로 채워집니다."
      editing={editing}
      canEdit={canEdit}
      editTitle="이 프로젝트에서 내 역할에는 수정 권한이 없습니다"
      onEdit={onEdit}
    >
      {!project ? (
        <p>불러오는 중...</p>
      ) : editing ? (
        <ProjectForm project={project} busy={busy} onSave={onSave} onCancel={onCancel} />
      ) : (
        <dl className="read-grid">
          <dt>사업명</dt>
          <dd>{project.name}</dd>
          <dt>모델번호</dt>
          <dd>{dash(project.modelNo)}</dd>
          <dt>장비약어</dt>
          <dd>{dash(project.deviceAbbr)}</dd>
          <dt>체계/장비 버전번호</dt>
          <dd>{dash(project.systemVersion)}</dd>
          <dt>작성관리기관명</dt>
          <dd>{dash(project.managingOrg)}</dd>
        </dl>
      )}
    </EditCard>
  );
}

function ProjectForm({ project, busy, onSave, onCancel }: { project: Project; busy: boolean; onSave: (f: ProjectFields) => void; onCancel: () => void }) {
  const [name, setName] = useState(project.name);
  const [modelNo, setModelNo] = useState(project.modelNo ?? "");
  const [managingOrg, setManagingOrg] = useState(project.managingOrg ?? "");
  const [deviceAbbr, setDeviceAbbr] = useState(project.deviceAbbr ?? "");
  const [systemVersion, setSystemVersion] = useState(project.systemVersion ?? "");
  useUnsavedChanges(
    name !== project.name || modelNo !== (project.modelNo ?? "") || managingOrg !== (project.managingOrg ?? "") || deviceAbbr !== (project.deviceAbbr ?? "") || systemVersion !== (project.systemVersion ?? "")
  );

  return (
    <div className="stack">
      <div className="field">
        <label htmlFor="pe-name">사업명</label>
        <input id="pe-name" className="input" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="row">
        <div className="field flex-1">
          <label htmlFor="pe-model">모델번호</label>
          <input id="pe-model" className="input" value={modelNo} onChange={(e) => setModelNo(e.target.value)} />
        </div>
        <div className="field flex-1">
          <label htmlFor="pe-abbr">장비약어</label>
          <input id="pe-abbr" className="input" placeholder="예: SS1(Sample System 1)" value={deviceAbbr} onChange={(e) => setDeviceAbbr(e.target.value)} />
        </div>
        <div className="field flex-1">
          <label htmlFor="pe-version">체계/장비 버전번호</label>
          <input id="pe-version" className="input" placeholder="예: Version 1.00" value={systemVersion} onChange={(e) => setSystemVersion(e.target.value)} />
        </div>
      </div>
      <div className="field">
        <label htmlFor="pe-org">작성관리기관명</label>
        <input id="pe-org" className="input" placeholder="예: 방위사업청 OOO팀" value={managingOrg} onChange={(e) => setManagingOrg(e.target.value)} />
        <span className="hint">문서 표지 하단에 큰 글씨로 표기됩니다. 국방규격서를 작성관리하는 기관명 한 곳만 적으면 됩니다.</span>
      </div>
      <span className="hint">저장하면 양식에서 온 글의 값은 모든 문서에서 함께 바뀝니다. 직접 쓴 문장에 적은 사업명·약어는 바뀌지 않으니 찾기로 확인하세요.</span>
      <EditFooter busy={busy} saveDisabled={!name.trim()} onSave={() => onSave({ name, modelNo, managingOrg, deviceAbbr, systemVersion })} onCancel={onCancel} />
    </div>
  );
}
