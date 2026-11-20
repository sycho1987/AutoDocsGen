import type { ScheduleItem } from "../../api/types";
import { dottedDate as dotted } from "../../lib/dates";

const day = (s: string) => Date.parse(`${s}T00:00:00Z`) / 86_400_000;

/** 읽기용 타임라인: 작업은 막대, 마일스톤은 ◆. 화면 읽기 프로그램에는 아래 표가 같은 내용을 전한다. */
export function ScheduleTimeline({ items }: { items: ScheduleItem[] }) {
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
