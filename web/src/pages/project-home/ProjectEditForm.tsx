import { useState } from "react";
import type { Project } from "../../api/types";

export interface ProjectFields {
  name: string;
  modelNo: string;
  managingOrg: string;
  deviceAbbr: string;
  systemVersion: string;
}

export function ProjectEditForm({
  project,
  busy,
  onSave,
  onCancel,
}: {
  project: Project;
  busy: boolean;
  onSave: (fields: ProjectFields) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(project.name);
  const [modelNo, setModelNo] = useState(project.modelNo ?? "");
  const [managingOrg, setManagingOrg] = useState(project.managingOrg ?? "");
  const [deviceAbbr, setDeviceAbbr] = useState(project.deviceAbbr ?? "");
  const [systemVersion, setSystemVersion] = useState(project.systemVersion ?? "");

  return (
    <div className="card stack mb-5">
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
          <input
            className="input"
            aria-label="예: SS1(Sample System 1)" placeholder="예: SS1(Sample System 1)"
            value={deviceAbbr}
            onChange={(e) => setDeviceAbbr(e.target.value)}
          />
        </div>
        <div className="field flex-1">
          <label htmlFor="pe-version">체계/장비 버전번호</label>
          <input
            className="input"
            aria-label="예: Version 1.00" placeholder="예: Version 1.00"
            value={systemVersion}
            onChange={(e) => setSystemVersion(e.target.value)}
          />
        </div>
      </div>
      <p className="hint mt-n4">
        사업명·모델번호·장비약어·체계 버전번호는 모든 산출문서의 "1.1 적용범위" 표에 공통으로 채워집니다.
      </p>
      <div className="field">
        <label htmlFor="pe-org">작성관리기관명</label>
        <input
          className="input"
          aria-label="예: 방위사업청 OOO팀" placeholder="예: 방위사업청 OOO팀"
          value={managingOrg}
          onChange={(e) => setManagingOrg(e.target.value)}
        />
        <span className="hint">문서 표지 하단에 큰 글씨로 표기됩니다. 국방규격서를 작성관리하는 기관명 한 곳만 적으면 됩니다.</span>
      </div>
      <div className="row">
        <button
          className="btn btn-primary"
          disabled={busy || !name}
          onClick={() => onSave({ name, modelNo, managingOrg, deviceAbbr, systemVersion })}
        >
          저장
        </button>
        <button className="btn btn-ghost" onClick={onCancel}>
          취소
        </button>
      </div>
    </div>
  );
}
