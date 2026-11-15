import { useState } from "react";
import { api } from "../../api/client";
import { type RequirementItem, type RequirementMeta, requirementName, type UseCase } from "../../api/traceability-types";
import { Modal } from "../../components/Modal";
import { sectionLabel } from "./sectionLabel";

// 요구사항 한 건의 명세(제목·본문·출처·세부 구분)와 설계 결정사항(요구사항당 한 건).
// 저장하면 명세는 SRS 2장의 해당 절과 3장 추적성 표에, 설계 결정사항은 SDD 2.7.x의 표에 반영된다.
const panelStyle = { width: "min(72rem, 100%)", height: "auto", maxHeight: "90vh", overflowY: "auto" } as const;

export function RequirementSpecDialog({ projectId, item, requirements, useCases, meta, busy, run, onClose }: {
  /** 프로젝트에 등록된 Use Case */
  useCases: UseCase[];
  projectId: string;
  item: RequirementItem;
  /** 상위 요구사항으로 고를 수 있는 목록(프로젝트의 요구사항 전체) */
  requirements: RequirementItem[];
  meta: RequirementMeta | null;
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
  onClose: () => void;
}) {
  // 제목이 없는 예전 항목은 본문 칸에 요구사항명이 들어 있다. 제목으로 옮겨 보여 주고, 저장할 때 그대로 반영한다.
  const legacy = !item.title && !!item.description && !item.description.includes("\n");
  const [form, setForm] = useState({
    title: item.title ?? (legacy ? item.description ?? "" : ""),
    description: legacy ? "" : item.description ?? "",
    source: item.source ?? "",
    subcategory: item.subcategory ?? "",
    designOverview: item.designOverview ?? "",
    designDecisions: item.designDecisions ?? "",
  });
  const [parents, setParents] = useState<string[]>(item.parentRequirementIds ?? (item.parentRequirementId ? [item.parentRequirementId] : []));
  const [ucIds, setUcIds] = useState<string[]>(item.useCaseIds ?? []);
  // 상위 요구사항 후보: 체계 요구사항(담당 CSCI 없음)과 이미 골라 둔 것
  const candidates = requirements.filter((r) => r.id !== item.id && (!r.deviceId || parents.includes(r.id)));
  // 설계 결정사항이 들어가는 SDD 절. 품질(SQR)·기타(ETR)는 양식에 칸이 없다.
  const decisionSection = meta?.decisionSections[item.category];
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const options = (meta?.subcategories ?? []).filter((s) => s.category === item.category && (!s.systemOnly || !item.deviceId));
  const where = sectionLabel(meta, item, form.subcategory || null);

  return (
    <Modal title={`요구사항 명세 — ${item.id}`} onClose={onClose} panelStyle={panelStyle}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await api.patch(`/projects/${projectId}/requirements/${encodeURIComponent(item.id)}`, {
              title: form.title.trim() || null,
              description: form.description.trim() || null,
              source: form.source.trim() || null,
              subcategory: form.subcategory || null,
              parentRequirementIds: parents,
              useCaseIds: ucIds,
              ...(decisionSection ? { designOverview: form.designOverview.trim() || null, designDecisions: form.designDecisions.trim() || null } : {}),
            });
            onClose();
          });
        }}
      >
        <p className="hint">
          기능구분 <strong>{item.category}</strong> · 저장하면 <strong>{where}</strong> 절과 추적성 표에 자동으로 반영됩니다. 문서에서 그 표를 직접 고치면 그 표는 자동 반영이 멈춥니다.
        </p>
        <div className="field">
          <label htmlFor="req-spec-title">요구사항 제목</label>
          <input id="req-spec-title" className="input" maxLength={300} value={form.title} onChange={(e) => set({ title: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor="req-spec-body">요구사항 본문</label>
          <textarea id="req-spec-body" className="textarea" maxLength={20000} value={form.description} onChange={(e) => set({ description: e.target.value })} />
        </div>
        <div className="row items-start">
          <div className="field flex-1">
            <label htmlFor="req-spec-source">출처</label>
            <input id="req-spec-source" className="input" maxLength={300} value={form.source} onChange={(e) => set({ source: e.target.value })} />
          </div>
          <div className="field flex-1">
            <label htmlFor="req-spec-sub">세부 구분</label>
            <select id="req-spec-sub" className="select" value={form.subcategory} disabled={options.length <= 1} aria-describedby="req-spec-sub-hint" onChange={(e) => set({ subcategory: e.target.value })}>
              {options.map((s, i) => (
                <option key={s.code} value={i === 0 ? "" : s.code}>
                  {s.label} ({item.deviceId ? `SRS ${s.srs ?? "-"}` : `SSRS ${s.ssrs}`})
                </option>
              ))}
            </select>
            <span id="req-spec-sub-hint" className="hint">
              문서의 어느 절에 들어갈지를 정합니다.
            </span>
          </div>
        </div>
        {item.deviceId ? (
          <section className="stack" aria-labelledby="req-spec-parent-title">
            <h3 id="req-spec-parent-title">상위 요구사항 (체계 요구사항)</h3>
            {candidates.length === 0 ? (
              <p className="hint">등록된 체계 요구사항이 없습니다. 담당 CSCI를 고르지 않고 등록한 요구사항이 체계 요구사항입니다.</p>
            ) : (
              <div className="stack gap-1 scroll-y-30rem">
                {candidates.map((r) => (
                  <label key={r.id} className="row gap-1">
                    <input type="checkbox" checked={parents.includes(r.id)} onChange={(e) => setParents((p) => (e.target.checked ? [...p, r.id] : p.filter((x) => x !== r.id)))} />
                    <strong>{r.id}</strong> {requirementName(r)}
                  </label>
                ))}
              </div>
            )}
            <span className="hint">여러 개를 고를 수 있습니다. SRS 3장 추적성 표의 "체계 요구사항"과 SSRS 5장에 들어갑니다.</span>
          </section>
        ) : (
          <p className="hint">담당 CSCI가 없는 체계 요구사항입니다. 체계/부체계 요구사항명세서(SSRS) 3장의 해당 절에 들어가고, SW 요구사항에서 이 요구사항을 상위로 지정하면 할당된 것으로 봅니다.</p>
        )}
        {useCases.length > 0 && (
          <section className="stack" aria-labelledby="req-spec-uc-title">
            <h3 id="req-spec-uc-title">관련 Use Case</h3>
            <div className="stack gap-1 scroll-y-30rem">
              {useCases.map((u) => (
                <label key={u.id} className="row gap-1">
                  <input type="checkbox" checked={ucIds.includes(u.id)} onChange={(e) => setUcIds((p) => (e.target.checked ? [...p, u.id] : p.filter((x) => x !== u.id)))} />
                  <strong>{u.code}</strong> {u.name}
                </label>
              ))}
            </div>
          </section>
        )}
        {decisionSection ? (
          <section className="stack" aria-labelledby="req-spec-decision-title">
            <h3 id="req-spec-decision-title">설계 결정사항 (SDD {decisionSection})</h3>
            <p className="hint">이 요구사항을 어떻게 구현할지 적습니다. 표에는 요구사항 제목이 자동으로 붙고, 둘 다 비워 두면 표에서 빠집니다.</p>
            <div className="field">
              <label htmlFor="req-spec-overview">구현 개요</label>
              <textarea id="req-spec-overview" className="textarea" maxLength={20000} value={form.designOverview} onChange={(e) => set({ designOverview: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="req-spec-decisions">설계결정사항</label>
              <textarea id="req-spec-decisions" className="textarea" maxLength={20000} aria-describedby="req-spec-decisions-hint" value={form.designDecisions} onChange={(e) => set({ designDecisions: e.target.value })} />
              <span id="req-spec-decisions-hint" className="hint">
                한 줄에 한 항목씩 적습니다. 문서에는 줄마다 ○가 붙습니다.
              </span>
            </div>
          </section>
        ) : (
          meta && <p className="hint">기능구분 {item.category}은(는) 소프트웨어설계기술서(SDD)에 설계 결정사항 칸이 없습니다.</p>
        )}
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
