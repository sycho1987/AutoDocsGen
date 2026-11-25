import { useEffect, useId, useState, type FormEvent } from "react";
import { api } from "../../api/client";
import type { BaselineType, ChangeImpactAnalysis, ChangeRequest, ChangeRequestDetail, ConfigBaseline, ControlLevel, CrControlClass, ProjectDocument } from "../../api/types";
import { Modal } from "../../components/Modal";
import { BASELINE_LABEL, CONTROL_CLASS_LABEL, CR_STATUS, IMPACT_FIELDS, PRIORITY_LABEL } from "../../lib/configManagement";

// 프로젝트 홈 "형상" 탭: 형상 기준선(기록)과 변경요청(요청 → 사전검토 → 승인·조건부·기각 → 반영).
// 규칙은 서버 services/configBaselines.ts, services/changeRequests.ts. 엄격 프로젝트는 기준선에 든 문서의 새 버전에 승인된 변경요청이 필요하다.
type Can = (c: "APPROVE" | "CR_CREATE" | "CR_DECIDE" | "EDIT") => boolean;

const docLabel = (d: { documentTypeCode: string; deviceName: string | null }) => (d.deviceName ? `${d.documentTypeCode}(${d.deviceName})` : d.documentTypeCode);
const day = (s: string | null) => (s ? s.slice(0, 10) : "");

export function ConfigManagementTab({ projectId, controlLevel, documents, can, onError, onChanged }: {
  projectId: string;
  controlLevel: ControlLevel;
  documents: ProjectDocument[];
  can: Can;
  onError: (err: unknown) => void;
  /** 기준선을 설정하면 문서 상태(기준선)가 바뀌므로 홈을 다시 읽는다 */
  onChanged: () => void;
}) {
  return (
    <div className="stack">
      <p className="hint mb-0">
        {controlLevel === "STRICT"
          ? "엄격 프로젝트: 형상 기준선에 든 문서의 새 버전은 그 문서를 대상으로 하는 승인된 변경요청을 근거로 들어야 확정됩니다."
          : "유연 프로젝트: 기준선과 변경요청은 기록용이며, 기준선에 든 문서도 변경요청 없이 새 버전을 확정할 수 있습니다."}
      </p>
      <BaselinesCard projectId={projectId} canSet={can("APPROVE")} onError={onError} onChanged={onChanged} />
      <ChangeRequestsCard projectId={projectId} documents={documents} can={can} onError={onError} />
    </div>
  );
}

function BaselinesCard({ projectId, canSet, onError, onChanged }: { projectId: string; canSet: boolean; onError: (err: unknown) => void; onChanged: () => void }) {
  const uid = useId();
  const [baselines, setBaselines] = useState<ConfigBaseline[] | null>(null);
  const [type, setType] = useState<BaselineType>("DEVELOPMENT");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const load = () => api.get<ConfigBaseline[]>(`/projects/${projectId}/baselines`).then(setBaselines).catch(onError);
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  async function setBaseline(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post(`/projects/${projectId}/baselines`, { baselineType: type, note: note || undefined });
      setNote("");
      await load();
      onChanged();
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card mb-0" aria-labelledby={`${uid}-title`}>
      <h2 id={`${uid}-title`}>형상 기준선</h2>
      <p className="hint">
        종류를 고르면 매뉴얼이 정한 문서(CSCI별 문서 포함, 테일러링으로 뺀 문서 제외)의 최신 승인 버전을 묶습니다. 기준선은 기록이라 고치거나 지우지 않고, 다시
        설정하면 다음 차수로 남습니다.
      </p>
      <form className="row items-end gap-2 mb-3" onSubmit={setBaseline}>
        <div className="field">
          <label htmlFor={`${uid}-type`}>종류</label>
          <select id={`${uid}-type`} className="select" value={type} onChange={(e) => setType(e.target.value as BaselineType)}>
            {(Object.keys(BASELINE_LABEL) as BaselineType[]).map((t) => (
              <option key={t} value={t}>
                {BASELINE_LABEL[t].name} ({BASELINE_LABEL[t].docs}, {BASELINE_LABEL[t].when})
              </option>
            ))}
          </select>
        </div>
        <div className="field flex-1">
          <label htmlFor={`${uid}-note`}>메모</label>
          <input id={`${uid}-note`} className="input" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <button type="submit" className="btn btn-primary" disabled={busy || !canSet} title={canSet ? undefined : "기준선 설정은 승인자·관리자만 할 수 있습니다"}>
          기준선 설정
        </button>
      </form>
      {baselines && baselines.length === 0 && <p className="hint mb-0">설정한 기준선이 없습니다.</p>}
      {baselines && baselines.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">기준선</th>
                <th scope="col">검토회의</th>
                <th scope="col">문서 · 버전</th>
                <th scope="col">설정일 · 설정자</th>
                <th scope="col">메모</th>
              </tr>
            </thead>
            <tbody>
              {baselines.map((b) => (
                <tr key={b.id}>
                  <td>
                    {BASELINE_LABEL[b.baselineType].name} {b.seq}차
                  </td>
                  <td>{b.milestone ?? "-"}</td>
                  <td>{b.documents.map((d) => `${docLabel(d)} ${d.versionNo}`).join(", ")}</td>
                  <td>
                    {day(b.createdAt)} {b.createdByName ?? ""}
                  </td>
                  <td>{b.note ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function ChangeRequestsCard({ projectId, documents, can, onError }: { projectId: string; documents: ProjectDocument[]; can: Can; onError: (err: unknown) => void }) {
  const uid = useId();
  const [list, setList] = useState<ChangeRequest[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const load = () => api.get<ChangeRequest[]>(`/projects/${projectId}/change-requests`).then(setList).catch(onError);
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  return (
    <section className="card mb-0" aria-labelledby={`${uid}-title`}>
      <div className="row items-center justify-between">
        <h2 id={`${uid}-title`} className="mb-0">
          변경요청
        </h2>
        <button type="button" className="btn btn-secondary" disabled={!can("CR_CREATE")} title={can("CR_CREATE") ? undefined : "변경요청은 작성자·요청자·관리자만 등록할 수 있습니다"} onClick={() => setCreating(true)}>
          + 변경요청
        </button>
      </div>
      <p className="hint">
        요청 → 사전검토(보완 요구 시 요청으로) → 승인·조건부 승인·기각 → 반영. 반영은 변경사항 세부내역의 대상 문서가 모두 이 변경요청을 근거로 새 버전을 확정하면 자동으로
        바뀝니다.
      </p>
      {list && list.length === 0 && <p className="hint mb-0">등록된 변경요청이 없습니다.</p>}
      {list && list.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">요청번호</th>
                <th scope="col">제목</th>
                <th scope="col">분류</th>
                <th scope="col">우선순위</th>
                <th scope="col">상태</th>
                <th scope="col">요청일 · 요청자</th>
              </tr>
            </thead>
            <tbody>
              {list.map((cr) => (
                <tr key={cr.crNo}>
                  <td>
                    <button type="button" className="btn btn-ghost" onClick={() => setOpen(cr.crNo)}>
                      {cr.crNo}
                    </button>
                  </td>
                  <td>{cr.title}</td>
                  <td>{CONTROL_CLASS_LABEL[cr.controlClass]}</td>
                  <td>{PRIORITY_LABEL[cr.priority]}</td>
                  <td>
                    <span className={`badge ${CR_STATUS[cr.status].badge}`}>{CR_STATUS[cr.status].label}</span>
                  </td>
                  <td>
                    {day(cr.requestDate)} {cr.requesterName ?? ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {creating && (
        <CreateChangeRequest
          projectId={projectId}
          onClose={() => setCreating(false)}
          onCreated={async (crNo) => {
            setCreating(false);
            await load();
            setOpen(crNo);
          }}
          onError={onError}
        />
      )}
      {open && <ChangeRequestDialog crNo={open} documents={documents} can={can} onError={onError} onChanged={load} onClose={() => setOpen(null)} />}
    </section>
  );
}

function CreateChangeRequest({ projectId, onClose, onCreated, onError }: { projectId: string; onClose: () => void; onCreated: (crNo: string) => void; onError: (err: unknown) => void }) {
  const uid = useId();
  const [form, setForm] = useState({ title: "", category: "", controlClass: "CLASS2_TECHNICAL" as CrControlClass, priority: "NORMAL" as "URGENT" | "NORMAL", purpose: "", reason: "" });
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const cr = await api.post<ChangeRequest>(`/projects/${projectId}/change-requests`, {
        title: form.title,
        category: form.category || undefined,
        controlClass: form.controlClass,
        priority: form.priority,
        purpose: form.purpose || undefined,
        reason: form.reason || undefined,
      });
      onCreated(cr.crNo);
    } catch (err) {
      onError(err);
      setBusy(false);
    }
  }

  return (
    <Modal title="변경요청 등록" onClose={onClose} panelStyle={{ width: "min(48rem, 100%)", height: "auto" }}>
      <form className="stack" onSubmit={submit}>
        <p className="hint mb-0">「무기체계 소프트웨어 개발 및 관리 매뉴얼」 부록 9 별지1 형상변경요청서. 요청번호는 저장할 때 정해집니다(CR-년-월일-일련번호).</p>
        <div className="field">
          <label htmlFor={`${uid}-title`}>제목 (필수)</label>
          <input id={`${uid}-title`} className="input" value={form.title} onChange={(e) => set({ title: e.target.value })} required />
        </div>
        <div className="row">
          <div className="field flex-1">
            <label htmlFor={`${uid}-class`}>형상통제 분류</label>
            <select id={`${uid}-class`} className="select" value={form.controlClass} onChange={(e) => set({ controlClass: e.target.value as CrControlClass })}>
              {(Object.keys(CONTROL_CLASS_LABEL) as CrControlClass[]).map((c) => (
                <option key={c} value={c}>
                  {CONTROL_CLASS_LABEL[c]}
                </option>
              ))}
            </select>
          </div>
          <div className="field flex-1">
            <label htmlFor={`${uid}-priority`}>우선순위</label>
            <select id={`${uid}-priority`} className="select" value={form.priority} onChange={(e) => set({ priority: e.target.value as "URGENT" | "NORMAL" })}>
              <option value="NORMAL">보통</option>
              <option value="URGENT">긴급</option>
            </select>
          </div>
          <div className="field flex-1">
            <label htmlFor={`${uid}-category`}>분야명</label>
            <input id={`${uid}-category`} className="input" value={form.category} onChange={(e) => set({ category: e.target.value })} />
          </div>
        </div>
        <div className="field">
          <label htmlFor={`${uid}-purpose`}>목적</label>
          <textarea id={`${uid}-purpose`} className="textarea" rows={2} value={form.purpose} onChange={(e) => set({ purpose: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor={`${uid}-reason`}>변경요청 사유</label>
          <textarea id={`${uid}-reason`} className="textarea" rows={2} value={form.reason} onChange={(e) => set({ reason: e.target.value })} />
        </div>
        <div className="row justify-end">
          <button type="submit" className="btn btn-primary" disabled={busy || !form.title.trim()}>
            등록
          </button>
        </div>
      </form>
    </Modal>
  );
}

const EMPTY_IMPACT: Record<keyof ChangeImpactAnalysis, string> = { performanceImpact: "", costImpact: "", scheduleImpact: "", logisticsImpact: "", otherImpact: "", overallOpinion: "", conclusion: "" };

/** 변경요청 상세: 요청 내용, 상태 처리(사전검토·보완 요구·결정), 변경사항 세부내역, 영향성 분석, 근거로 든 문서 버전, 상태 이력. */
function ChangeRequestDialog({ crNo, documents, can, onError, onChanged, onClose }: {
  crNo: string;
  documents: ProjectDocument[];
  can: Can;
  onError: (err: unknown) => void;
  onChanged: () => void;
  onClose: () => void;
}) {
  const uid = useId();
  const [cr, setCr] = useState<ChangeRequestDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [comment, setComment] = useState("");
  const [decision, setDecision] = useState({ decision: "APPROVED", meetingDate: "", decisionNote: "" });
  const [item, setItem] = useState({ targetDocumentId: "", sectionRef: "", beforeContent: "", afterContent: "" });
  const [impact, setImpact] = useState(EMPTY_IMPACT);
  const targets = documents.filter((d) => d.status !== "TAILORED_OUT");

  async function load() {
    const d = await api.get<ChangeRequestDetail>(`/change-requests/${encodeURIComponent(crNo)}`);
    setCr(d);
    setImpact(Object.fromEntries(Object.keys(EMPTY_IMPACT).map((k) => [k, d.impactAnalysis?.[k as keyof ChangeImpactAnalysis] ?? ""])) as typeof EMPTY_IMPACT);
  }
  useEffect(() => {
    load().catch(onError);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [crNo]);

  const act = (fn: () => Promise<unknown>) => async () => {
    setBusy(true);
    try {
      await fn();
      await load();
      onChanged();
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };
  const base = `/change-requests/${encodeURIComponent(crNo)}`;
  const editable = cr && (cr.status === "REQUESTED" || cr.status === "UNDER_REVIEW");
  const canEdit = can("EDIT") && !!editable;

  return (
    <Modal title={`변경요청 ${crNo}`} onClose={onClose} panelStyle={{ width: "min(64rem, 100%)", height: "auto", maxHeight: "90vh", overflowY: "auto" }}>
      {!cr ? (
        <p>불러오는 중...</p>
      ) : (
        <div className="stack">
          <div>
            <h3 className="mb-1">
              {cr.title} <span className={`badge ${CR_STATUS[cr.status].badge}`}>{CR_STATUS[cr.status].label}</span>
            </h3>
            <p className="hint mb-0">
              {CONTROL_CLASS_LABEL[cr.controlClass]} · {PRIORITY_LABEL[cr.priority]}
              {cr.category ? ` · ${cr.category}` : ""} · {day(cr.requestDate)} {cr.requesterName ?? ""}
            </p>
            {cr.purpose && <p className="mb-0">목적: {cr.purpose}</p>}
            {cr.reason && <p className="mb-0">사유: {cr.reason}</p>}
          </div>

          {(cr.status === "REQUESTED" || cr.status === "UNDER_REVIEW") && (
            <section className="sunken p-3" aria-labelledby={`${uid}-flow`}>
              <h4 id={`${uid}-flow`}>상태 처리</h4>
              {cr.status === "REQUESTED" && (
                <button type="button" className="btn btn-primary" disabled={busy || !can("CR_DECIDE")} title={can("CR_DECIDE") ? undefined : "변경 결정 권한(승인자·위원·관리자)이 필요합니다"} onClick={act(() => api.post(`${base}/transitions`, { toStatus: "UNDER_REVIEW" }))}>
                  사전검토 시작
                </button>
              )}
              {cr.status === "UNDER_REVIEW" && (
                <div className="stack gap-2">
                  <div className="row items-end gap-2">
                    <div className="field">
                      <label htmlFor={`${uid}-decision`}>심의 결과</label>
                      <select id={`${uid}-decision`} className="select" value={decision.decision} onChange={(e) => setDecision({ ...decision, decision: e.target.value })}>
                        <option value="APPROVED">승인</option>
                        <option value="CONDITIONAL">조건부 승인</option>
                        <option value="REJECTED">기각</option>
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor={`${uid}-meeting`}>심의일</label>
                      <input id={`${uid}-meeting`} type="date" className="input" value={decision.meetingDate} onChange={(e) => setDecision({ ...decision, meetingDate: e.target.value })} />
                    </div>
                    <div className="field flex-1">
                      <label htmlFor={`${uid}-note`}>의결 내용</label>
                      <input id={`${uid}-note`} className="input" value={decision.decisionNote} onChange={(e) => setDecision({ ...decision, decisionNote: e.target.value })} />
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={busy || !can("CR_DECIDE")}
                      onClick={act(() => api.post(`${base}/decisions`, { decision: decision.decision, meetingDate: decision.meetingDate || undefined, decisionNote: decision.decisionNote || undefined }))}
                    >
                      결정 등록
                    </button>
                  </div>
                  <div className="row items-end gap-2">
                    <div className="field flex-1">
                      <label htmlFor={`${uid}-comment`}>보완 요구 사유</label>
                      <input id={`${uid}-comment`} className="input" value={comment} onChange={(e) => setComment(e.target.value)} />
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={busy || !can("CR_DECIDE") || !comment.trim()}
                      onClick={act(async () => {
                        await api.post(`${base}/transitions`, { toStatus: "REQUESTED", comment });
                        setComment("");
                      })}
                    >
                      보완 요구
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          <section aria-labelledby={`${uid}-items`}>
            <h4 id={`${uid}-items`}>변경사항 세부내역 (별지2)</h4>
            {cr.detailItems.length === 0 ? (
              <p className="hint">대상 문서가 없습니다. 세부내역의 문서가 모두 이 변경요청을 근거로 새 버전을 확정하면 '반영'이 됩니다.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">대상 문서</th>
                      <th scope="col">장·절</th>
                      <th scope="col">변경 전</th>
                      <th scope="col">변경 후</th>
                      {canEdit && <th scope="col">삭제</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {cr.detailItems.map((i) => (
                      <tr key={i.id}>
                        <td>{docLabel(i)}</td>
                        <td>{i.sectionRef ?? ""}</td>
                        <td>{i.beforeContent ?? ""}</td>
                        <td>{i.afterContent ?? ""}</td>
                        {canEdit && (
                          <td>
                            <button type="button" className="btn btn-ghost" aria-label={`${docLabel(i)} ${i.sectionRef ?? ""} 세부내역 삭제`} disabled={busy} onClick={act(() => api.delete(`${base}/detail-items/${i.id}`))}>
                              삭제
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {canEdit && (
              <div className="row items-end gap-2 mt-2">
                <div className="field">
                  <label htmlFor={`${uid}-target`}>대상 문서</label>
                  <select id={`${uid}-target`} className="select" value={item.targetDocumentId} onChange={(e) => setItem({ ...item, targetDocumentId: e.target.value })}>
                    <option value="">고르세요</option>
                    {targets.map((d) => (
                      <option key={d.id} value={d.id}>
                        {docLabel(d)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor={`${uid}-section`}>장·절</label>
                  <input id={`${uid}-section`} className="input" value={item.sectionRef} onChange={(e) => setItem({ ...item, sectionRef: e.target.value })} />
                </div>
                <div className="field flex-1">
                  <label htmlFor={`${uid}-before`}>변경 전</label>
                  <input id={`${uid}-before`} className="input" value={item.beforeContent} onChange={(e) => setItem({ ...item, beforeContent: e.target.value })} />
                </div>
                <div className="field flex-1">
                  <label htmlFor={`${uid}-after`}>변경 후</label>
                  <input id={`${uid}-after`} className="input" value={item.afterContent} onChange={(e) => setItem({ ...item, afterContent: e.target.value })} />
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy || !item.targetDocumentId}
                  onClick={act(async () => {
                    await api.post(`${base}/detail-items`, {
                      targetDocumentId: item.targetDocumentId,
                      sectionRef: item.sectionRef || undefined,
                      beforeContent: item.beforeContent || undefined,
                      afterContent: item.afterContent || undefined,
                    });
                    setItem({ targetDocumentId: "", sectionRef: "", beforeContent: "", afterContent: "" });
                  })}
                >
                  세부내역 추가
                </button>
              </div>
            )}
          </section>

          <section aria-labelledby={`${uid}-impact`}>
            <h4 id={`${uid}-impact`}>영향성 분석 (별지1)</h4>
            <div className="stack gap-2">
              {IMPACT_FIELDS.map(([key, label]) => (
                <div key={key} className="field">
                  <label htmlFor={`${uid}-${key}`}>{label}</label>
                  <textarea id={`${uid}-${key}`} className="textarea" rows={1} readOnly={!canEdit} value={impact[key]} onChange={(e) => setImpact({ ...impact, [key]: e.target.value })} />
                </div>
              ))}
              {canEdit && (
                <div className="row justify-end">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busy}
                    onClick={act(() => api.put(`${base}/impact-analysis`, Object.fromEntries(Object.entries(impact).map(([k, v]) => [k, v || undefined]))))}
                  >
                    영향성 분석 저장
                  </button>
                </div>
              )}
            </div>
          </section>

          <section aria-labelledby={`${uid}-versions`}>
            <h4 id={`${uid}-versions`}>근거로 든 문서 버전</h4>
            {cr.versions.length === 0 ? (
              <p className="hint">아직 없습니다. 문서 편집기의 버전 확정에서 이 변경요청을 근거로 고르세요.</p>
            ) : (
              <p>{cr.versions.map((v) => `${docLabel(v)} ${v.versionNo}`).join(", ")}</p>
            )}
          </section>

          <section aria-labelledby={`${uid}-events`}>
            <h4 id={`${uid}-events`}>상태 이력</h4>
            <ol className="stack gap-1">
              {cr.events.map((e, i) => (
                <li key={i}>
                  {day(e.createdAt)} {CR_STATUS[e.toStatus]?.label ?? e.toStatus}
                  {e.actorName ? ` · ${e.actorName}` : ""}
                  {e.comment ? ` · ${e.comment}` : ""}
                </li>
              ))}
            </ol>
          </section>
        </div>
      )}
    </Modal>
  );
}
