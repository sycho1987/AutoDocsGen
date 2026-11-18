import { useCallback, useEffect, useState } from "react";
import { api } from "../../api/client";
import type { BaselineDiff, DesignItem, MilestoneReadiness, RequirementBaseline, RequirementItem, RequirementMeta, TestCase, TraceabilityMatrixRow, TraceLink, UseCase } from "../../api/traceability-types";
import type { Device, SoftwareUnit } from "../../api/types";

// 요구사항 화면이 쓰는 자료를 한곳에서 읽는다(요구사항·설계·시험·연결·Use Case, 구성, 준비도, 기준선, 추적 매트릭스, CSCI별 현황, 식별자 규칙).

export interface SummaryRow {
  deviceId: string | null;
  name: string;
  code: string;
  requirements: number;
  designs: number;
  tests: number;
  gaps: number;
}

export function useRequirementsData(projectId: string, matrixFilter: { deviceId: string; gapOnly: boolean }) {
  const [requirements, setRequirements] = useState<RequirementItem[]>([]);
  const [designItems, setDesignItems] = useState<DesignItem[]>([]);
  const [tests, setTests] = useState<TestCase[]>([]);
  const [links, setLinks] = useState<TraceLink[]>([]);
  const [useCases, setUseCases] = useState<UseCase[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [units, setUnits] = useState<SoftwareUnit[]>([]);
  const [meta, setMeta] = useState<RequirementMeta | null>(null);
  const [readiness, setReadiness] = useState<MilestoneReadiness[]>([]);
  const [baselines, setBaselines] = useState<RequirementBaseline[]>([]);
  // 가장 최근 기준선 이후 추가·변경된 요구사항(단계 표에 표시)
  const [marks, setMarks] = useState<Map<string, "added" | "changed">>(new Map());
  const [matrix, setMatrix] = useState<TraceabilityMatrixRow[] | null>(null);
  const [summary, setSummary] = useState<SummaryRow[]>([]);
  const [ruleInfo, setRuleInfo] = useState<{ example: string; violations: number } | null>(null);

  const reloadMatrix = useCallback(async () => {
    const q = new URLSearchParams();
    if (matrixFilter.gapOnly) q.set("coverage", "gap");
    if (matrixFilter.deviceId) q.set("deviceId", matrixFilter.deviceId);
    setMatrix(await api.get<TraceabilityMatrixRow[]>(`/projects/${projectId}/traceability-matrix${q.size ? `?${q}` : ""}`));
  }, [projectId, matrixFilter.deviceId, matrixFilter.gapOnly]);

  /** 편집한 뒤에 다시 읽는 것(구성·고정 목록은 그대로) */
  const reload = useCallback(async () => {
    const [r, d, t, l, uc, rd, bl, sm, rules, check] = await Promise.all([
      api.get<RequirementItem[]>(`/projects/${projectId}/requirements`),
      api.get<DesignItem[]>(`/projects/${projectId}/design-items`),
      api.get<TestCase[]>(`/projects/${projectId}/test-cases`),
      api.get<TraceLink[]>(`/projects/${projectId}/traceability-links`),
      api.get<UseCase[]>(`/projects/${projectId}/use-cases`),
      api.get<{ milestones: MilestoneReadiness[] }>(`/projects/${projectId}/milestone-readiness`),
      api.get<RequirementBaseline[]>(`/projects/${projectId}/requirement-baselines`),
      api.get<SummaryRow[]>(`/projects/${projectId}/traceability-summary`),
      api.get<{ rules: { prefixes: { requirement: string }; separator: string }; systemToken: string; devices: { effectiveCode: string }[] }>(`/projects/${projectId}/id-rules`),
      api.get<{ violations: unknown[] }>(`/projects/${projectId}/identifiers/check`),
    ]);
    setRequirements(r);
    setDesignItems(d);
    setTests(t);
    setLinks(l);
    setUseCases(uc);
    setReadiness(rd.milestones);
    setBaselines(bl);
    setSummary(sm);
    const sep = rules.rules.separator;
    setRuleInfo({ example: `${rules.rules.prefixes.requirement}${sep}${rules.devices[0]?.effectiveCode ?? rules.systemToken}${sep}SFR${sep}101`, violations: check.violations.length });
    const diff = bl[0] ? await api.get<BaselineDiff>(`/projects/${projectId}/requirement-baselines/${bl[0].id}/diff`) : null;
    setMarks(new Map((diff?.requirements ?? []).filter((c) => c.kind !== "removed").map((c) => [c.id, c.kind as "added" | "changed"])));
    await reloadMatrix();
  }, [projectId, reloadMatrix]);

  /** 구성(CSCI·CSC/CSU)이 바뀔 수 있는 동작(식별자 규칙) 뒤에도 부른다 */
  const reloadStructure = useCallback(async () => {
    const ds = await api.get<Device[]>(`/projects/${projectId}/devices`);
    setDevices(ds);
    setUnits((await Promise.all(ds.map((d) => api.get<SoftwareUnit[]>(`/projects/${projectId}/devices/${encodeURIComponent(d.id)}/units`)))).flat());
  }, [projectId]);

  useEffect(() => {
    if (!projectId) return;
    void reloadStructure();
    void api.get<RequirementMeta>(`/projects/${projectId}/requirement-meta`).then(setMeta);
  }, [projectId, reloadStructure]);
  useEffect(() => {
    if (projectId) void reload();
    // 매트릭스 거르기만 바뀌면 매트릭스만 다시 읽는다(아래).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);
  useEffect(() => {
    if (projectId) void reloadMatrix();
  }, [projectId, reloadMatrix]);

  return { requirements, designItems, tests, links, useCases, devices, units, meta, readiness, baselines, marks, matrix, summary, ruleInfo, reload, reloadStructure };
}
