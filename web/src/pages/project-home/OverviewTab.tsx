import { type ReactNode, useEffect, useState } from "react";
import { api } from "../../api/client";
import type { MilestoneReadiness } from "../../api/traceability-types";
import type { DocumentCheckSummary, ProjectDocument, ProjectProgress } from "../../api/types";
import { StatusBadge } from "../../components/StatusBadge";
import { docLabel, useRequirementSync } from "../../lib/useRequirementSync";

export interface OverviewProps {
  projectId: string;
  documents: ProjectDocument[] | null;
  progress: ProjectProgress | null;
  deviceCount: number;
  requirementCount: number;
  gapCount: number;
  /** 문서 수·구성이 바뀌면 점검을 다시 읽는다 */
  refreshKey: unknown;
  onGoTab: (tab: string) => void;
  /** 문서 탭을 "점검 오류가 있는 문서만"으로 연다 */
  onGoIssues: () => void;
  /** 프로젝트 개요(프로젝트 정보·개념도·용어): 현황 아래에 그린다 */
  children?: ReactNode;
}

const STATUS_ORDER = ["PLANNED", "DRAFTING"] as const;

// 프로젝트 홈 "개요": 시작 안내(처음일 때만), 현황(진도·점검·다음 검토회의), 프로젝트 개요(children).
// 문서별 점검 오류·경고는 문서 탭에서 본다(여기서는 건수만).
export function OverviewTab({ projectId, documents, progress, deviceCount, requirementCount, gapCount, refreshKey, onGoTab, onGoIssues, children }: OverviewProps) {
  const visible = documents?.filter((d) => d.status !== "TAILORED_OUT") ?? [];
  const [checks, setChecks] = useState<DocumentCheckSummary[] | null>(null);
  const [checkError, setCheckError] = useState(false);
  const [milestones, setMilestones] = useState<MilestoneReadiness[] | null>(null);
  const { failures: syncFailures } = useRequirementSync(projectId, refreshKey);

  useEffect(() => {
    let alive = true;
    api
      .get<DocumentCheckSummary[]>(`/projects/${projectId}/checks-summary`)
      .then((r) => {
        if (!alive) return;
        setChecks(r);
        setCheckError(false);
      })
      .catch(() => alive && setCheckError(true));
    api.get<{ milestones: MilestoneReadiness[] }>(`/projects/${projectId}/milestone-readiness`).then((r) => alive && setMilestones(r.milestones)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [projectId, refreshKey]);
  // 다음 검토회의: 일정에 날짜가 있는 회의 가운데 오늘 이후 가장 가까운 것(없으면 날짜가 없는 첫 미비 회의)
  const [today] = useState(() => new Date().toLocaleDateString("sv-SE")); // 이 컴퓨터 시각의 YYYY-MM-DD
  const next = milestones?.filter((m) => m.date && m.date >= today).sort((a, b) => a.date!.localeCompare(b.date!))[0] ?? milestones?.find((m) => m.status === "blocked") ?? null;
  const STATUS_LABEL = { ready: "준비됨", warnings: "확인", blocked: "미비" } as const;

  const byStatus = new Map<string, number>();
  for (const d of visible) byStatus.set(d.status, (byStatus.get(d.status) ?? 0) + 1);
  const issues = (checks ?? []).filter((c) => (c.errors > 0 || c.warnings > 0) && visible.some((d) => d.id === c.documentId));
  const errorDocs = issues.filter((c) => c.errors > 0).length;

  // 문서 작성은 상태가 "계획"에서 벗어난 문서가 하나라도 있으면 시작한 것으로 본다(양식 예시가 자동으로 채워져 진도 %만으로는 알 수 없다).
  const started = visible.some((d) => d.status !== "PLANNED");
  const steps = [
    { done: deviceCount > 0, title: "CSCI/장비와 CSC/CSU 구성 등록", detail: "문서를 CSCI별로 나누고 SDD 목차·식별자를 자동으로 만드는 바탕이 됩니다.", tab: "config", button: "구성·요구사항 탭에서 등록" },
    { done: visible.length > 0, title: "작성할 산출물 선택(테일러링)", detail: "사업에 필요한 문서만 고르고, 제외하는 문서는 사유를 남깁니다.", tab: "docs", button: "문서 탭에서 선택" },
    { done: started, title: "문서 작성", detail: "문서 탭에서 편집기를 열어 절별로 쓰고, 점검을 확인한 뒤 버전을 확정합니다.", tab: "docs", button: "문서 탭 열기" },
  ];
  const showGuide = documents !== null && steps.some((s) => !s.done);

  return (
    <div>
      {showGuide && (
        <section className="card mb-5" aria-labelledby="home-guide">
          <h2 id="home-guide">시작하기</h2>
          <p className="hint mb-3">처음 쓰는 프로젝트라면 아래 순서로 진행하세요. 한 단계가 끝나면 체크 표시가 붙습니다.</p>
          <ol className="start-steps">
            {steps.map((s, i) => (
              <li key={s.title} className={s.done ? "done" : undefined}>
                <span className="start-step-no" aria-hidden="true">{s.done ? "✓" : i + 1}</span>
                <div className="flex-1">
                  <strong>{s.title}</strong>
                  {s.done && <span className="sr-only"> (완료)</span>}
                  <p className="hint mb-0">{s.detail}</p>
                </div>
                {!s.done && (
                  <button type="button" className="btn btn-tertiary" onClick={() => onGoTab(s.tab)}>
                    {s.button}
                  </button>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}

      <section className="card mb-5" aria-labelledby="home-summary">
        <h2 id="home-summary">현황</h2>
        <dl className="summary-grid">
          <div>
            <dt>작성 진도(평균)</dt>
            <dd>{progress ? `${progress.percent}%` : "…"}</dd>
          </div>
          <div>
            <dt>작성 대상 문서</dt>
            <dd>{progress ? `${progress.documentCount}개` : "…"}</dd>
          </div>
          <div>
            <dt>확정한 문서</dt>
            <dd>{progress ? `${progress.confirmedCount}개` : "…"}</dd>
          </div>
          <div>
            <dt>점검 오류 문서</dt>
            <dd>
              {checkError ? (
                "-"
              ) : checks === null ? (
                "…"
              ) : (
                <button type="button" className="btn btn-ghost" onClick={onGoIssues} aria-label={`점검 오류 문서 ${errorDocs}개, 경고만 ${issues.length - errorDocs}개 — 문서 탭에서 보기`}>
                  {errorDocs}개{issues.length > errorDocs ? ` · 경고만 ${issues.length - errorDocs}` : ""}
                </button>
              )}
            </dd>
          </div>
          <div>
            <dt>다음 검토회의</dt>
            <dd>
              {milestones === null ? "…" : next ? (
                <button type="button" className="btn btn-ghost" onClick={() => onGoTab("schedule")}>
                  {next.code}
                  {next.date ? ` ${next.date.slice(5).replace("-", ".")}` : ""} · {STATUS_LABEL[next.status]}
                </button>
              ) : (
                "-"
              )}
            </dd>
          </div>
          {syncFailures.length > 0 && (
            <div>
              <dt>자료 반영 실패</dt>
              <dd>
                <button type="button" className="btn btn-ghost text-danger" onClick={() => onGoTab("docs")} aria-label={`요구사항 자료를 반영하지 못한 문서 ${syncFailures.length}개(${syncFailures.map((f) => docLabel(f, documents)).join(", ")}) — 문서 탭에서 다시 반영`}>
                  {syncFailures.length}개 문서
                </button>
              </dd>
            </div>
          )}
          <div>
            <dt>요구사항 · 추적 갭</dt>
            <dd>
              {requirementCount}건 · {gapCount}
            </dd>
          </div>
        </dl>
        {visible.length > 0 && (
          <div className="row mt-3" aria-label="문서 상태별 개수">
            {STATUS_ORDER.filter((s) => byStatus.has(s)).map((s) => (
              <span key={s} className="row gap-2">
                <StatusBadge status={s} /> {byStatus.get(s)}개
              </span>
            ))}
            <button type="button" className="btn btn-ghost ml-auto" onClick={() => onGoTab("docs")}>
              문서 목록 보기
            </button>
          </div>
        )}
      </section>

      {children && (
        <section className="mb-5" aria-label="프로젝트 개요">
          {children}
        </section>
      )}

    </div>
  );
}
