import { GeneratorDef } from "./generatedBlocks";
import { ganttText } from "./tableDiagrams";

// 프로젝트 일정(작업 기간 + 주요 마일스톤 회의)에서 SDP 6장의 간트 도식과 일정 표를 자동으로 만든다.
//  - 원천: project_schedule_items (프로젝트 홈의 "프로젝트 일정" 카드에서 입력)
//  - 일정이 바뀔 때마다(routes/schedule.ts) 갱신한다. 일정이 비어 있으면 양식 예시를 그대로 둔다.
//  - 사용자가 SDP의 표·도식을 직접 고치면 자동 갱신을 멈춘다(generatedBlocks.ts의 공통 규칙).

export const SCHEDULE_GANTT_KIND = "project-schedule-gantt";
export const SCHEDULE_TABLE_KIND = "project-schedule-table";

export interface ScheduleItem {
  id: string;
  kind: "TASK" | "MILESTONE";
  groupName: string | null;
  name: string;
  startDate: string; // YYYY-MM-DD
  endDate: string | null;
  sortOrder: number;
}

const dotted = (d: string) => d.replace(/-/g, ".");
const validTasks = (items: ScheduleItem[]) => items.filter((i) => i.kind === "TASK" && i.endDate && i.endDate >= i.startDate);

/** 간트 도식(작업은 구분별 섹션, 마일스톤은 "주요 마일스톤" 섹션). 그릴 것이 없으면 null. 순수 함수. */
export function buildProjectGantt(items: ScheduleItem[], title: string): { source: string; nodeCount: number } | null {
  const tasks = validTasks(items);
  const milestones = items.filter((i) => i.kind === "MILESTONE");
  if (tasks.length + milestones.length === 0) return null;
  const lines = ["gantt", `  title ${ganttText(title) || "프로젝트 일정"}`, "  dateFormat YYYY-MM-DD", "  axisFormat %y/%m", "  todayMarker off"];
  const groups = new Map<string, ScheduleItem[]>();
  for (const t of tasks) {
    const g = ganttText(t.groupName ?? "") || "일정";
    groups.set(g, [...(groups.get(g) ?? []), t]);
  }
  let n = 0;
  for (const [g, list] of groups) {
    lines.push(`  section ${g}`);
    for (const t of list) lines.push(`  ${ganttText(t.name) || g} :t${(n += 1)}, ${t.startDate}, ${t.endDate}`);
  }
  if (milestones.length > 0) {
    lines.push("  section 주요 마일스톤");
    for (const m of milestones) lines.push(`  ${ganttText(m.name) || "마일스톤"} :milestone, m${(n += 1)}, ${m.startDate}, 0d`);
  }
  return { source: lines.join("\n"), nodeCount: n };
}

/** SDP 6장 "빌드별 일정 및 활동계획" 표(빌드·주요 활동·시작일·종료일·이정표). 기간 안에 든 마일스톤은 그 작업의 이정표 칸에, 어느 작업에도 안 든 마일스톤은 별도 행에 쓴다. */
export function buildScheduleTable(items: ScheduleItem[]): { columns: string[]; rows: string[][] } | null {
  const tasks = validTasks(items);
  const milestones = items.filter((i) => i.kind === "MILESTONE");
  if (tasks.length + milestones.length === 0) return null;
  const used = new Set<string>();
  const rows: string[][] = tasks.map((t) => {
    const inside = milestones.filter((m) => m.startDate >= t.startDate && m.startDate <= t.endDate!);
    inside.forEach((m) => used.add(m.id));
    return [t.groupName ?? "", t.name, dotted(t.startDate), dotted(t.endDate!), inside.map((m) => `${m.name}(${dotted(m.startDate)})`).join(", ")];
  });
  for (const m of milestones.filter((m) => !used.has(m.id))) rows.push(["주요 마일스톤", m.name, dotted(m.startDate), dotted(m.startDate), m.name]);
  return { columns: ["빌드", "주요 활동", "시작일", "종료일", "이정표"], rows };
}

export async function loadSchedule(db: Pick<import("../db").QueryableClient, "query">, projectId: string): Promise<ScheduleItem[]> {
  const rows = (
    await db.query(
      `SELECT id, kind, group_name AS "groupName", name, start_date AS "startDate", end_date AS "endDate", sort_order AS "sortOrder"
       FROM project_schedule_items WHERE project_id = $1 ORDER BY start_date, sort_order, created_at`,
      [projectId]
    )
  ).rows;
  return rows as ScheduleItem[];
}

export const scheduleGenerators: GeneratorDef[] = [
  {
    kind: SCHEDULE_GANTT_KIND,
    docType: "SDP",
    chapterNo: "6",
    blockType: "DIAGRAM",
    caption: "프로젝트 일정(간트)",
    trigger: "schedule",
    async build(db, doc) {
      const items = await loadSchedule(db, doc.projectId);
      const name = String((await db.query(`SELECT name FROM projects WHERE id = $1`, [doc.projectId])).rows[0]?.name ?? "");
      const gantt = buildProjectGantt(items, `${name} 일정`.trim());
      return gantt ? { payload: { diagramType: "gantt", mermaidSource: gantt.source }, info: { nodeCount: gantt.nodeCount } } : null;
    },
  },
  {
    kind: SCHEDULE_TABLE_KIND,
    docType: "SDP",
    chapterNo: "6",
    blockType: "TABLE",
    caption: "빌드별 일정 및 활동계획",
    trigger: "schedule",
    async build(db, doc) {
      const table = buildScheduleTable(await loadSchedule(db, doc.projectId));
      return table ? { payload: table } : null;
    },
  },
];
