import { useEffect, useMemo, useState } from "react";
import { api } from "../../api/client";
import type { ScheduleItem } from "../../api/types";
import { EditCard, EditFooter } from "../../components/EditCard";
import { dottedDate as dotted } from "../../lib/dates";
import { ScheduleTimeline } from "./ScheduleTimeline";
import { ScheduleDraftTable, type Draft } from "./ScheduleDraftTable";
import { useUnsavedChanges } from "../../lib/unsavedChanges";

// 프로젝트 일정: 작업(기간)과 주요 마일스톤 회의(이름·날짜). 저장하면 SDP 6장의 간트·일정 표가 자동으로 갱신된다.

const toDraft = (i: ScheduleItem): Draft => ({ key: i.id, id: i.id, kind: i.kind, groupName: i.groupName ?? "", name: i.name, startDate: i.startDate, endDate: i.endDate ?? "" });
let seq = 0;

export function ScheduleCard({
  projectId,
  canEdit,
  busy,
  setBusy,
  onChanged,
  onError,
}: {
  projectId: string;
  canEdit: boolean;
  busy: boolean;
  setBusy: (b: boolean) => void;
  /** 저장 뒤(SDP 6장이 바뀌었으므로 진도 등을 다시 읽도록) */
  onChanged: () => Promise<void>;
  onError: (err: unknown) => void;
}) {
  const [items, setItems] = useState<ScheduleItem[] | null>(null);
  const [editing, setEditing] = useState(false);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [formError, setFormError] = useState<string | null>(null);

  async function load() {
    const res = await api.get<{ items: ScheduleItem[] }>(`/projects/${projectId}/schedule`);
    setItems(res.items);
    return res.items;
  }
  useEffect(() => {
    load().catch(onError);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const sorted = useMemo(() => [...(items ?? [])].sort((a, b) => a.startDate.localeCompare(b.startDate) || a.sortOrder - b.sortOrder), [items]);
  useUnsavedChanges(editing && JSON.stringify(drafts) !== JSON.stringify(sorted.map(toDraft)));

  function start() {
    setDrafts(sorted.map(toDraft));
    setFormError(null);
    setEditing(true);
  }
  function add(kind: Draft["kind"]) {
    setDrafts((d) => [...d, { key: `new-${(seq += 1)}`, id: null, kind, groupName: "", name: "", startDate: "", endDate: "" }]);
  }
  const patch = (key: string, p: Partial<Draft>) => setDrafts((d) => d.map((x) => (x.key === key ? { ...x, ...p } : x)));

  function validate(): string | null {
    for (const d of drafts) {
      const label = d.name.trim() || (d.kind === "TASK" ? "작업" : "마일스톤");
      if (!d.name.trim()) return "이름이 비어 있는 항목이 있습니다.";
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d.startDate)) return `'${label}'의 ${d.kind === "TASK" ? "시작일" : "날짜"}을 입력하세요.`;
      if (d.kind === "TASK") {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d.endDate)) return `'${label}'의 종료일을 입력하세요.`;
        if (d.endDate < d.startDate) return `'${label}'의 종료일이 시작일보다 빠릅니다.`;
      }
    }
    return null;
  }

  async function save() {
    const problem = validate();
    setFormError(problem);
    if (problem) return;
    setBusy(true);
    try {
      const before = new Map((items ?? []).map((i) => [i.id, i]));
      const keep = new Set(drafts.filter((d) => d.id).map((d) => d.id!));
      for (const i of items ?? []) if (!keep.has(i.id)) await api.delete(`/projects/${projectId}/schedule/${i.id}`);
      for (const d of drafts) {
        const body = { name: d.name.trim(), groupName: d.kind === "TASK" ? d.groupName.trim() || null : undefined, startDate: d.startDate, ...(d.kind === "TASK" ? { endDate: d.endDate } : {}) };
        if (!d.id) {
          await api.post(`/projects/${projectId}/schedule`, { kind: d.kind, ...body });
        } else {
          const o = before.get(d.id)!;
          const changed = o.name !== body.name || o.startDate !== d.startDate || (d.kind === "TASK" && (o.endDate !== d.endDate || (o.groupName ?? "") !== d.groupName.trim()));
          if (changed) await api.patch(`/projects/${projectId}/schedule/${d.id}`, body);
        }
      }
      await load();
      setEditing(false);
      await onChanged();
    } catch (err) {
      onError(err);
      await load().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  const taskCount = sorted.filter((i) => i.kind === "TASK").length;
  const milestoneCount = sorted.length - taskCount;

  return (
    <EditCard
      anchorId="card-schedule"
      title="프로젝트 일정"
      hint="작업 기간과 주요 마일스톤 회의(이름·날짜)를 등록합니다. 저장하면 SDP 6장의 간트와 일정 표에 자동으로 반영됩니다(SDP의 그 표·도식을 직접 고치면 자동 갱신은 멈춥니다)."
      editing={editing}
      canEdit={canEdit}
      onEdit={start}
    >
      {items === null && <p>불러오는 중...</p>}
      {items !== null && !editing && (
        <>
          {sorted.length === 0 ? (
            <div className="empty-state">등록된 일정이 없습니다. 오른쪽 위 [편집]에서 작업과 마일스톤을 추가하세요.</div>
          ) : (
            <>
              <ScheduleTimeline items={sorted} />
              <div className="table-wrap">
                <table>
                  <caption className="sr-only">
                    프로젝트 일정: 작업 {taskCount}건, 마일스톤 {milestoneCount}건
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">종류</th>
                      <th scope="col">구분</th>
                      <th scope="col">이름</th>
                      <th scope="col">시작일(날짜)</th>
                      <th scope="col">종료일</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sorted.map((i) => (
                      <tr key={i.id}>
                        <td>{i.kind === "TASK" ? "작업" : "마일스톤 회의"}</td>
                        <td>{i.groupName ?? ""}</td>
                        <td>{i.name}</td>
                        <td>{dotted(i.startDate)}</td>
                        <td>{i.endDate ? dotted(i.endDate) : ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
      {editing && (
        <div className="stack">
          {formError && (
            <div role="alert" className="banner banner-danger">
              {formError}
            </div>
          )}
          {drafts.length === 0 && <div className="empty-state">아래 버튼으로 작업이나 마일스톤을 추가하세요.</div>}
          {drafts.length > 0 && <ScheduleDraftTable drafts={drafts} onPatch={patch} onRemove={(key) => setDrafts((all) => all.filter((x) => x.key !== key))} />}
          <div className="row">
            <button type="button" className="btn btn-tertiary" onClick={() => add("TASK")}>
              + 작업 추가
            </button>
            <button type="button" className="btn btn-tertiary" onClick={() => add("MILESTONE")}>
              + 마일스톤 회의 추가
            </button>
          </div>
          <EditFooter onSave={save} onCancel={() => setEditing(false)} busy={busy} />
        </div>
      )}
    </EditCard>
  );
}
