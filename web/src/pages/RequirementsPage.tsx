import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import type { BaselineDiff, MilestoneReadiness, RequirementBaseline, RequirementItem, RequirementMeta, TestCase, TraceLink, UseCase } from "../api/traceability-types";
import type { Device, SoftwareUnit } from "../api/types";
import { BackLink } from "../components/BackLink";
import { Tabs } from "../components/Tabs";
import { requirementsHelp } from "../help/content";
import { useHelp } from "../help/useHelp";
import { usePageActions } from "../lib/usePageActions";
import { useProjectAccess } from "../lib/useProjectAccess";
import { useProjectName } from "../lib/useProjectName";
import { BaselineCard } from "./requirements/BaselineCard";
import { DesignTab, DeviceFilter, type Patch, SoftwareTab, SystemTab, TestTab } from "./requirements/StageTabs";
import { ExcelCard } from "./traceability/ExcelCard";
import { ReadinessCard } from "./traceability/ReadinessCard";
import { RequirementSpecDialog } from "./traceability/RequirementSpecDialog";
import { TestSpecDialog } from "./traceability/TestSpecDialog";

// 요구사항 공학: 마일스톤(검토회의) 순서대로 체계 요구사항 → SW 요구사항 → 설계 결정·할당 → 시험을 이어서 작성하는 화면.
// 탭마다 그 단계의 회의 준비도와 표(짧은 칸은 바로 고침)를 보여 준다. 저장하면 서버가 해당 문서의 장절과 추적성 표를 다시 맞춘다.
const STAGES = [
  { id: "system", label: "체계 요구사항", milestones: ["SRR", "SFR"], docs: "SSRS" },
  { id: "software", label: "SW 요구사항", milestones: ["SSR"], docs: "SRS" },
  { id: "design", label: "설계 결정·할당", milestones: ["PDR", "CDR"], docs: "SDD" },
  { id: "test", label: "시험", milestones: ["TRR"], docs: "STD" },
] as const;
type StageId = (typeof STAGES)[number]["id"];

export function RequirementsPage() {
  const { projectId = "" } = useParams<{ projectId: string }>();
  const [params, setParams] = useSearchParams();
  const stage = (STAGES.find((s) => s.id === params.get("stage"))?.id ?? "system") as StageId;
  const { busy, notice, setNotice, run: runAction } = usePageActions();
  const { can } = useProjectAccess(projectId);
  const canEdit = can("EDIT");
  const projectName = useProjectName(projectId);
  useHelp(requirementsHelp);

  const [requirements, setRequirements] = useState<RequirementItem[]>([]);
  const [tests, setTests] = useState<TestCase[]>([]);
  const [links, setLinks] = useState<TraceLink[]>([]);
  const [useCases, setUseCases] = useState<UseCase[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [units, setUnits] = useState<SoftwareUnit[]>([]);
  const [meta, setMeta] = useState<RequirementMeta | null>(null);
  const [readiness, setReadiness] = useState<MilestoneReadiness[]>([]);
  const [baselines, setBaselines] = useState<RequirementBaseline[]>([]);
  const [marks, setMarks] = useState<Map<string, "added" | "changed">>(new Map());
  const [deviceFilter, setDeviceFilter] = useState("");
  const [specId, setSpecId] = useState<string | null>(null);
  const [testSpecId, setTestSpecId] = useState<string | null>(null);

  async function reload() {
    const [r, t, l, uc, rd] = await Promise.all([
      api.get<RequirementItem[]>(`/projects/${projectId}/requirements`),
      api.get<TestCase[]>(`/projects/${projectId}/test-cases`),
      api.get<TraceLink[]>(`/projects/${projectId}/traceability-links`),
      api.get<UseCase[]>(`/projects/${projectId}/use-cases`),
      api.get<{ milestones: MilestoneReadiness[] }>(`/projects/${projectId}/milestone-readiness`),
    ]);
    setRequirements(r);
    setTests(t);
    setLinks(l);
    setUseCases(uc);
    setReadiness(rd.milestones);
    // 가장 최근 기준선 이후 추가·변경된 요구사항을 표에 표시한다.
    const bl = await api.get<RequirementBaseline[]>(`/projects/${projectId}/requirement-baselines`);
    setBaselines(bl);
    const diff = bl[0] ? await api.get<BaselineDiff>(`/projects/${projectId}/requirement-baselines/${bl[0].id}/diff`) : null;
    setMarks(new Map((diff?.requirements ?? []).filter((c) => c.kind !== "removed").map((c) => [c.id, c.kind as "added" | "changed"])));
  }

  async function reloadStructure() {
    const ds = await api.get<Device[]>(`/projects/${projectId}/devices`);
    setDevices(ds);
    const all = await Promise.all(ds.map((d) => api.get<SoftwareUnit[]>(`/projects/${projectId}/devices/${encodeURIComponent(d.id)}/units`)));
    setUnits(all.flat());
  }

  useEffect(() => {
    if (!projectId) return;
    void runAction(async () => {
      await Promise.all([reload(), reloadStructure(), api.get<RequirementMeta>(`/projects/${projectId}/requirement-meta`).then(setMeta)]);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const run = (action: () => Promise<void>) =>
    runAction(async () => {
      await action();
      await reload();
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
  const software = requirements.filter((r) => r.deviceId && (!deviceFilter || r.deviceId === deviceFilter));
  const current = STAGES.find((s) => s.id === stage)!;
  const specOf = specId ? requirements.find((r) => r.id === specId) ?? null : null;
  const testSpecOf = testSpecId ? tests.find((t) => t.id === testSpecId) ?? null : null;
  const common = { meta, canEdit, busy, save, openSpec: setSpecId, marks };
  const count = (codes: readonly string[]) => readiness.filter((m) => codes.includes(m.code) && m.status === "blocked").length;

  return (
    <div>
      <div className="page-header">
        <div>
          <BackLink to={`/projects/${projectId}?tab=trace`} label={`${projectName || "프로젝트"} 홈`} />
          <h1>요구사항 공학</h1>
          <p>검토회의 순서대로 체계 요구사항 → SW 요구사항 → 설계 결정·할당 → 시험을 이어서 작성합니다. 저장하면 SSRS·SRS·SDD·STD의 해당 장절과 추적성 표가 자동으로 맞춰집니다.</p>
        </div>
        <div className="row">
          <Link className="btn btn-secondary" to={`/projects/${projectId}/traceability`}>
            추적표 · 엑셀
          </Link>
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

      <Tabs
        label="단계"
        idPrefix="req-stage"
        active={stage}
        onChange={(id) => setParams((p) => {
          p.set("stage", id);
          return p;
        }, { replace: true })}
        items={STAGES.map((s) => ({ id: s.id, label: `${s.label} (${s.milestones.join("·")})`, badge: count(s.milestones) ? `미비 ${count(s.milestones)}` : s.docs }))}
      >
        <div className="stack">
          <ReadinessCard
            milestones={readiness.filter((m) => (current.milestones as readonly string[]).includes(m.code))}
            onOpen={canEdit ? (id) => (requirements.some((r) => r.id === id) ? () => setSpecId(id) : tests.some((t) => t.id === id) ? () => setTestSpecId(id) : undefined) : undefined}
          />
          <section className="card" aria-labelledby="stage-title">
            <div className="row items-center justify-between mb-3">
              <h2 id="stage-title" className="mb-0">
                {current.label} · {current.docs}
              </h2>
              {stage !== "system" && <DeviceFilter devices={devices} value={deviceFilter} onChange={setDeviceFilter} />}
            </div>
            {stage === "system" && <SystemTab {...common} reqs={system} all={requirements} create={create} />}
            {stage === "software" && <SoftwareTab key={devices.length} {...common} reqs={software} system={system} devices={devices} create={create} />}
            {stage === "design" && <DesignTab {...common} reqs={software} units={units} />}
            {stage === "test" && <TestTab {...common} reqs={software} tests={tests} links={links} addTest={addTest} openTest={setTestSpecId} />}
          </section>
          <ExcelCard projectId={projectId} canEdit={canEdit} onImported={reload} />
          <BaselineCard key={stage} projectId={projectId} baselines={baselines} defaultMilestone={current.milestones[current.milestones.length - 1]} canEdit={canEdit} busy={busy} run={run} />
        </div>
      </Tabs>

      {specOf && <RequirementSpecDialog key={specOf.id} projectId={projectId} item={specOf} requirements={requirements} useCases={useCases} meta={meta} busy={busy} run={run} onClose={() => setSpecId(null)} />}
      {testSpecOf && <TestSpecDialog key={testSpecOf.id} projectId={projectId} item={testSpecOf} meta={meta} requirements={requirements} links={links} busy={busy} run={run} onClose={() => setTestSpecId(null)} />}
    </div>
  );
}
