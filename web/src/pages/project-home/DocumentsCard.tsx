import { useEffect, useState } from "react";
import { api } from "../../api/client";
import type { ControlLevel, Device, DocumentCheckSummary, DocumentTypeTemplate, ProjectDocument, ProjectProgress } from "../../api/types";
import { EditCard, OpenLink } from "../../components/EditCard";
import { ProgressBar } from "../../components/ProgressBar";
import { StatusBadge } from "../../components/StatusBadge";
import { DOC_PHASES, phaseOf } from "../../lib/docPhases";
import { AddCsciDocumentForm } from "./AddCsciDocumentForm";
import { DocSelectionPanel } from "./DocSelectionPanel";
import { useRequirementSync } from "../../lib/useRequirementSync";
import { RequirementSyncNotice } from "./RequirementSync";

const STATUS_LABEL: Record<string, string> = { PLANNED: "계획", DRAFTING: "작성중" };

// 프로젝트 홈 "산출물 현황" 카드: 작성 대상 문서와 상태·진도·작성 규칙 점검(오류·경고 수, 현재 편집 중인 내용 기준), [편집]에서 산출물 선택(테일러링)과 CSCI별 문서 추가·삭제.
export function DocumentsCard({
  projectId,
  docTypes,
  controlLevel,
  documents,
  progress,
  devices,
  editing,
  canEdit,
  busy,
  onEdit,
  onCancel,
  onSave,
  onAddCsciDocument,
  onDeleteCsciDocument,
  initialIssuesOnly = false,
}: {
  projectId: string;
  docTypes: DocumentTypeTemplate[];
  controlLevel: ControlLevel;
  documents: ProjectDocument[] | null;
  progress: ProjectProgress | null;
  devices: Device[];
  editing: boolean;
  canEdit: boolean;
  busy: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onSave: (payload: unknown) => void;
  onAddCsciDocument: (documentTypeCode: string, deviceId: string) => void;
  onDeleteCsciDocument: (documentId: string) => void;
  /** 처음부터 "점검 오류가 있는 문서만" 보기(개요의 점검 칸에서 올 때) */
  initialIssuesOnly?: boolean;
}) {
  const visible = documents?.filter((d) => d.status !== "TAILORED_OUT") ?? [];
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [issuesOnly, setIssuesOnly] = useState(initialIssuesOnly);
  const [checks, setChecks] = useState<Map<string, DocumentCheckSummary> | null>(null);
  useEffect(() => {
    let alive = true;
    api.get<DocumentCheckSummary[]>(`/projects/${projectId}/checks-summary`).then((r) => alive && setChecks(new Map(r.map((c) => [c.documentId, c])))).catch(() => alive && setChecks(new Map()));
    return () => {
      alive = false;
    };
  }, [projectId, documents]);
  const sync = useRequirementSync(projectId, documents);
  const syncFailed = new Set(sync.failures.map((f) => f.documentId));
  // 거르기는 점검 오류(고쳐야 할 것)가 있는 문서만(경고는 거의 모든 문서에 있어 거르는 뜻이 없다). 경고 수는 칸에 그대로 보인다.
  const hasIssue = (id: string) => (checks?.get(id)?.errors ?? 0) > 0;
  const statuses = [...new Set(visible.map((d) => d.status))];
  const shown = (statusFilter === "ALL" ? visible : visible.filter((d) => d.status === statusFilter)).filter((d) => !issuesOnly || hasIssue(d.id));
  const groups = [...DOC_PHASES, { id: "etc", label: "기타", codes: [] as string[] }]
    .map((phase) => ({ phase, docs: shown.filter((d) => phaseOf(d.documentTypeCode).id === phase.id) }))
    .filter((g) => g.docs.length > 0);
  return (
    <EditCard
      anchorId="card-docs"
      title="산출물 현황"
      hint="[편집]에서 작성할 산출물을 고르고(테일러링) CSCI별 문서를 추가·삭제합니다. 문서 내용은 [편집기 열기]에서 씁니다."
      editing={editing}
      canEdit={canEdit}
      onEdit={onEdit}
    >
      {editing && (
        <DocSelectionPanel
          projectId={projectId}
          docTypes={docTypes}
          controlLevel={controlLevel}
          documents={documents ?? []}
          busy={busy}
          onSave={onSave}
          onCancel={onCancel}
        />
      )}
      <RequirementSyncNotice sync={sync} documents={documents} canEdit={canEdit} />
      {documents === null && <p>불러오는 중...</p>}
      {documents !== null && visible.length === 0 && (
        <div className="empty-state">테일러링에서 선택된 산출물이 없습니다.</div>
      )}
      {visible.length > 0 && (
        <div className="doc-filter">
          <div className="field">
            <label htmlFor="doc-status-filter">상태로 거르기</label>
            <select id="doc-status-filter" className="select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="ALL">전체 ({visible.length})</option>
              {statuses.map((st) => (
                <option key={st} value={st}>
                  {STATUS_LABEL[st] ?? st} ({visible.filter((d) => d.status === st).length})
                </option>
              ))}
            </select>
          </div>
          <label className="row gap-1">
            <input type="checkbox" checked={issuesOnly} onChange={(e) => setIssuesOnly(e.target.checked)} />
            점검 오류가 있는 문서만{checks ? ` (${visible.filter((d) => hasIssue(d.id)).length})` : ""}
          </label>
          <span className="hint">개발 단계별로 묶어 보여 줍니다. 점검은 지금 편집 중인 내용 기준이며, 오류는 고쳐야 할 것입니다. 최신 확정은 가장 최근에 확정한 버전입니다.</span>
        </div>
      )}
      {visible.length > 0 && shown.length === 0 && <div className="empty-state">{issuesOnly ? "조건에 맞는 문서가 없습니다(점검 오류가 있는 문서 없음)." : "이 상태의 문서가 없습니다."}</div>}
      {groups.map(({ phase, docs }) => {
        const pcts = docs.flatMap((d) => {
          const pr = progress?.documents.find((x) => x.documentId === d.id);
          return pr && pr.applicable && pr.percent !== null ? [pr.percent] : [];
        });
        const avg = pcts.length ? Math.round(pcts.reduce((a, b) => a + b, 0) / pcts.length) : null;
        return (
          <section key={phase.id} className="doc-phase" aria-label={`${phase.label} 문서`}>
            <h3>
              {phase.label}
              <span className="hint">
                {docs.length}개{avg !== null ? ` · 평균 ${avg}%` : ""}
              </span>
            </h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">문서종류</th>
                    <th scope="col">CSCI/장비</th>
                    <th scope="col">상태</th>
                    <th scope="col">최신 확정</th>
                    <th scope="col">작성 진도</th>
                    <th scope="col">점검</th>
                    <th scope="col"></th>
                  </tr>
                </thead>
                <tbody>
                  {docs.map((d) => (
                    <tr key={d.id}>
                      <td>{d.documentTypeCode}</td>
                      <td>{d.deviceName ?? "전체(공통)"}</td>
                      <td>
                        <StatusBadge status={d.status} />
                      </td>
                      <td className="nowrap">
                        {d.latestVersionNo ?? <span className="hint">-</span>}
                      </td>
                      <td>
                        {(() => {
                          const pr = progress?.documents.find((x) => x.documentId === d.id);
                          if (!pr) return <span className="hint">-</span>;
                          if (!pr.applicable) return <span className="hint">다른 문서에 포함</span>;
                          const c = pr.counts;
                          return (
                            <ProgressBar
                              percent={pr.percent}
                              label={`${d.documentTypeCode}${d.deviceName ? ` ${d.deviceName}` : ""} 작성 진도`}
                              detail={`작성됨 ${c.done}절 · 작성 중 ${c.inProgress}절 · 미작성 ${c.notStarted}절 · 제외 ${c.excluded}절`}
                            />
                          );
                        })()}
                      </td>
                      <td className="nowrap">
                        {(() => {
                          const c = checks?.get(d.id);
                          const failed = syncFailed.has(d.id) && <span className="badge badge-warning">자료 반영 실패</span>;
                          if (!checks) return failed || <span className="hint">…</span>;
                          if (!c || (c.errors === 0 && c.warnings === 0)) return failed || <span className="hint">-</span>;
                          return (
                            <span className="row gap-1 flex-nowrap">
                              {failed}
                              {c.errors > 0 && <span className="badge badge-danger">오류 {c.errors}</span>}
                              {c.warnings > 0 && <span className="badge badge-warning">경고 {c.warnings}</span>}
                            </span>
                          );
                        })()}
                      </td>
                      <td>
                        <div className="row">
                          <OpenLink to={`/projects/${projectId}/documents/${d.id}`}>편집기 열기</OpenLink>
                          {editing && d.deviceId && (
                            <button className="btn btn-ghost text-danger" disabled={busy} onClick={() => onDeleteCsciDocument(d.id)}>
                              삭제
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
      {editing && <AddCsciDocumentForm docTypes={docTypes} devices={devices} busy={busy} onAdd={onAddCsciDocument} />}
    </EditCard>
  );
}
