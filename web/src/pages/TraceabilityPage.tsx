import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../api/client";
import type { DesignItem, MilestoneReadiness, RequirementItem, RequirementMeta, TestCase, TraceabilityMatrixRow, TraceLink, UseCase } from "../api/traceability-types";
import type { Device } from "../api/types";
import { BackLink } from "../components/BackLink";
import { useProjectName } from "../lib/useProjectName";
import { EditCard } from "../components/EditCard";
import { traceabilityHelp } from "../help/content";
import { useHelp } from "../help/useHelp";
import { usePageActions } from "../lib/usePageActions";
import { useProjectAccess } from "../lib/useProjectAccess";
import { deviceCode } from "../lib/identifiers";
import { CoverageTable } from "./traceability/CoverageTable";
import { DesignDialog } from "./traceability/DesignDialog";
import { ExcelCard } from "./traceability/ExcelCard";
import { IdRulesDialog } from "./traceability/IdRulesDialog";
import { LinkDialog } from "./traceability/LinkDialog";
import { RequirementDialog } from "./traceability/RequirementDialog";
import { RequirementSpecDialog } from "./traceability/RequirementSpecDialog";
import { ReadinessCard } from "./traceability/ReadinessCard";
import { TestCaseTable } from "./traceability/TestCaseTable";
import { UseCaseDialog } from "./traceability/UseCaseDialog";
import { TestDialog } from "./traceability/TestDialog";
import { TestSpecDialog } from "./traceability/TestSpecDialog";

interface SummaryRow {
  deviceId: string | null;
  name: string;
  code: string;
  requirements: number;
  designs: number;
  tests: number;
  gaps: number;
}

export function TraceabilityPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const [matrix, setMatrix] = useState<TraceabilityMatrixRow[] | null>(null);
  const [gapOnly, setGapOnly] = useState(false);
  const { busy, notice, setNotice, run: runAction } = usePageActions();
  const { can } = useProjectAccess(projectId);
  const projectName = useProjectName(projectId);
  useHelp(traceabilityHelp);

  const [devices, setDevices] = useState<Device[]>([]);
  const [requirements, setRequirements] = useState<RequirementItem[]>([]);
  const [designItems, setDesignItems] = useState<DesignItem[]>([]);
  const [testCases, setTestCases] = useState<TestCase[]>([]);
  const [links, setLinks] = useState<TraceLink[]>([]);
  const [dialog, setDialog] = useState<"requirement" | "design" | "test" | "link" | "rules" | "usecase" | null>(null);
  const [useCases, setUseCases] = useState<UseCase[]>([]);
  const [deviceFilter, setDeviceFilter] = useState("");
  const [summary, setSummary] = useState<SummaryRow[]>([]);
  const [ruleInfo, setRuleInfo] = useState<{ example: string; violations: number } | null>(null);
  const [meta, setMeta] = useState<RequirementMeta | null>(null);
  const [readiness, setReadiness] = useState<MilestoneReadiness[]>([]);
  // 명세 창은 요구사항 목록의 항목으로 연다(추적표의 행에는 할당·Use Case 등이 다 들어 있지 않다).
  const [specId, setSpecId] = useState<string | null>(null);
  const specOf = specId ? requirements.find((r) => r.id === specId) ?? null : null;
  const [testSpecId, setTestSpecId] = useState<string | null>(null);
  const testSpecOf = testCases.find((t) => t.id === testSpecId) ?? null;

  async function reload() {
    const q = new URLSearchParams();
    if (gapOnly) q.set("coverage", "gap");
    if (deviceFilter) q.set("deviceId", deviceFilter);
    setMatrix(await api.get<TraceabilityMatrixRow[]>(`/projects/${projectId}/traceability-matrix${q.size ? `?${q}` : ""}`));
    setSummary(await api.get<SummaryRow[]>(`/projects/${projectId}/traceability-summary`));
    const rules = await api.get<{ rules: { prefixes: { requirement: string }; separator: string }; systemToken: string; devices: { effectiveCode: string }[] }>(`/projects/${projectId}/id-rules`);
    const check = await api.get<{ violations: unknown[] }>(`/projects/${projectId}/identifiers/check`);
    const sep = rules.rules.separator;
    setRuleInfo({ example: `${rules.rules.prefixes.requirement}${sep}${rules.devices[0]?.effectiveCode ?? rules.systemToken}${sep}SFR${sep}101`, violations: check.violations.length });
  }

  async function reloadRegistered() {
    setRequirements(await api.get<RequirementItem[]>(`/projects/${projectId}/requirements`));
    setDesignItems(await api.get<DesignItem[]>(`/projects/${projectId}/design-items`));
    setTestCases(await api.get<TestCase[]>(`/projects/${projectId}/test-cases`));
    setLinks(await api.get<TraceLink[]>(`/projects/${projectId}/traceability-links`));
    setUseCases(await api.get<UseCase[]>(`/projects/${projectId}/use-cases`));
    setReadiness((await api.get<{ milestones: MilestoneReadiness[] }>(`/projects/${projectId}/milestone-readiness`)).milestones);
  }

  useEffect(() => {
    reload();
    reloadRegistered();
    api.get<Device[]>(`/projects/${projectId}/devices`).then(setDevices);
    api.get<RequirementMeta>(`/projects/${projectId}/requirement-meta`).then(setMeta);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, gapOnly, deviceFilter]);

  // 등록/연결 요청이 끝나면 목록과 매트릭스를 다시 불러온다.
  function run(action: () => Promise<void>) {
    return runAction(async () => {
      await action();
      await Promise.all([reload(), reloadRegistered()]);
    });
  }

  if (!projectId) return null;
  const dialogProps = { projectId, devices, busy, run, onClose: () => setDialog(null) };

  return (
    <div>
      <div className="page-header">
        <div>
          <BackLink to={`/projects/${projectId}`} label={`${projectName || "프로젝트"} 홈`} />
          <h1>요구사항 추적표</h1>
          <p>요구사항 ↔ 설계 ↔ 시험을 등록하고 연결하면, 요구사항 명세와 추적표가 각 SW기술문서의 해당 절에 자동으로 들어갑니다.</p>
        </div>
        <div className="row">
          <Link className="btn btn-secondary" to={`/projects/${projectId}/requirements`}>
            요구사항 공학(검토회의별)
          </Link>
          <select className="select" aria-label="담당 CSCI로 거르기" value={deviceFilter} onChange={(e) => setDeviceFilter(e.target.value)}>
            <option value="">모든 CSCI</option>
            <option value="none">체계 수준(CSCI 미지정)</option>
            {devices.map((d) => (
              <option key={d.id} value={d.id}>
                {deviceCode(d)} · {d.name}
              </option>
            ))}
          </select>
          <label className="row gap-1">
            <input type="checkbox" checked={gapOnly} onChange={(e) => setGapOnly(e.target.checked)} />
            커버리지 갭만 보기
          </label>
        </div>
      </div>

      {notice && (
        <div role="status" className="banner banner-info mb-4">
          {notice}
          <button className="btn btn-ghost ml-auto" onClick={() => setNotice(null)}>
            닫기
          </button>
        </div>
      )}

      <div className="trace-summary mb-5">
        <EditCard title="요구사항 식별자" editing={false} canEdit={can("EDIT")} editTitle="이 프로젝트에서 내 역할에는 수정 권한이 없습니다" onEdit={() => setDialog("requirement")} className="mb-0">
          <strong>{requirements.length}건</strong>
          <span className="hint block">식별자·종류·요구사항명</span>
        </EditCard>
        <EditCard title="설계 식별자" editing={false} canEdit={can("EDIT")} editTitle="이 프로젝트에서 내 역할에는 수정 권한이 없습니다" onEdit={() => setDialog("design")} className="mb-0">
          <strong>{designItems.length}건</strong>
          <span className="hint block">식별자·종류</span>
        </EditCard>
        <EditCard title="시험 식별자" editing={false} canEdit={can("EDIT")} editTitle="이 프로젝트에서 내 역할에는 수정 권한이 없습니다" onEdit={() => setDialog("test")} className="mb-0">
          <strong>{testCases.length}건</strong>
          <span className="hint block">식별자·시험명</span>
        </EditCard>
        <EditCard title="추적 연결" editing={false} canEdit={can("EDIT")} editTitle="이 프로젝트에서 내 역할에는 수정 권한이 없습니다" onEdit={() => setDialog("link")} className="mb-0">
          <strong>{links.length}건</strong>
          <span className="hint block">요구사항 ↔ 설계 ↔ 시험</span>
        </EditCard>
        <EditCard title="Use Case" editing={false} canEdit={can("EDIT")} editTitle="이 프로젝트에서 내 역할에는 수정 권한이 없습니다" onEdit={() => setDialog("usecase")} className="mb-0">
          <strong>{useCases.length}건</strong>
          <span className="hint block">식별자·이름 (SRS 부록A)</span>
        </EditCard>
      </div>

      <EditCard
        title="식별자 규칙"
        hint="요구사항(SRS)·설계(SDD)·시험(STD) 식별자를 한 규칙으로 부여합니다. 규칙은 세 문서의 식별자 형식 표에 자동으로 들어갑니다."
        editing={false}
        canEdit={can("EDIT")}
        editLabel="규칙·점검"
        editTitle="이 프로젝트에서 내 역할에는 수정 권한이 없습니다"
        onEdit={() => setDialog("rules")}
      >
        <div className="row gap-3">
          <span>
            형식 예: <strong>{ruleInfo?.example ?? "…"}</strong>
          </span>
          {ruleInfo && (ruleInfo.violations === 0 ? <span className="badge badge-success">규칙 위반 없음</span> : <span className="badge badge-warning">규칙 위반 {ruleInfo.violations}건</span>)}
        </div>
      </EditCard>

      <ExcelCard projectId={projectId} canEdit={can("EDIT")} onImported={() => Promise.all([reload(), reloadRegistered()])} />

      <div className="card mb-5">
        <h2>CSCI별 현황</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">CSCI</th>
                <th scope="col">약어</th>
                <th scope="col">요구사항</th>
                <th scope="col">설계</th>
                <th scope="col">시험</th>
                <th scope="col">설계·시험 없는 요구사항</th>
              </tr>
            </thead>
            <tbody>
              {summary.map((r) => (
                <tr key={r.deviceId ?? "system"}>
                  <td>{r.name}</td>
                  <td>{r.code}</td>
                  <td>{r.requirements}</td>
                  <td>{r.designs}</td>
                  <td>{r.tests}</td>
                  <td>{r.gaps > 0 ? <span className="badge badge-danger">{r.gaps}</span> : 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <ReadinessCard
        milestones={readiness}
        onOpen={
          can("EDIT")
            ? (id) => (requirements.some((r) => r.id === id) ? () => setSpecId(id) : testCases.some((t) => t.id === id) ? () => setTestSpecId(id) : undefined)
            : undefined
        }
      />

      <div className="row items-start gap-4 mb-5">
        <div className="card flex-1">
          <h2>추적표</h2>
          <CoverageTable matrix={matrix} devices={devices} meta={meta} onSpec={can("EDIT") ? (r) => setSpecId(r.id) : undefined} />
        </div>
      </div>

      <div className="card">
        <h2>시험 케이스</h2>
        <p className="hint">시험마다 <strong>명세</strong>에서 선행 조건·입력자료·예상 결과·평가 기준·절차와 결과를 적으면 소프트웨어통합시험서(STD)의 시험 목록, 7장, 추적성 표에 들어갑니다.</p>
        <TestCaseTable tests={testCases} requirements={requirements} links={links} onSpec={can("EDIT") ? (t) => setTestSpecId(t.id) : undefined} />
      </div>

      {testSpecOf && (
        // 요구사항을 연결하면 목록이 다시 읽히지만 창은 그대로 둔다(key로 시험이 바뀔 때만 새로 연다).
        <TestSpecDialog key={testSpecOf.id} projectId={projectId} item={testSpecOf} meta={meta} requirements={requirements} links={links} busy={busy} run={run} onClose={() => setTestSpecId(null)} />
      )}
      {dialog === "rules" && <IdRulesDialog {...dialogProps} onChanged={() => void Promise.all([reload(), reloadRegistered(), api.get<Device[]>(`/projects/${projectId}/devices`).then(setDevices)])} />}
      {specOf && <RequirementSpecDialog key={specOf.id} projectId={projectId} item={specOf} requirements={requirements} useCases={useCases} meta={meta} busy={busy} run={run} onClose={() => setSpecId(null)} />}
      {dialog === "usecase" && <UseCaseDialog {...dialogProps} items={useCases} />}
      {dialog === "requirement" && <RequirementDialog {...dialogProps} items={requirements} />}
      {dialog === "design" && <DesignDialog {...dialogProps} items={designItems} />}
      {dialog === "test" && <TestDialog {...dialogProps} items={testCases} />}
      {dialog === "link" && <LinkDialog {...dialogProps} links={links} requirements={requirements} designItems={designItems} testCases={testCases} devices={devices} />}
    </div>
  );
}
