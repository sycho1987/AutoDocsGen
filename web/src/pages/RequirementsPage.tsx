import { useState } from "react";
import { AiFeature } from "../components/AiFeature";
import { ExtractDialog } from "./traceability/ExtractDialog";
import { useParams, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import type { RequirementItem, TestCase } from "../api/traceability-types";
import { BackLink } from "../components/BackLink";
import { Tabs } from "../components/Tabs";
import { requirementsHelp } from "../help/content";
import { useHelp } from "../help/useHelp";
import { usePageActions } from "../lib/usePageActions";
import { useProjectAccess } from "../lib/useProjectAccess";
import { useProjectSummary } from "../lib/useProjectName";
import { BaselineCard } from "./requirements/BaselineCard";
import { DesignTab, DeviceFilter, type Patch, SoftwareTab, SystemTab, TestTab } from "./requirements/StageTabs";
import { ManageTab, SummaryCard, TraceTab } from "./requirements/TraceAndManage";
import { useRequirementsData } from "./requirements/useRequirementsData";
import { ReadinessCard } from "./traceability/ReadinessCard";
import { RequirementSpecDialog } from "./traceability/RequirementSpecDialog";
import { TestSpecDialog } from "./traceability/TestSpecDialog";

// 요구사항: 체계 요구사항 → SW 요구사항 → 설계 결정·할당 → 시험을 검토회의 순서대로 작성하고, 추적표로 확인하고, 식별자·엑셀을 관리하는 한 화면.
//   개요     검토회의 준비도, CSCI별 현황, 요구사항 기준선
//   단계 탭  체계(SRR·SFR → SSRS) / SW(SSR → SRS) / 설계(PDR·CDR → SDD) / 시험(TRR → STD): 그 회의의 준비도와 바로 고치는 표
//   추적표   전체 매트릭스와 시험 케이스
//   관리     식별자 목록 편집, 식별자 규칙, 엑셀 내려받기·올리기, 문서의 표에서 읽어 들이기
// 저장하면 서버가 해당 문서의 장절과 추적성 표를 다시 맞춘다. 탭은 주소의 ?tab=으로 고른다.
const STAGES = {
  system: { label: "체계 요구사항", milestones: ["SRR", "SFR"], docs: "SSRS" },
  software: { label: "SW 요구사항", milestones: ["SSR"], docs: "SRS" },
  design: { label: "설계 결정·할당", milestones: ["PDR", "CDR"], docs: "SDD" },
  test: { label: "시험", milestones: ["TRR"], docs: "STD" },
} as const;
type StageId = keyof typeof STAGES;
const TAB_IDS = ["overview", "system", "software", "design", "test", "trace", "manage"] as const;
type TabId = (typeof TAB_IDS)[number];
const isStage = (t: TabId): t is StageId => t in STAGES;

export function RequirementsPage() {
  const { projectId = "" } = useParams<{ projectId: string }>();
  const [params, setParams] = useSearchParams();
  const asked = params.get("tab") ?? params.get("stage") ?? "";
  const tab: TabId = (TAB_IDS as readonly string[]).includes(asked) ? (asked as TabId) : "overview";
  // 찾기 결과로 왔으면(?find=) 탭을 옮겨도 찾은 글자 강조를 유지한다.
  const goTab = (id: string) => {
    const find = params.get("find");
    setParams({ ...(id === "overview" ? {} : { tab: id }), ...(find ? { find } : {}) }, { replace: true });
  };
  const { busy, notice, setNotice, run: runAction } = usePageActions();
  const { can } = useProjectAccess(projectId);
  const canEdit = can("EDIT");
  const { name: projectName, manualVersion } = useProjectSummary(projectId);
  useHelp(requirementsHelp);

  const [stageDevice, setStageDevice] = useState("");
  const [traceDevice, setTraceDevice] = useState("");
  const [gapOnly, setGapOnly] = useState(false);
  const data = useRequirementsData(projectId, { deviceId: traceDevice, gapOnly });
  const { requirements, tests, links, devices, readiness, meta } = data;
  const [specId, setSpecId] = useState<string | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [testSpecId, setTestSpecId] = useState<string | null>(null);
  // 저장이 실패하면 표의 칸이 고른 값(저장되지 않은 값)을 그대로 보이지 않도록, 단계 표를 서버 값으로 다시 그린다.
  const [failures, setFailures] = useState(0);

  const run = (action: () => Promise<void>) =>
    runAction(async () => {
      try {
        await action();
      } catch (err) {
        setFailures((n) => n + 1);
        throw err;
      }
      await data.reload();
    });
  const save = (id: string, patch: Patch) => void run(async () => void (await api.patch(`/projects/${projectId}/requirements/${encodeURIComponent(id)}`, patch)));
  const create = (body: Patch) => void run(async () => void (await api.post(`/projects/${projectId}/requirements`, body)));
  const addTest = (r: RequirementItem) =>
    void run(async () => {
      const t = await api.post<TestCase>(`/projects/${projectId}/test-cases`, { category: r.category, deviceId: r.deviceId ?? undefined, description: r.title ? `${r.title} 시험` : undefined });
      await api.post(`/traceability-links`, { requirementId: r.id, testId: t.id });
      setTestSpecId(t.id);
    });

  const system = requirements.filter((r) => !r.deviceId);
  const software = requirements.filter((r) => r.deviceId && (!stageDevice || r.deviceId === stageDevice));
  const specOf = specId ? requirements.find((r) => r.id === specId) ?? null : null;
  const testSpecOf = testSpecId ? tests.find((t) => t.id === testSpecId) ?? null : null;
  const common = { meta, canEdit, busy, save, openSpec: setSpecId, marks: data.marks };
  const blocked = (codes: readonly string[]) => readiness.filter((m) => codes.includes(m.code) && m.status === "blocked").length;
  const gaps = data.summary.reduce((n, r) => n + r.gaps, 0);
  const openFinding = canEdit ? (id: string) => (requirements.some((r) => r.id === id) ? () => setSpecId(id) : tests.some((t) => t.id === id) ? () => setTestSpecId(id) : undefined) : undefined;

  const items = [
    { id: "overview", label: "개요" },
    ...(Object.entries(STAGES) as [StageId, (typeof STAGES)[StageId]][]).map(([id, s]) => ({ id, label: `${s.label} (${s.milestones.join("·")})`, badge: blocked(s.milestones) ? `미비 ${blocked(s.milestones)}` : s.docs })),
    { id: "trace", label: "추적표", badge: gaps ? `갭 ${gaps}` : undefined },
    { id: "manage", label: "관리", badge: "식별자 · 엑셀" },
  ];

  return (
    <div>
      <div className="page-header">
        <div>
          <BackLink to={`/projects/${projectId}?tab=config`} label={`${projectName || "프로젝트"} 홈`} />
          <h1>요구사항</h1>
          <p>검토회의 순서대로 체계 요구사항 → SW 요구사항 → 설계 결정·할당 → 시험을 이어서 작성합니다. 저장하면 SSRS·SRS·SDD·STD의 해당 장절과 추적성 표가 자동으로 맞춰집니다.</p>
        </div>
      </div>

      {notice && (
        <div role="alert" className="banner banner-danger mb-4">
          {notice}
          <button className="btn btn-ghost ml-auto" onClick={() => setNotice(null)}>
            닫기
          </button>
        </div>
      )}

      <Tabs label="요구사항 구역" idPrefix="req" active={tab} onChange={goTab} items={items}>
        <div className="stack">
          {tab === "overview" && (
            <>
              <ReadinessCard milestones={readiness} onOpen={openFinding} projectId={projectId} />
              <SummaryCard summary={data.summary} />
              <BaselineCard projectId={projectId} baselines={data.baselines} defaultMilestone="SSR" canEdit={canEdit} busy={busy} run={run} />
            </>
          )}

          {isStage(tab) && (
            <>
              <ReadinessCard key={tab} milestones={readiness.filter((m) => (STAGES[tab].milestones as readonly string[]).includes(m.code))} onOpen={openFinding} />
              <section key={failures} className="card mb-0" aria-labelledby="stage-title">
                <div className="row items-center justify-between mb-3">
                  <h2 id="stage-title" className="mb-0">
                    {STAGES[tab].label} · {STAGES[tab].docs}
                  </h2>
                  {tab !== "system" && <DeviceFilter devices={devices} value={stageDevice} onChange={setStageDevice} />}
                </div>
                {tab === "system" && <SystemTab {...common} reqs={system} all={requirements} create={create} />}
                {tab === "system" && canEdit && (
                  <AiFeature feature="requirement-extract" label="AI 원문에서 요구사항 뽑기" sends="올리거나 붙여넣은 원문의 문장">
                    <div>
                      <button type="button" className="btn btn-tertiary" onClick={() => setExtracting(true)}>
                        제안요청서·체계 규격에서 뽑기
                      </button>
                    </div>
                  </AiFeature>
                )}
                {tab === "software" && <SoftwareTab key={devices.length} {...common} reqs={software} system={system} devices={devices} create={create} />}
                {tab === "design" && <DesignTab {...common} reqs={software} units={data.units} />}
                {tab === "test" && <TestTab {...common} reqs={software} tests={tests} links={links} addTest={addTest} openTest={setTestSpecId} manualVersion={manualVersion} />}
              </section>
            </>
          )}

          {tab === "trace" && (
            <TraceTab
              matrix={data.matrix}
              devices={devices}
              meta={meta}
              tests={tests}
              requirements={requirements}
              links={links}
              deviceFilter={traceDevice}
              setDeviceFilter={setTraceDevice}
              gapOnly={gapOnly}
              setGapOnly={setGapOnly}
              onSpec={canEdit ? setSpecId : undefined}
              onTestSpec={canEdit ? setTestSpecId : undefined}
              manualVersion={manualVersion}
            />
          )}

          {tab === "manage" && (
            <ManageTab
              projectId={projectId}
              canEdit={canEdit}
              busy={busy}
              run={run}
              devices={devices}
              requirements={requirements}
              designItems={data.designItems}
              tests={tests}
              links={links}
              useCases={data.useCases}
              ruleInfo={data.ruleInfo}
              onImported={data.reload}
              onStructureChanged={() => void Promise.all([data.reload(), data.reloadStructure()])}
            />
          )}
        </div>
      </Tabs>

      {extracting && <ExtractDialog projectId={projectId} meta={meta} onClose={() => setExtracting(false)} onChanged={data.reload} />}
      {specOf && <RequirementSpecDialog key={specOf.id} projectId={projectId} item={specOf} requirements={requirements} useCases={data.useCases} meta={meta} busy={busy} run={run} onClose={() => setSpecId(null)} />}
      {testSpecOf && <TestSpecDialog key={testSpecOf.id} projectId={projectId} manualVersion={manualVersion} item={testSpecOf} meta={meta} requirements={requirements} links={links} busy={busy} run={run} onClose={() => setTestSpecId(null)} />}
    </div>
  );
}
