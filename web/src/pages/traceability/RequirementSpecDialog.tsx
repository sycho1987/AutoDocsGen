import { useState } from "react";
import { api } from "../../api/client";
import type { RequirementItem, RequirementMeta } from "../../api/traceability-types";
import { Modal } from "../../components/Modal";
import { sectionLabel } from "./sectionLabel";

// 요구사항 한 건의 명세(제목·본문·출처·세부 구분). 저장하면 SRS 2장의 해당 절과 3장 추적성 표에 반영된다.
const panelStyle = { width: "min(72rem, 100%)", height: "auto", maxHeight: "90vh", overflowY: "auto" } as const;

export function RequirementSpecDialog({ projectId, item, meta, busy, run, onClose }: {
  projectId: string;
  item: RequirementItem;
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
  });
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
