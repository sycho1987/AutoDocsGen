import { useEffect, useState } from "react";
import { api } from "../../api/client";
import type { DocumentCheckSummary, ProjectDocument, ProjectProgress } from "../../api/types";
import { OpenLink } from "../../components/EditCard";
import { StatusBadge } from "../../components/StatusBadge";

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
}

// 개요에는 오류가 많은 순으로 먼저 이만큼만 보여 주고, 나머지는 펼친다.
const ISSUE_LIMIT = 8;
const STATUS_ORDER = ["PLANNED", "DRAFTING", "REVIEW", "APPROVED", "BASELINED"] as const;

// 프로젝트 홈 "개요": 시작 안내(처음일 때만), 진도·상태 요약, 점검 오류·경고가 있는 문서.
export function OverviewTab({ projectId, documents, progress, deviceCount, requirementCount, gapCount, refreshKey, onGoTab }: OverviewProps) {
  const visible = documents?.filter((d) => d.status !== "TAILORED_OUT") ?? [];
  const [checks, setChecks] = useState<DocumentCheckSummary[] | null>(null);
  const [checkError, setCheckError] = useState(false);
  const [showAll, setShowAll] = useState(false);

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
    return () => {
      alive = false;
    };
  }, [projectId, refreshKey]);

  const byStatus = new Map<string, number>();
  for (const d of visible) byStatus.set(d.status, (byStatus.get(d.status) ?? 0) + 1);
  const issues = (checks ?? [])
    .filter((c) => c.errors > 0 || c.warnings > 0)
    .map((c) => ({ ...c, doc: visible.find((d) => d.id === c.documentId) }))
    .filter((c) => c.doc)
    .sort((a, b) => b.errors - a.errors || b.warnings - a.warnings);

  // 문서 작성은 상태가 "계획"에서 벗어난 문서가 하나라도 있으면 시작한 것으로 본다(양식 예시가 자동으로 채워져 진도 %만으로는 알 수 없다).
  const started = visible.some((d) => d.status !== "PLANNED");
  const steps = [
    { done: deviceCount > 0, title: "CSCI/장비와 CSC/CSU 구성 등록", detail: "문서를 CSCI별로 나누고 SDD 목차·식별자를 자동으로 만드는 바탕이 됩니다.", tab: "config", button: "구성 탭에서 등록" },
    { done: visible.length > 0, title: "작성할 산출물 선택(테일러링)", detail: "사업에 필요한 문서만 고르고, 제외하는 문서는 사유를 남깁니다.", tab: "docs", button: "문서 탭에서 선택" },
    { done: started, title: "문서 작성", detail: "문서 탭에서 편집기를 열어 절별로 쓰고, 점검과 버전 확정으로 검토·승인으로 넘깁니다.", tab: "docs", button: "문서 탭 열기" },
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
        <h2 id="home-summary">진도와 상태</h2>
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
            <dt>승인 완료</dt>
            <dd>{progress ? `${progress.approvedCount}개` : "…"}</dd>
          </div>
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

      <section className="card mb-5" aria-labelledby="home-issues">
        <h2 id="home-issues">점검 오류·경고가 있는 문서</h2>
        <p className="hint mb-3">작성 규칙 점검(현재 편집 중인 내용 기준)에서 오류나 경고가 나온 문서입니다. 오류가 있으면 승인이 막힙니다.</p>
        {checkError && <p role="alert" className="banner banner-danger">점검 결과를 불러오지 못했습니다.</p>}
        {!checkError && checks === null && <p role="status">점검 중...</p>}
        {!checkError && checks !== null && issues.length === 0 && <div className="empty-state">오류·경고가 있는 문서가 없습니다.</div>}
        {issues.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">문서</th>
                  <th scope="col">상태</th>
                  <th scope="col">오류</th>
                  <th scope="col">경고</th>
                  <th scope="col"></th>
                </tr>
              </thead>
              <tbody>
                {(showAll ? issues : issues.slice(0, ISSUE_LIMIT)).map((c) => (
                  <tr key={c.documentId}>
                    <td>
                      {c.doc!.documentTypeCode}
                      {c.doc!.deviceName ? ` · ${c.doc!.deviceName}` : ""}
                    </td>
                    <td>
                      <StatusBadge status={c.doc!.status} />
                    </td>
                    <td>{c.errors > 0 ? <span className="badge badge-danger">{c.errors}</span> : "-"}</td>
                    <td>{c.warnings > 0 ? <span className="badge badge-warning">{c.warnings}</span> : "-"}</td>
                    <td>
                      <OpenLink to={`/projects/${projectId}/documents/${c.documentId}`}>편집기 열기</OpenLink>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {issues.length > ISSUE_LIMIT && (
          <button type="button" className="btn btn-ghost mt-3" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
            {showAll ? "접기" : `나머지 ${issues.length - ISSUE_LIMIT}개 문서 보기`}
          </button>
        )}
      </section>
    </div>
  );
}
