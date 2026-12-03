import { testDocsLabel } from "../../lib/programType";
import { useState } from "react";
import type { DesignItem, RequirementItem, RequirementMeta, TestCase, TraceabilityMatrixRow, TraceLink, UseCase } from "../../api/traceability-types";
import type { Device } from "../../api/types";
import { EditCard } from "../../components/EditCard";
import { deviceCode } from "../../lib/identifiers";
import { CoverageTable } from "../traceability/CoverageTable";
import { DesignDialog } from "../traceability/DesignDialog";
import { ExcelCard } from "../traceability/ExcelCard";
import { IdRulesDialog } from "../traceability/IdRulesDialog";
import { LinkDialog } from "../traceability/LinkDialog";
import { RequirementDialog } from "../traceability/RequirementDialog";
import { TestCaseTable } from "../traceability/TestCaseTable";
import { TestDialog } from "../traceability/TestDialog";
import { UseCaseDialog } from "../traceability/UseCaseDialog";
import type { SummaryRow } from "./useRequirementsData";

// 요구사항 화면의 "추적표" 탭(전체 매트릭스·시험 케이스)과 "관리" 탭(식별자 편집·식별자 규칙·엑셀), 개요의 CSCI별 현황.

const NO_EDIT = "이 프로젝트에서 내 역할에는 수정 권한이 없습니다";

export function TraceTab({ matrix, devices, meta, tests, requirements, links, deviceFilter, setDeviceFilter, gapOnly, setGapOnly, onSpec, onTestSpec, manualVersion }: {
  manualVersion?: string;
  matrix: TraceabilityMatrixRow[] | null;
  devices: Device[];
  meta: RequirementMeta | null;
  tests: TestCase[];
  requirements: RequirementItem[];
  links: TraceLink[];
  deviceFilter: string;
  setDeviceFilter: (v: string) => void;
  gapOnly: boolean;
  setGapOnly: (v: boolean) => void;
  onSpec?: (id: string) => void;
  onTestSpec?: (id: string) => void;
}) {
  return (
    <div className="stack">
      <section className="card mb-0" aria-labelledby="trace-title">
        <div className="row items-center justify-between mb-3">
          <h2 id="trace-title" className="mb-0">
            추적표
          </h2>
          <div className="row items-center gap-3">
            <select className="select w-auto" aria-label="담당 CSCI로 거르기" value={deviceFilter} onChange={(e) => setDeviceFilter(e.target.value)}>
              <option value="">모든 CSCI</option>
              <option value="none">체계 수준(CSCI 미지정)</option>
              {devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {deviceCode(d)} · {d.name}
                </option>
              ))}
            </select>
            <label className="row gap-1 nowrap">
              <input type="checkbox" checked={gapOnly} onChange={(e) => setGapOnly(e.target.checked)} />
              커버리지 갭만 보기
            </label>
          </div>
        </div>
        <p className="hint">요구사항마다 반영 절·설계 결정·상위 요구사항·설계·시험을 한눈에 봅니다. 설계·시험이 없는 요구사항은 <strong>갭</strong>입니다(SW 요구사항에 할당된 체계 요구사항은 갭이 아닙니다).</p>
        <CoverageTable matrix={matrix} devices={devices} meta={meta} onSpec={onSpec ? (r) => onSpec(r.id) : undefined} />
      </section>
      <section className="card mb-0" aria-labelledby="trace-tests-title">
        <h2 id="trace-tests-title">시험 케이스</h2>
        <p className="hint">시험마다 <strong>명세</strong>에서 선행 조건·입력자료·예상 결과·평가 기준·절차와 결과를 적으면 {testDocsLabel(manualVersion)}에 들어갑니다.</p>
        <TestCaseTable tests={tests} requirements={requirements} links={links} onSpec={onTestSpec ? (t) => onTestSpec(t.id) : undefined} />
      </section>
    </div>
  );
}

export function SummaryCard({ summary }: { summary: SummaryRow[] }) {
  return (
    <section className="card mb-0" aria-labelledby="summary-title">
      <h2 id="summary-title">CSCI별 현황</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">CSCI</th>
              <th scope="col">약어</th>
              <th scope="col">요구사항</th>
              <th scope="col">설계</th>
              <th scope="col">시험</th>
              <th scope="col">갭(설계·시험·할당 없음)</th>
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
    </section>
  );
}

type DialogKind = "requirement" | "design" | "test" | "link" | "rules" | "usecase";

export function ManageTab({ projectId, canEdit, busy, run, devices, requirements, designItems, tests, links, useCases, ruleInfo, onImported, onStructureChanged }: {
  projectId: string;
  canEdit: boolean;
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
  devices: Device[];
  requirements: RequirementItem[];
  designItems: DesignItem[];
  tests: TestCase[];
  links: TraceLink[];
  useCases: UseCase[];
  ruleInfo: { example: string; violations: number } | null;
  onImported: () => Promise<unknown>;
  onStructureChanged: () => void;
}) {
  const [dialog, setDialog] = useState<DialogKind | null>(null);
  const dialogProps = { projectId, devices, busy, run, onClose: () => setDialog(null) };
  const card = (title: string, count: number, hint: string, kind: DialogKind) => (
    <EditCard title={title} editing={false} canEdit={canEdit} editTitle={NO_EDIT} onEdit={() => setDialog(kind)} className="mb-0">
      <strong>{count}건</strong>
      <span className="hint block">{hint}</span>
    </EditCard>
  );
  return (
    <div className="stack">
      <section aria-labelledby="manage-ids-title" className="stack">
        <h2 id="manage-ids-title" className="mb-0">
          식별자 목록
        </h2>
        <p className="hint mb-0">식별자를 한꺼번에 보고 고치거나 지웁니다. 식별자를 바꾸면 연결이 따라갑니다. 요구사항 내용은 단계 탭에서 적습니다.</p>
        <div className="trace-summary">
          {card("요구사항 식별자", requirements.length, "식별자·종류·요구사항명", "requirement")}
          {card("설계 식별자", designItems.length, "식별자·종류", "design")}
          {card("시험 식별자", tests.length, "식별자·시험명", "test")}
          {card("추적 연결", links.length, "요구사항 ↔ 설계 ↔ 시험", "link")}
          {card("Use Case", useCases.length, "식별자·이름 (SRS 부록A)", "usecase")}
        </div>
      </section>
      <EditCard
        title="식별자 규칙"
        hint="요구사항(SRS)·설계(SDD)·시험(STD) 식별자를 한 규칙으로 부여합니다. 규칙은 세 문서의 식별자 형식 표에 자동으로 들어갑니다."
        editing={false}
        canEdit={canEdit}
        editLabel="규칙·점검"
        editTitle={NO_EDIT}
        onEdit={() => setDialog("rules")}
        className="mb-0"
      >
        <div className="row gap-3">
          <span>
            형식 예: <strong>{ruleInfo?.example ?? "…"}</strong>
          </span>
          {ruleInfo && (ruleInfo.violations === 0 ? <span className="badge badge-success">규칙 위반 없음</span> : <span className="badge badge-warning">규칙 위반 {ruleInfo.violations}건</span>)}
        </div>
      </EditCard>
      <ExcelCard projectId={projectId} canEdit={canEdit} onImported={onImported} />

      {dialog === "rules" && <IdRulesDialog {...dialogProps} onChanged={onStructureChanged} />}
      {dialog === "usecase" && <UseCaseDialog {...dialogProps} items={useCases} />}
      {dialog === "requirement" && <RequirementDialog {...dialogProps} items={requirements} />}
      {dialog === "design" && <DesignDialog {...dialogProps} items={designItems} />}
      {dialog === "test" && <TestDialog {...dialogProps} items={tests} />}
      {dialog === "link" && <LinkDialog {...dialogProps} links={links} requirements={requirements} designItems={designItems} testCases={tests} devices={devices} />}
    </div>
  );
}
