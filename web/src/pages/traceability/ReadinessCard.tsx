import { useState } from "react";
import type { MilestoneReadiness } from "../../api/traceability-types";

// 마일스톤(검토회의)별 준비도: SRR·SFR·SSR·PDR·CDR·TRR에서 확인하는 자료가 갖추어졌는지.
// 항목과 근거는 서버(services/milestoneReadiness.ts)가 매뉴얼의 단계별 "산출물 검토시 고려할 사항"에서 정한다.
const STATUS = {
  ready: { label: "준비됨", badge: "badge-success" },
  warnings: { label: "확인 필요", badge: "badge-warning" },
  blocked: { label: "미비", badge: "badge-danger" },
} as const;

export function ReadinessCard({ milestones, onOpen }: {
  milestones: MilestoneReadiness[];
  /** 항목(요구사항·시험 식별자)의 명세 창을 연다. 열 수 없는 항목(CSCI·CSC 이름 등)이면 undefined를 돌려준다(편집 권한이 없으면 prop 없음) */
  onOpen?: (id: string) => (() => void) | undefined;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  if (milestones.length === 0) return null;
  const current = milestones.find((m) => m.code === selected) ?? milestones.find((m) => m.status === "blocked") ?? milestones[0];

  return (
    <section className="card mb-5" aria-labelledby="readiness-title">
      <h2 id="readiness-title">마일스톤 준비도</h2>
      <p className="hint">검토회의마다 요구사항·설계·시험 자료가 회의에서 확인하는 것을 갖추었는지 봅니다. 항목은 「무기체계 소프트웨어 개발 및 관리 매뉴얼」의 단계별 산출물 검토 사항 가운데 자료로 판단할 수 있는 것입니다. 회의 날짜는 일정의 마일스톤 이름(예: "PDR")에서 읽습니다.</p>
      <div className="row gap-2 mb-4" role="group" aria-label="검토회의">
        {milestones.map((m) => (
          <button key={m.code} type="button" className={m.code === current.code ? "btn btn-primary" : "btn btn-secondary"} aria-pressed={m.code === current.code} onClick={() => setSelected(m.code)}>
            {m.code} <span className={`badge ${STATUS[m.status].badge} ml-1`}>{STATUS[m.status].label}</span>
          </button>
        ))}
      </div>
      <h3>
        {current.code} {current.name} · {current.docs.join(", ")}
        {current.date && <span className="hint"> · {current.date}</span>}
      </h3>
      {current.findings.length === 0 ? (
        <p role="status">이 회의에서 확인하는 자료가 모두 갖추어졌습니다.</p>
      ) : (
        <ul className="stack gap-3">
          {current.findings.map((f) => (
            <li key={f.code}>
              <span className={`badge ${f.severity === "error" ? "badge-danger" : "badge-warning"}`}>{f.severity === "error" ? "미비" : "확인"}</span> <strong>{f.message}</strong>
              {f.count > 0 && f.items[0] !== "-" && <span> ({f.count}건)</span>}
              <span className="hint block">근거: {f.basis}</span>
              {f.items[0] !== "-" && (
                <div className="row gap-1">
                  {f.items.map((id) => {
                    const open = onOpen?.(id);
                    return open ? (
                      <button key={id} type="button" className="btn btn-ghost" onClick={open}>
                        {id}
                      </button>
                    ) : (
                      <span key={id}>{id}</span>
                    );
                  })}
                  {f.count > f.items.length && <span className="hint">외 {f.count - f.items.length}건</span>}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
