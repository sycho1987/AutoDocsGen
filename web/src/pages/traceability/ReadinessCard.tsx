import { useState } from "react";
import { downloadFile } from "../../api/client";
import type { MilestoneReadiness } from "../../api/traceability-types";
import { AiFeature, AiProgress } from "../../components/AiFeature";
import { useAiRequest } from "../../lib/useAi";

// 검토회의(SRR·SFR·SSR·PDR·CDR·TRR)별 준비도를 한 줄로 보여 주고, 회의를 누르면 확인 항목을 펼친다.
// 항목과 근거는 서버(services/milestoneReadiness.ts)가 매뉴얼의 단계별 "산출물 검토시 고려할 사항"에서 정한다.
const STATUS = {
  ready: { label: "준비됨", badge: "badge-success" },
  warnings: { label: "확인", badge: "badge-warning" },
  blocked: { label: "미비", badge: "badge-danger" },
} as const;

export function ReadinessCard({ milestones, onOpen, projectId }: {
  milestones: MilestoneReadiness[];
  /** 주면 펼친 회의에 "발표자료 초안(PPTX)" 내려받기를 보인다(읽기 권한) */
  projectId?: string;
  /** 항목(요구사항·시험 식별자)의 명세 창을 연다. 열 수 없는 항목(CSCI·CSC 이름 등)이면 undefined를 돌려준다(편집 권한이 없으면 prop 없음) */
  onOpen?: (id: string) => (() => void) | undefined;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  if (milestones.length === 0) return null;
  const current = milestones.find((m) => m.code === selected) ?? null;

  return (
    <section className="card mb-0" aria-labelledby="readiness-title">
      <div className="row items-center gap-3">
        <h2 id="readiness-title" className="mb-0">
          검토회의 준비도
        </h2>
        <div className="row gap-2" role="group" aria-label="검토회의">
          {milestones.map((m) => {
            const count = m.findings.filter((f) => f.severity === "error").length;
            return (
              <button key={m.code} type="button" className={m.code === selected ? "btn btn-primary" : "btn btn-secondary"} aria-pressed={m.code === selected} aria-expanded={m.code === selected} onClick={() => setSelected(m.code === selected ? null : m.code)}>
                {m.code}
                <span className={`badge ${STATUS[m.status].badge} ml-1`}>
                  {STATUS[m.status].label}
                  {count > 0 && ` ${count}`}
                </span>
                {m.date && <span className="hint ml-1">{m.date}</span>}
              </button>
            );
          })}
        </div>
      </div>
      {!current ? (
        <p className="hint mt-2 mb-0">회의를 누르면 그 회의에서 확인하는 항목과 「무기체계 소프트웨어 개발 및 관리 매뉴얼」의 근거가 보입니다. 날짜는 일정의 마일스톤 이름(예: "PDR")에서 읽습니다.</p>
      ) : (
        <div className="mt-3">
          <h3>
            {current.code} {current.name} · {current.docs.join(", ")}
            {current.date && <span className="hint"> · {current.date}</span>}
          </h3>
          {projectId && <DeckDownload key={current.code} projectId={projectId} code={current.code} name={current.name} />}
          {projectId && <ReviewQuestions key={`ai-${current.code}`} projectId={projectId} code={current.code} />}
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
        </div>
      )}
    </section>
  );
}

/** 검토회의 발표자료 초안(.pptx): 표지·검토 대상 산출물·준비도 점검·회의별 핵심 자료(·문서 내용 요약). */
function DeckDownload({ projectId, code, name }: { projectId: string; code: string; name: string }) {
  const [theme, setTheme] = useState("midnight");
  const [withDocs, setWithDocs] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="sunken p-3 mb-3">
      <div className="row items-center gap-3">
        <strong>{code} 발표자료 초안</strong>
        <select className="select w-auto" aria-label={`${code} 발표자료 테마`} value={theme} onChange={(e) => setTheme(e.target.value)}>
          <option value="midnight">미드나이트 (어두운 표지)</option>
          <option value="light">라이트 (밝고 단순)</option>
        </select>
        <label className="row gap-1 nowrap">
          <input type="checkbox" checked={withDocs} onChange={(e) => setWithDocs(e.target.checked)} />
          검토 대상 문서 내용 요약 포함
        </label>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await downloadFile(`/projects/${projectId}/milestones/${encodeURIComponent(code)}/slides?theme=${encodeURIComponent(theme)}${withDocs ? "&documents=true" : ""}`, `${code}_발표자료_초안.pptx`);
            } catch (err) {
              setError(err instanceof Error ? err.message : "발표자료를 만들지 못했습니다.");
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "만드는 중..." : "발표자료(PPTX) 내려받기"}
        </button>
      </div>
      <p className="hint mb-0 mt-2">{name}에 쓸 초안입니다: 표지, 검토 대상 산출물(상태·진도·점검), 아래 준비도 점검, 회의별 핵심 자료 표를 지금 작성 중인 내용으로 만듭니다. PowerPoint에서 다듬어 쓰세요.</p>
      {error && (
        <p role="alert" className="text-danger mb-0 mt-2">
          {error}
        </p>
      )}
    </div>
  );
}

/** 검토회의 예상 질문과 발표 요약(AI, 선택 기능). 저장하지 않으므로 필요한 것은 복사해 쓴다. */
function ReviewQuestions({ projectId, code }: { projectId: string; code: string }) {
  const ai = useAiRequest<{ model: string; summary: string[]; questions: { question: string; about: string; prepare: string }[] }>();
  return (
    <div className="mb-3">
      <AiFeature feature="review-questions" label="AI 예상 질문·발표 요약" sends="이 회의의 준비도와 요구사항·시험의 글">
        <div>
          <button type="button" className="btn btn-tertiary" disabled={ai.running} onClick={() => void ai.request(`/projects/${projectId}/milestones/${encodeURIComponent(code)}/ai-questions`)}>
            {code} 예상 질문 만들기
          </button>
        </div>
        <AiProgress {...ai} />
        {ai.result && (
          <div className="ai-draft stack">
            {ai.result.summary.length > 0 && (
              <div>
                <strong>발표 요약</strong>
                <ul>
                  {ai.result.summary.map((s, n) => (
                    <li key={n}>{s}</li>
                  ))}
                </ul>
              </div>
            )}
            <div>
              <strong>예상 질문</strong>
              {ai.result.questions.length === 0 ? (
                <p>만든 질문이 없습니다.</p>
              ) : (
                <ol aria-label="AI 예상 질문">
                  {ai.result.questions.map((q, n) => (
                    <li key={n}>
                      {q.question}
                      <span className="hint block">
                        근거: {q.about} · 준비: {q.prepare}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
            <span className="hint">{ai.result.model} · 저장하지 않습니다. 필요한 것은 복사해 쓰세요.</span>
          </div>
        )}
      </AiFeature>
    </div>
  );
}
