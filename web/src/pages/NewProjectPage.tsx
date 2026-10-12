import { newProjectHelp } from "../help/content";
import { Breadcrumb } from "../components/Breadcrumb";
import { useHelp } from "../help/useHelp";
import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../api/client";
import type { DocumentTypeTemplate, Project } from "../api/types";
import { TailoringTable } from "../components/TailoringTable";
import { buildTailoringPayload, defaultChoices, validateChoices, type TailoringChoices } from "../lib/tailoring";

export function NewProjectPage() {
  useHelp(newProjectHelp);
  const navigate = useNavigate();
  const [docTypes, setDocTypes] = useState<DocumentTypeTemplate[]>([]);
  const [name, setName] = useState("");
  const [modelNo, setModelNo] = useState("");
  const [managingOrg, setManagingOrg] = useState("");
  const [deviceAbbr, setDeviceAbbr] = useState("");
  const [systemVersion, setSystemVersion] = useState("");
  const [choices, setChoices] = useState<TailoringChoices>({});
  const [initial, setInitial] = useState<TailoringChoices>({});
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    api.get<DocumentTypeTemplate[]>("/document-types").then((types) => {
      setDocTypes(types);
      // 기본 작성 대상만 작성으로 시작한다. 필수 규격화 대상이 아닌 문서는 사유를 남기고 제외할 수 있다.
      const start = defaultChoices(types);
      setChoices(start);
      setInitial(start);
    });
  }, []);

  const errors = validateChoices(docTypes, choices, initial);
  const hasErrors = Object.keys(errors).length > 0;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const project = await api.post<Project>("/projects", {
        name,
        modelNo: modelNo || undefined,
        managingOrg: managingOrg || undefined,
        deviceAbbr: deviceAbbr || undefined,
        systemVersion: systemVersion || undefined,
      });
      await api.put(`/projects/${project.id}/documents`, buildTailoringPayload(docTypes, choices));
      navigate(`/projects/${project.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail ?? err.message : "생성에 실패했습니다.");
      setSubmitting(false);
    }
  }

  return (
    <div>
      <Breadcrumb items={[{ label: "새 프로젝트" }]} />
      <div className="page-header">
        <div>
          <h1>새 프로젝트</h1>
          <p>기본정보를 입력하고 이 사업에서 작성할 산출물을 선택하세요.</p>
        </div>
      </div>

      <form onSubmit={onSubmit} className="stack">
        {error && <div role="alert" className="banner banner-danger">{error}</div>}

        <div className="card stack">
          <h2>기본정보</h2>
          <div className="field">
            <label htmlFor="name">사업명</label>
            <input id="name" className="input" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="row">
            <div className="field flex-1">
              <label htmlFor="modelNo">모델번호</label>
              <input id="modelNo" className="input" value={modelNo} onChange={(e) => setModelNo(e.target.value)} />
            </div>
            <div className="field flex-1">
              <label htmlFor="deviceAbbr">장비약어</label>
              <input
                id="deviceAbbr"
                className="input"
                placeholder="예: SS1(Sample System 1)"
                value={deviceAbbr}
                onChange={(e) => setDeviceAbbr(e.target.value)}
              />
            </div>
            <div className="field flex-1">
              <label htmlFor="systemVersion">체계/장비 버전번호</label>
              <input
                id="systemVersion"
                className="input"
                placeholder="예: Version 1.00"
                value={systemVersion}
                onChange={(e) => setSystemVersion(e.target.value)}
              />
            </div>
          </div>
          <p className="hint mt-n4">
            사업명·모델번호·장비약어·체계 버전번호는 모든 산출문서의 "1.1 적용범위" 표(적용범위식별)에 공통으로 채워집니다.
          </p>
          <div className="field">
            <label htmlFor="managingOrg">작성관리기관명</label>
            <input
              id="managingOrg"
              className="input"
              placeholder="예: 방위사업청 OOO팀"
              value={managingOrg}
              onChange={(e) => setManagingOrg(e.target.value)}
            />
            <span className="hint">문서 표지 하단에 큰 글씨로 표기됩니다. 국방규격서를 작성관리하는 기관명 한 곳만 적으면 됩니다.</span>
          </div>
        </div>

        <div className="card stack">
          <h2>산출물 선택 (테일러링)</h2>
          <p className="hint">
            매뉴얼 테일러링 지침에 따라 <strong>필수 규격화 대상</strong>은 제외할 수 없습니다(IDD·DBDD는 SDD에, SIG는 SPS에 포함하는 경우만
            별도 작성 생략 가능). 기본 작성 대상을 제외하거나 포함할 때는 사유를 남기면, 이 결과가 SDP 3.2 표에 자동으로 반영됩니다.
          </p>
          <TailoringTable
            docTypes={docTypes}
            choices={choices}
            initial={initial}
            errors={errors}
            onChange={(code, patch) => setChoices((prev) => ({ ...prev, [code]: { ...prev[code], ...patch } }))}
          />
        </div>

        <div className="row justify-end">
          <button type="submit" className="btn btn-primary" disabled={submitting || !name || hasErrors}>
            {submitting ? "생성 중..." : "프로젝트 생성"}
          </button>
        </div>
      </form>
    </div>
  );
}
