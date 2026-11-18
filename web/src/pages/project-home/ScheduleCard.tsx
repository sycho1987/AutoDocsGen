import { useEffect, useMemo, useState } from "react";
import { api } from "../../api/client";
import type { ScheduleItem } from "../../api/types";
import { EditCard, EditFooter } from "../../components/EditCard";

// 프로젝트 일정: 작업(기간)과 주요 마일스톤 회의(이름·날짜). 저장하면 SDP 6장의 간트·일정 표가 자동으로 갱신된다.
interface Draft {
  key: string;
  id: string | null; // 서버에 있는 항목이면 id
  kind: "TASK" | "MILESTONE";
  groupName: string;
  name: string;
  startDate: string;
  endDate: string;
}

const toDraft = (i: ScheduleItem): Draft => ({ key: i.id, id: i.id, kind: i.kind, groupName: i.groupName ?? "", name: i.name, startDate: i.startDate, endDate: i.endDate ?? "" });
const day = (s: string) => Date.parse(`${s}T00:00:00Z`) / 86_400_000;
const dotted = (s: string) => s.replace(/-/g, ".");
let seq = 0;

/** 읽기용 타임라인: 작업은 막대, 마일스톤은 ◆. 화면 읽기 프로그램에는 아래 표가 같은 내용을 전한다. */
function Timeline({ items }: { items: ScheduleItem[] }) {
  const tasks = items.filter((i) => i.kind === "TASK" && i.endDate);
  const miles = items.filter((i) => i.kind === "MILESTONE");
  const dates = [...tasks.flatMap((t) => [t.startDate, t.endDate!]), ...miles.map((m) => m.startDate)];
  if (dates.length === 0) return null;
  const min = Math.min(...dates.map(day));
  const span = Math.max(Math.max(...dates.map(day)) - min, 1);
  const pos = (s: string) => ((day(s) - min) / span) * 100;
  // 눈금: 시작 달부터 월 단위(너무 많으면 분기 단위)
  const first = new Date(min * 86_400_000);
  const months: { label: string; at: number }[] = [];
  const step = span > 540 ? 3 : 1;
  for (let y = first.getUTCFullYear(), m = first.getUTCMonth(); ; m += step) {
    const d = Date.UTC(y + Math.floor(m / 12), ((m % 12) + 12) % 12, 1) / 86_400_000;
    if (d > min + span) break;
    if (d >= min) months.push({ label: `${String(new Date(d * 86_400_000).getUTCFullYear()).slice(2)}.${String(new Date(d * 86_400_000).getUTCMonth() + 1).padStart(2, "0")}`, at: ((d - min) / span) * 100 });
    if (months.length > 60) break;
  }
  return (
    <div className="gantt mb-3" aria-hidden="true">
      <div className="gantt-row gantt-axis">
        <span />
        <div className="gantt-track">
          {months.map((m) => (
            <span key={m.at} className="gantt-tick" style={{ left: `${m.at}%` }}>
              {m.label}
            </span>
          ))}
        </div>
      </div>
      {tasks.map((t) => (
        <div key={t.id} className="gantt-row">
          <span className="gantt-label" title={t.name}>
            {t.groupName ? `${t.groupName} · ` : ""}
            {t.name}
          </span>
          <div className="gantt-track">
            <span className="gantt-bar" style={{ left: `${pos(t.startDate)}%`, width: `${Math.max(pos(t.endDate!) - pos(t.startDate), 0.8)}%` }} />
          </div>
        </div>
      ))}
      {miles.map((m) => (
        <div key={m.id} className="gantt-row">
          <span className="gantt-label" title={m.name}>
            ◆ {m.name}
          </span>
          <div className="gantt-track">
            <span className={`gantt-milestone${pos(m.startDate) > 80 ? " flip" : ""}`} style={{ left: `${pos(m.startDate)}%` }}>
              ◆<span className="gantt-milestone-date">{dotted(m.startDate)}</span>
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

export function ScheduleCard({
  projectId,
  canEdit,
  busy,
  setBusy,
  onChanged,
  onError,
  onItems,
}: {
  projectId: string;
  canEdit: boolean;
  busy: boolean;
  setBusy: (b: boolean) => void;
  /** 저장 뒤(SDP 6장이 바뀌었으므로 진도 등을 다시 읽도록) */
  onChanged: () => Promise<void>;
  onError: (err: unknown) => void;
  /** 왼쪽 목록의 한 줄 요약용 */
  onItems?: (items: ScheduleItem[]) => void;
}) {
  const [items, setItems] = useState<ScheduleItem[] | null>(null);
  const [editing, setEditing] = useState(false);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [formError, setFormError] = useState<string | null>(null);

  async function load() {
    const res = await api.get<{ items: ScheduleItem[] }>(`/projects/${projectId}/schedule`);
    setItems(res.items);
    onItems?.(res.items);
    return res.items;
  }
  useEffect(() => {
    load().catch(onError);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const sorted = useMemo(() => [...(items ?? [])].sort((a, b) => a.startDate.localeCompare(b.startDate) || a.sortOrder - b.sortOrder), [items]);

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
              <Timeline items={sorted} />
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
          {drafts.length > 0 && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">종류</th>
                    <th scope="col">구분(빌드·단계)</th>
                    <th scope="col">이름</th>
                    <th scope="col">시작일(날짜)</th>
                    <th scope="col">종료일</th>
                    <th scope="col">
                      <span className="sr-only">삭제</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {drafts.map((d, n) => {
                    const task = d.kind === "TASK";
                    const who = `${n + 1}번째 ${task ? "작업" : "마일스톤"}`;
                    return (
                      <tr key={d.key}>
                        <td>{task ? "작업" : "마일스톤 회의"}</td>
                        <td>{task && <input className="input" aria-label={`${who} 구분`} placeholder="예: 빌드1" value={d.groupName} onChange={(e) => patch(d.key, { groupName: e.target.value })} />}</td>
                        <td>
                          <input className="input" aria-label={`${who} 이름`} placeholder={task ? "예: 요구사항 분석/설계" : "예: 설계검토회"} value={d.name} onChange={(e) => patch(d.key, { name: e.target.value })} />
                        </td>
                        <td>
                          <input className="input" type="date" aria-label={`${who} ${task ? "시작일" : "날짜"}`} value={d.startDate} onChange={(e) => patch(d.key, { startDate: e.target.value })} />
                        </td>
                        <td>{task && <input className="input" type="date" aria-label={`${who} 종료일`} value={d.endDate} onChange={(e) => patch(d.key, { endDate: e.target.value })} />}</td>
                        <td>
                          <button type="button" className="btn btn-ghost" aria-label={`${who} 삭제`} onClick={() => setDrafts((all) => all.filter((x) => x.key !== d.key))}>
                            삭제
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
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
