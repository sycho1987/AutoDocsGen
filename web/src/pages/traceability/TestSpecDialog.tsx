import { testDocsLabel } from "../../lib/programType";
import { useState } from "react";
import { api } from "../../api/client";
import { type RequirementItem, type RequirementMeta, requirementName, type SpecStep, type StepResult, stepNumbers, type TestCase, type TraceLink } from "../../api/traceability-types";
import { Modal } from "../../components/Modal";
import { TestDraftAi } from "./TestDraftAi";

// 시험 케이스 한 건의 시험 명세(STD 7장의 아홉 단락). 표의 행(구분)은 양식에 정해져 있어 값만 채운다.
// 저장하면 STD 4.2 시험 목록, 7.n 절, 9장 추적성 표에 반영된다.
const panelStyle = { width: "min(104rem, 100%)", height: "auto", maxHeight: "92vh", overflowY: "auto" } as const;
const EMPTY_STEP: SpecStep = { branch: false, procedure: "", expected: "", result: "", note: "" };

export function TestSpecDialog({ projectId, manualVersion, item, meta, requirements, links, busy, run, onClose }: {
  manualVersion?: string;
  projectId: string;
  item: TestCase;
  meta: RequirementMeta | null;
  requirements: RequirementItem[];
  links: TraceLink[];
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
  onClose: () => void;
}) {
  const [form, setForm] = useState({
    description: item.description ?? "",
    purpose: item.purpose ?? "",
    assumptions: item.assumptions ?? "",
    problems: item.problems ?? "",
    testDate: item.testDate ?? "",
    testPlace: item.testPlace ?? "",
    tester: item.tester ?? "",
    witness: item.witness ?? "",
    resultSummary: item.resultSummary ?? "",
  });
  const [spec, setSpec] = useState(item.spec);
  const [linkTo, setLinkTo] = useState("");
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const rows = meta?.testSpecRows;
  const linkedIds = [...new Set(links.filter((l) => l.testId === item.id).map((l) => l.requirementId))];
  const linked = linkedIds.map((id) => requirements.find((r) => r.id === id)).filter((r): r is RequirementItem => !!r);
  const numbers = stepNumbers(spec.steps);
  const reliability = item.category === "SQR";

  const setPair = (key: "preconditions" | "inputs", i: number, field: "condition" | "content", v: string) =>
    setSpec((s) => ({ ...s, [key]: s[key].map((p, n) => (n === i ? { ...p, [field]: v } : p)) }));
  const setCell = (key: "expected" | "criteria", i: number, v: string) => setSpec((s) => ({ ...s, [key]: s[key].map((c, n) => (n === i ? v : c)) }));
  const setStep = (i: number, patch: Partial<SpecStep>) => setSpec((s) => ({ ...s, steps: s.steps.map((st, n) => (n === i ? { ...st, ...patch } : st)) }));
  const moveStep = (i: number, by: -1 | 1) =>
    setSpec((s) => {
      const steps = [...s.steps];
      const j = i + by;
      if (j < 0 || j >= steps.length) return s;
      [steps[i], steps[j]] = [steps[j], steps[i]];
      return { ...s, steps };
    });

  function pairTable(title: string, key: "preconditions" | "inputs", labels: string[]) {
    return (
      <section className="stack" aria-label={title}>
        <h3>{title}</h3>
        <div className="table-wrap dialog-table">
          <table>
            <thead>
              <tr>
                <th scope="col">구분</th>
                <th scope="col">조건</th>
                <th scope="col">내용</th>
              </tr>
            </thead>
            <tbody>
              {labels.map((label, i) => (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  <td>
                    <input className="input" aria-label={`${label} 조건`} maxLength={2000} value={spec[key][i]?.condition ?? ""} onChange={(e) => setPair(key, i, "condition", e.target.value)} />
                  </td>
                  <td>
                    <input className="input" aria-label={`${label} 내용`} maxLength={2000} value={spec[key][i]?.content ?? ""} onChange={(e) => setPair(key, i, "content", e.target.value)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    );
  }
  function cellTable(title: string, key: "expected" | "criteria", labels: string[], column: string) {
    return (
      <section className="stack" aria-label={title}>
        <h3>{title}</h3>
        <div className="table-wrap dialog-table">
          <table>
            <thead>
              <tr>
                <th scope="col">구분</th>
                <th scope="col">{column}</th>
              </tr>
            </thead>
            <tbody>
              {labels.map((label, i) => (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  <td>
                    <input className="input" aria-label={`${label} ${column}`} maxLength={2000} value={spec[key][i] ?? ""} onChange={(e) => setCell(key, i, e.target.value)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    );
  }

  return (
    <Modal title={`시험 명세 — ${item.id}`} onClose={onClose} panelStyle={panelStyle}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            const text = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v.trim() || null]));
            await api.patch(`/projects/${projectId}/test-cases/${encodeURIComponent(item.id)}`, { ...text, spec });
            onClose();
          });
        }}
      >
        <p className="hint">
          저장하면 {testDocsLabel(manualVersion)}에 자동으로 반영됩니다. 비워 둔 칸은 문서에 "추후결정"으로 나옵니다.
          {reliability && " 신뢰성 시험(기능구분 SQR)은 양식의 구성이 달라 7장의 절은 만들지 않고 목록과 추적성 표에만 들어갑니다."}
        </p>
        <div className="field">
          <label htmlFor="test-spec-name">시험명</label>
          <input id="test-spec-name" className="input" maxLength={300} value={form.description} onChange={(e) => set({ description: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor="test-spec-purpose">개요 및 목적</label>
          <textarea id="test-spec-purpose" className="textarea" maxLength={20000} value={form.purpose} onChange={(e) => set({ purpose: e.target.value })} />
        </div>

        <section className="stack" aria-label="요구사항">
          <h3>요구사항</h3>
          {linked.length === 0 ? (
            <p className="hint">연결된 요구사항이 없습니다. 아래에서 이 시험이 확인하는 요구사항을 연결하세요.</p>
          ) : (
            <ul>
              {linked.map((r) => (
                <li key={r.id}>
                  <strong>{r.id}</strong> {requirementName(r)}
                </li>
              ))}
            </ul>
          )}
          <div className="row">
            <select className="select flex-1" aria-label="연결할 요구사항" value={linkTo} onChange={(e) => setLinkTo(e.target.value)}>
              <option value="">요구사항 선택</option>
              {requirements
                .filter((r) => !linkedIds.includes(r.id))
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.id} {requirementName(r)}
                  </option>
                ))}
            </select>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy || !linkTo}
              onClick={() =>
                run(async () => {
                  await api.post(`/traceability-links`, { requirementId: linkTo, testId: item.id });
                  setLinkTo("");
                })
              }
            >
              요구사항 연결
            </button>
          </div>
          <span className="hint">연결을 고치거나 끊는 것은 추적 연결 창에서 합니다.</span>
        </section>

        <TestDraftAi
          projectId={projectId}
          testId={item.id}
          description={form.description}
          purpose={form.purpose}
          linked={linked.length}
          hasSteps={spec.steps.some((s) => s.procedure.trim() || s.expected.trim())}
          onFill={(d) => {
            if (!form.purpose.trim()) set({ purpose: d.purpose });
            setSpec((s) => {
              const pairs = (key: "preconditions" | "inputs") =>
                s[key].map((p, i) => {
                  const v = d[key].find((x) => x.row === i);
                  return v && !p.condition.trim() && !p.content.trim() ? { condition: v.condition, content: v.content } : p;
                });
              const cells = (key: "expected" | "criteria") => s[key].map((c, i) => (c.trim() ? c : d[key].find((x) => x.row === i)?.content ?? c));
              return {
                ...s,
                preconditions: pairs("preconditions"),
                inputs: pairs("inputs"),
                expected: cells("expected"),
                criteria: cells("criteria"),
                steps: s.steps.some((x) => x.procedure.trim() || x.expected.trim()) ? s.steps : d.steps.map((x) => ({ ...EMPTY_STEP, ...x })),
              };
            });
          }}
        />

        {rows && pairTable("선행 조건", "preconditions", rows.preconditions)}
        {rows && pairTable("시험 입력자료", "inputs", rows.inputs)}
        {rows && cellTable("시험 예상 결과", "expected", rows.expected, "예상 결과")}
        {rows && cellTable("결과 평가를 위한 기준", "criteria", rows.criteria, "기준내용")}

        <section className="stack" aria-label="시험 절차">
          <h3>시험 절차와 결과</h3>
          <p className="hint">순번은 자동으로 붙습니다. <strong>가지</strong>를 켜면 앞 단계의 다른 경우(예: 4-1)가 됩니다. 시험을 수행한 뒤 단계마다 결과를 고르면 시험 상태가 정해집니다.</p>
          <div className="table-wrap dialog-table">
            <table>
              <thead>
                <tr>
                  <th scope="col">순번</th>
                  <th scope="col">가지</th>
                  <th scope="col">시험절차</th>
                  <th scope="col">예상결과</th>
                  <th scope="col">결과</th>
                  <th scope="col">비고</th>
                  <th scope="col"></th>
                </tr>
              </thead>
              <tbody>
                {spec.steps.map((st, i) => (
                  <tr key={i}>
                    <td>{numbers[i]}</td>
                    <td>
                      <input type="checkbox" aria-label={`${numbers[i]}단계 가지 단계`} checked={st.branch} onChange={(e) => setStep(i, { branch: e.target.checked })} />
                    </td>
                    <td>
                      <input className="input" aria-label={`${numbers[i]}단계 시험절차`} maxLength={2000} value={st.procedure} onChange={(e) => setStep(i, { procedure: e.target.value })} />
                    </td>
                    <td>
                      <input className="input" aria-label={`${numbers[i]}단계 예상결과`} maxLength={2000} value={st.expected} onChange={(e) => setStep(i, { expected: e.target.value })} />
                    </td>
                    <td>
                      <select className="select" aria-label={`${numbers[i]}단계 결과`} value={st.result} onChange={(e) => setStep(i, { result: e.target.value as StepResult })}>
                        <option value="">시험 전</option>
                        <option value="PASS">양호</option>
                        <option value="FAIL">불량</option>
                      </select>
                    </td>
                    <td>
                      <input className="input" aria-label={`${numbers[i]}단계 비고`} maxLength={2000} value={st.note} onChange={(e) => setStep(i, { note: e.target.value })} />
                    </td>
                    <td>
                      <div className="row gap-1">
                        <button type="button" className="btn btn-ghost" aria-label={`${numbers[i]}단계 위로`} disabled={i === 0} onClick={() => moveStep(i, -1)}>
                          위로
                        </button>
                        <button type="button" className="btn btn-ghost" aria-label={`${numbers[i]}단계 아래로`} disabled={i === spec.steps.length - 1} onClick={() => moveStep(i, 1)}>
                          아래로
                        </button>
                        <button type="button" className="btn btn-ghost text-danger" aria-label={`${numbers[i]}단계 삭제`} onClick={() => setSpec((s) => ({ ...s, steps: s.steps.filter((_, n) => n !== i) }))}>
                          삭제
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {spec.steps.length === 0 && <div className="empty-state">등록된 절차가 없습니다.</div>}
          </div>
          <div className="row">
            <button type="button" className="btn btn-secondary" onClick={() => setSpec((s) => ({ ...s, steps: [...s.steps, { ...EMPTY_STEP }] }))}>
              + 단계 추가
            </button>
            <button type="button" className="btn btn-tertiary" disabled={spec.steps.length === 0} onClick={() => setSpec((s) => ({ ...s, steps: [...s.steps, { ...EMPTY_STEP, branch: true }] }))}>
              + 가지 단계 추가
            </button>
          </div>
          <div className="field">
            <label htmlFor="test-spec-halt">프로그램 정지나 결함발생 시 취해야 할 행동</label>
            <textarea id="test-spec-halt" className="textarea" maxLength={4000} aria-describedby="test-spec-halt-hint" value={spec.haltActions} onChange={(e) => setSpec((s) => ({ ...s, haltActions: e.target.value }))} />
            <span id="test-spec-halt-hint" className="hint">
              한 줄에 한 항목씩 적습니다. 문서에는 번호가 붙습니다.
            </span>
          </div>
        </section>

        <div className="field">
          <label htmlFor="test-spec-assume">가정 및 제약사항</label>
          <textarea id="test-spec-assume" className="textarea" maxLength={20000} value={form.assumptions} onChange={(e) => set({ assumptions: e.target.value })} />
        </div>

        <section className="stack" aria-label="시험결과">
          <h3>시험결과</h3>
          <div className="row items-start">
            <div className="field flex-1">
              <label htmlFor="test-spec-date">시험일시</label>
              <input id="test-spec-date" className="input" maxLength={300} value={form.testDate} onChange={(e) => set({ testDate: e.target.value })} />
            </div>
            <div className="field flex-1">
              <label htmlFor="test-spec-place">시험장소</label>
              <input id="test-spec-place" className="input" maxLength={300} value={form.testPlace} onChange={(e) => set({ testPlace: e.target.value })} />
            </div>
            <div className="field flex-1">
              <label htmlFor="test-spec-tester">시험수행자</label>
              <input id="test-spec-tester" className="input" maxLength={300} value={form.tester} onChange={(e) => set({ tester: e.target.value })} />
            </div>
            <div className="field flex-1">
              <label htmlFor="test-spec-witness">시험입회자</label>
              <input id="test-spec-witness" className="input" maxLength={300} value={form.witness} onChange={(e) => set({ witness: e.target.value })} />
            </div>
          </div>
          <div className="field">
            <label htmlFor="test-spec-summary">시험결과 요약</label>
            <textarea id="test-spec-summary" className="textarea" maxLength={20000} value={form.resultSummary} onChange={(e) => set({ resultSummary: e.target.value })} />
          </div>
        </section>
        <div className="field">
          <label htmlFor="test-spec-problems">직면한 문제점</label>
          <textarea id="test-spec-problems" className="textarea" maxLength={20000} value={form.problems} onChange={(e) => set({ problems: e.target.value })} />
        </div>

        <div className="row justify-end">
          <button type="button" className="btn btn-tertiary" onClick={onClose}>
            취소
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            저장
          </button>
        </div>
      </form>
    </Modal>
  );
}
