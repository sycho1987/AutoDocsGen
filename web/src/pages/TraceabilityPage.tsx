import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { api } from "../api/client";
import type { DesignItem, RequirementItem, TestCase, TraceabilityMatrixRow, TraceLink } from "../api/traceability-types";
import type { Device } from "../api/types";
import { Breadcrumb } from "../components/Breadcrumb";
import { useProjectName } from "../lib/useProjectName";
import { EditCard } from "../components/EditCard";
import { traceabilityHelp } from "../help/content";
import { useHelp } from "../help/useHelp";
import { usePageActions } from "../lib/usePageActions";
import { useProjectAccess } from "../lib/useProjectAccess";
import { CoverageTable } from "./traceability/CoverageTable";
import { DesignDialog } from "./traceability/DesignDialog";
import { LinkDialog } from "./traceability/LinkDialog";
import { RequirementDialog } from "./traceability/RequirementDialog";
import { TestDialog } from "./traceability/TestDialog";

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
  const [dialog, setDialog] = useState<"requirement" | "design" | "test" | "link" | null>(null);

  async function reload() {
    const qs = gapOnly ? "?coverage=gap" : "";
    setMatrix(await api.get<TraceabilityMatrixRow[]>(`/projects/${projectId}/traceability-matrix${qs}`));
  }

  async function reloadRegistered() {
    setRequirements(await api.get<RequirementItem[]>(`/projects/${projectId}/requirements`));
    setDesignItems(await api.get<DesignItem[]>(`/projects/${projectId}/design-items`));
    setTestCases(await api.get<TestCase[]>(`/projects/${projectId}/test-cases`));
    setLinks(await api.get<TraceLink[]>(`/projects/${projectId}/traceability-links`));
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
  const dialogProps = { projectId, busy, run, onClose: () => setDialog(null) };

  return (
    <div>
      <Breadcrumb items={[{ label: projectName, to: `/projects/${projectId}` }, { label: "요구사항 추적표" }]} />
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
          <span className="hint block">식별자</span>
        </EditCard>
        <EditCard title="추적 연결" editing={false} canEdit={can("EDIT")} editTitle="이 프로젝트에서 내 역할에는 수정 권한이 없습니다" onEdit={() => setDialog("link")} className="mb-0">
          <strong>{links.length}건</strong>
          <span className="hint block">요구사항 ↔ 설계 ↔ 시험</span>
        </EditCard>
      </div>

      <div className="row items-start gap-4">
        <div className="card flex-1">
          <h2>추적표</h2>
          <CoverageTable matrix={matrix} />
        </div>
      </div>

      {dialog === "requirement" && <RequirementDialog {...dialogProps} items={requirements} />}
      {dialog === "design" && <DesignDialog {...dialogProps} items={designItems} />}
      {dialog === "test" && <TestDialog {...dialogProps} items={testCases} />}
      {dialog === "link" && <LinkDialog {...dialogProps} links={links} requirements={requirements} designItems={designItems} testCases={testCases} devices={devices} />}
    </div>
  );
}
