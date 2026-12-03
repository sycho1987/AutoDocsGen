import { newProjectHelp } from "../help/content";
import { useHelp } from "../help/useHelp";
import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../api/client";
import type { DocumentTypeTemplate, Project } from "../api/types";
import { ProgramTypeFields } from "../components/ProgramTypeFields";
import { TailoringTable } from "../components/TailoringTable";
import { controlError, controlPayload, flexibleDocsOf, MANUAL_2022, useProgramTypes, type ProgramControl } from "../lib/programType";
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
  const catalog = useProgramTypes();
  const [control, setControl] = useState<ProgramControl>({ programType: "SYSTEM_DEV", controlLevel: "STRICT", controlLevelReason: "" });
  // 적용 규정(매뉴얼 판). 만든 뒤에는 바꿀 수 없다. 기본은 서버가 정한 값(2024-6호).
  const [manualVersion, setManualVersion] = useState<string | null>(null);
  const manual = manualVersion ?? catalog?.defaultManualVersion ?? null;
  const flexible = control.controlLevel === "FLEXIBLE";
  const flexibleDocs = flexibleDocsOf(catalog, manual ?? undefined);

  // 문서 종류·규칙은 적용 규정과 수준에 따라 다르다(유연이면 SRS·SDD·통합시험 문서만 필수·기본 작성). 바꾸면 산출물 선택을 그 기본값으로 다시 시작한다.
  useEffect(() => {
    if (!manual) return;
    let alive = true;
    api.get<DocumentTypeTemplate[]>(`/document-types?level=${control.controlLevel}&manual=${encodeURIComponent(manual)}`).then((types) => {
      if (!alive) return;
      setDocTypes(types);
      const start = defaultChoices(types);
      setChoices(start);
      setInitial(start);
    });
    return () => {
      alive = false;
    };
  }, [control.controlLevel, manual]);

  const errors = validateChoices(docTypes, choices, initial);
  const levelError = catalog ? controlError(catalog.programTypes, control) : null;
  const hasErrors = Object.keys(errors).length > 0 || !!levelError || !catalog;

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
        ...(catalog ? controlPayload(catalog.programTypes, control) : {}),
        manualVersion: manual ?? undefined,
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
          <h2>적용 규정</h2>
          <p className="hint" id="manual-hint">
            「무기체계 소프트웨어 개발 및 관리 매뉴얼」의 어느 판을 따를지 고릅니다. 판에 따라 작성할 산출문서의 종류와 서식(목차·장 번호)이 다르고,
            만든 뒤에는 바꿀 수 없습니다(복제해도 같은 판). 2024-6호 시행 전에 계약한 사업은 이전 판(2022-6호)을 따르는 것이 원칙이고, 사업관리회의로 2024-6호 적용을 정할 수 있습니다(2024-6호 부칙 경과조치).
          </p>
          {catalog ? (
            <div className="field">
              <label htmlFor="manualVersion">적용 규정</label>
              <select id="manualVersion" className="select" value={manual ?? ""} aria-describedby="manual-hint manual-desc" onChange={(e) => setManualVersion(e.target.value)}>
                {catalog.manualVersions.map((m) => (
                  <option key={m.code} value={m.code}>
                    {m.name}
                  </option>
                ))}
              </select>
              <span id="manual-desc" className="hint">
                {catalog.manualVersions.find((m) => m.code === manual)?.description}
              </span>
            </div>
          ) : (
            <p>불러오는 중...</p>
          )}
        </div>

        <div className="card stack">
          <h2>사업 유형</h2>
          <p className="hint">
            매뉴얼(1장 3·5)에 따라 체계개발·성능개량은 절차를 <strong>엄격</strong>하게, 핵심기술·탐색개발 같은 기술연구 사업은 <strong>유연</strong>하게
            적용하는 것이 기본입니다. 사업관리부서와 협의해 다르게 정할 수 있고, 그때는 사유를 남깁니다.
          </p>
          {catalog ? <ProgramTypeFields types={catalog.programTypes} value={control} onChange={setControl} flexibleDocs={flexibleDocs} /> : <p>불러오는 중...</p>}
        </div>

        <div className="card stack">
          <h2>산출물 선택 (테일러링)</h2>
          {flexible ? (
            <p className="hint">
              유연 프로젝트는 <strong>{flexibleDocs.join("·")}</strong>만 제외할 수 없고, 나머지 문서는 사유 없이 고르거나 뺄 수 있습니다. SDP를 빼면 테일러링 결과는
              SDP 3.2 표 대신 이 화면에만 남습니다.
            </p>
          ) : (
            <p className="hint">
              매뉴얼 테일러링 지침에 따라 <strong>필수 규격화 대상</strong>은 제외할 수 없습니다(IDD·DBDD는 SDD에, {manual === MANUAL_2022 ? "SVD·SIG" : "SIG"}는 SPS에 포함하는
              경우만 별도 작성 생략 가능). 기본 작성 대상을 제외하거나 포함할 때는 사유를 남기면, 이 결과가 SDP 3.2 표에 자동으로 반영됩니다.
            </p>
          )}
          <TailoringTable
            level={control.controlLevel}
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
