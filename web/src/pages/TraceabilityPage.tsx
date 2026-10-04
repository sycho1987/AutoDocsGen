import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { api } from "../api/client";
import type { DesignItem, RequirementItem, TestCase, TraceabilityMatrixRow } from "../api/traceability-types";
import type { Device } from "../api/types";
import { BackToProjectLink } from "../components/BackToProjectLink";
import { traceabilityHelp } from "../help/content";
import { useHelp } from "../help/useHelp";
import { usePageActions } from "../lib/usePageActions";
import { useProjectAccess } from "../lib/useProjectAccess";
import { CoverageTable } from "./traceability/CoverageTable";
import { DesignForm, LinkForm, RequirementForm, TestForm } from "./traceability/RegisterForms";

export function TraceabilityPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const [matrix, setMatrix] = useState<TraceabilityMatrixRow[] | null>(null);
  const [gapOnly, setGapOnly] = useState(false);
  const { busy, notice, setNotice, run: runAction } = usePageActions();
  const { can } = useProjectAccess(projectId);
  useHelp(traceabilityHelp);

  const [devices, setDevices] = useState<Device[]>([]);
  const [requirements, setRequirements] = useState<RequirementItem[]>([]);
  const [designItems, setDesignItems] = useState<DesignItem[]>([]);
  const [testCases, setTestCases] = useState<TestCase[]>([]);

  async function reload() {
    const qs = gapOnly ? "?coverage=gap" : "";
    setMatrix(await api.get<TraceabilityMatrixRow[]>(`/projects/${projectId}/traceability-matrix${qs}`));
  }

  async function reloadRegistered() {
    setRequirements(await api.get<RequirementItem[]>(`/projects/${projectId}/requirements`));
    setDesignItems(await api.get<DesignItem[]>(`/projects/${projectId}/design-items`));
    setTestCases(await api.get<TestCase[]>(`/projects/${projectId}/test-cases`));
  }

  useEffect(() => {
    reload();
    reloadRegistered();
    api.get<Device[]>(`/projects/${projectId}/devices`).then(setDevices);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, gapOnly]);

  // 등록/연결 요청이 끝나면 목록과 매트릭스를 다시 불러온다.
  function run(action: () => Promise<void>) {
    return runAction(async () => {
      await action();
      await Promise.all([reload(), reloadRegistered()]);
    });
  }

  if (!projectId) return null;
  const formProps = { projectId, busy, run };

  return (
    <div>
      <BackToProjectLink projectId={projectId} />
      <div className="page-header">
        <div>
          <h1>요구사항 추적표</h1>
          <p>요구사항 ↔ 설계 ↔ 시험을 등록하고 연결하면, 각 SW기술문서의 추적표는 여기서 자동으로 파생됩니다.</p>
        </div>
        <label className="row gap-1">
          <input type="checkbox" checked={gapOnly} onChange={(e) => setGapOnly(e.target.checked)} />
          커버리지 갭만 보기
        </label>
      </div>

      {notice && (
        <div role="status" className="banner banner-info mb-4">
          {notice}
          <button className="btn btn-ghost ml-auto" onClick={() => setNotice(null)}>
            닫기
          </button>
        </div>
      )}

      <div className="row items-start gap-4">
        <fieldset disabled={!can("EDIT")} className="fieldset-plain card stack flex-20rem">
          <h2>등록</h2>
          <RequirementForm {...formProps} items={requirements} />
          <DesignForm {...formProps} items={designItems} />
          <TestForm {...formProps} items={testCases} />
          <LinkForm {...formProps} requirements={requirements} designItems={designItems} testCases={testCases} devices={devices} />
        </fieldset>

        <div className="card flex-1">
          <CoverageTable matrix={matrix} />
        </div>
      </div>
    </div>
  );
}
