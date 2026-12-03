import { docChapter, GeneratedDoc, GeneratorDef, Queryable, mermaidText } from "./generatedBlocks";

// 문서 안의 표(사용자가 입력·업로드한 원천)를 읽어 도식을 자동으로 그린다(색 구분 없이 구조만).
//  - IDD 3.1.1.1.1 외부 인터페이스 구성도 ← 3.1.1.1.2 외부 인터페이스 목록
//  - IDD 3.1.1.2.1 내부 인터페이스 구성도 ← 3.1.1.2.2 내부 인터페이스 목록
//  - SRS 2.3.1     외부 인터페이스 관계도  ← 같은 절의 외부 인터페이스 요구목록
//  - STD 3.5.1     참가조직 구성도        ← 같은 절의 참가조직 표
//  - STD 5.1       시험 일정계획(간트)    ← 5.2 시험 세부 일정/장소
// 표를 저장할 때마다(services/blocks.ts insertRevision) 갱신한다. "[…]"로 남은 예시 행은 무시하므로 예시 도식은 그대로 남는다.

export const INTERFACE_KIND = "interface-diagram";
export const ORGANIZATION_KIND = "organization-chart";
export const SCHEDULE_KIND = "schedule-gantt";

interface TableData {
  columns: string[];
  rows: string[][];
}

const cell = (r: string[], i: number) => String(r[i] ?? "").trim();
/** 비었거나 "[…]"/"{{…}}" 예시가 남은 칸 */
export const isPlaceholder = (s: string) => s === "" || /^\[.*\]$/.test(s) || s.includes("{{") || (s.startsWith("[") && s.includes("]"));

/** 절에 있는 모든 표 블록의 최신 리비전(순서대로) */
export async function readTables(db: Queryable, documentId: string, chapterNo: string): Promise<TableData[]> {
  const rows = (
    await db.query(
      `SELECT (SELECT payload FROM content_block_revisions r WHERE r.block_id = cb.id ORDER BY revision_no DESC LIMIT 1) AS payload
       FROM document_sections ds
       JOIN section_block_bindings sbb ON sbb.section_id = ds.id
       JOIN content_blocks cb ON cb.id = sbb.block_id
       WHERE ds.project_document_id = $1 AND ds.chapter_no = $2 AND cb.block_type = 'TABLE'
       ORDER BY sbb.order_index`,
      [documentId, chapterNo]
    )
  ).rows as { payload: { columns?: unknown; rows?: unknown; generator?: unknown } | null }[];
  return rows
    .filter((r) => r.payload && Array.isArray(r.payload.columns) && Array.isArray(r.payload.rows))
    .map((r) => ({
      columns: (r.payload!.columns as unknown[]).map(String),
      rows: (r.payload!.rows as unknown[][]).map((row) => (Array.isArray(row) ? row.map((c) => String(c ?? "")) : [])),
    }));
}

/** 머리글 이름으로 열 위치를 찾는다. 없으면 fallback 위치 */
const columnIndex = (columns: string[], pattern: RegExp, fallback: number) => {
  const i = columns.findIndex((c) => pattern.test(c));
  return i >= 0 ? i : fallback;
};

export interface InterfaceLink {
  id: string;
  target: string;
}

/** 인터페이스 목록 표 → (식별자, 연동대상) 목록. 예시 행은 제외. */
export function parseInterfaceLinks(tables: TableData[], mode: "list" | "requirement"): InterfaceLink[] {
  const out: InterfaceLink[] = [];
  for (const t of tables) {
    if (mode === "list") {
      const idCol = columnIndex(t.columns, /식별자/, 0);
      const targetCol = columnIndex(t.columns, /연동대상/, 2);
      for (const r of t.rows) {
        const id = cell(r, idCol);
        const target = cell(r, targetCol);
        if (!isPlaceholder(id) && !isPlaceholder(target)) out.push({ id, target });
      }
    } else {
      // SRS: "인터페이스명(식별자)" 형식의 첫 열과 "대상체계 체계명" 열
      const nameCol = columnIndex(t.columns, /식별자/, 0);
      const targetCol = columnIndex(t.columns, /대상체계/, 1);
      for (const r of t.rows) {
        const raw = cell(r, nameCol);
        const m = raw.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
        const id = m ? m[2].trim() : raw;
        const target = cell(r, targetCol);
        if (!isPlaceholder(id) && !isPlaceholder(target)) out.push({ id, target });
      }
    }
  }
  return out;
}

/** 중심(체계/CSCI) ↔ 연동대상 관계도. 같은 대상과의 인터페이스는 한 선에 식별자를 모아 쓴다. 없으면 null. 순수 함수. */
export function buildInterfaceDiagram(rootLabel: string, links: InterfaceLink[]): { source: string; nodeCount: number } | null {
  if (links.length === 0) return null;
  const byTarget = new Map<string, string[]>();
  for (const l of links) byTarget.set(l.target, [...(byTarget.get(l.target) ?? []), l.id]);
  const lines = ["flowchart LR", `  SYS["${mermaidText(rootLabel)}"]`];
  [...byTarget].forEach(([target, ids], i) => {
    lines.push(`  X${i}["${mermaidText(target)}"]`, `  SYS <-->|"${mermaidText(ids.join(", "))}"| X${i}`);
  });
  return { source: lines.join("\n"), nodeCount: byTarget.size + 1 };
}

/** 참가조직 표 → 구분 → 조직 구성도. 예시 행은 제외. 없으면 null. 순수 함수. */
export function buildOrganizationDiagram(tables: TableData[], rootLabel = "시험 참가조직"): { source: string; nodeCount: number } | null {
  const groups = new Map<string, string[]>();
  for (const t of tables) {
    const groupCol = columnIndex(t.columns, /구분/, 0);
    const orgCol = columnIndex(t.columns, /조직/, 1);
    for (const r of t.rows) {
      const group = cell(r, groupCol);
      const org = cell(r, orgCol);
      if (isPlaceholder(group) || isPlaceholder(org)) continue;
      const list = groups.get(group) ?? [];
      if (!list.includes(org)) list.push(org);
      groups.set(group, list);
    }
  }
  if (groups.size === 0) return null;
  const lines = [`flowchart ${groups.size > 5 ? "LR" : "TD"}`, `  R["${mermaidText(rootLabel)}"]`];
  let n = 1;
  for (const [group, orgs] of groups) {
    const g = `G${n}`;
    lines.push(`  ${g}["${mermaidText(group)}"]`, `  R --> ${g}`);
    orgs.forEach((o, i) => lines.push(`  ${g}O${i}["${mermaidText(o)}"]`, `  ${g} --> ${g}O${i}`));
    n += 1;
  }
  return { source: lines.join("\n"), nodeCount: n + [...groups.values()].reduce((s, o) => s + o.length, 0) };
}

/** "2026.03.05", "2026-3-5", "2026/03/05" → "2026-03-05". 날짜가 아니면 null */
export function parseDate(s: string): string | null {
  const m = s.trim().match(/^(\d{4})[.\-/]\s*(\d{1,2})[.\-/]\s*(\d{1,2})\.?$/);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

// gantt 작업명에서 문법을 깨는 문자(: ; # ,)를 뺀다.
export const ganttText = (s: string) => s.replace(/[:;#,\r\n]+/g, " ").replace(/\s+/g, " ").trim();

/** 시험 세부일정 표 → 간트 차트. 시작·완료 날짜가 올바른 행만 그린다. 없으면 null. 순수 함수. */
export function buildScheduleGantt(tables: TableData[], title = "시험 일정계획"): { source: string; nodeCount: number } | null {
  const sections = new Map<string, { name: string; start: string; end: string }[]>();
  for (const t of tables) {
    const groupCol = columnIndex(t.columns, /구분/, 0);
    const nameCol = columnIndex(t.columns, /일정/, 1);
    const startCol = columnIndex(t.columns, /시작/, 3);
    const endCol = columnIndex(t.columns, /완료|종료/, 4);
    for (const r of t.rows) {
      const start = parseDate(cell(r, startCol));
      const end = parseDate(cell(r, endCol));
      if (!start || !end || end < start) continue;
      const group = ganttText(cell(r, groupCol)) || "일정";
      const rawName = cell(r, nameCol);
      const name = ganttText(isPlaceholder(rawName) ? group : rawName) || group;
      sections.set(group, [...(sections.get(group) ?? []), { name, start, end }]);
    }
  }
  if (sections.size === 0) return null;
  const lines = ["gantt", `  title ${ganttText(title)}`, "  dateFormat YYYY-MM-DD", "  axisFormat %m/%d"];
  let n = 0;
  for (const [group, tasks] of sections) {
    lines.push(`  section ${group}`);
    for (const task of tasks) {
      n += 1;
      lines.push(`  ${task.name} :t${n}, ${task.start}, ${task.end}`);
    }
  }
  return { source: lines.join("\n"), nodeCount: n };
}

const rootLabelOf = async (db: Queryable, doc: GeneratedDoc) => {
  if (doc.deviceId) {
    const d = (await db.query(`SELECT name FROM devices WHERE id = $1 AND project_id = $2`, [doc.deviceId, doc.projectId])).rows[0];
    if (d?.name) return String(d.name);
  }
  const p = (await db.query(`SELECT name FROM projects WHERE id = $1`, [doc.projectId])).rows[0];
  return String(p?.name ?? "체계");
};

type TableBuild = (tables: TableData[], rootLabel: string) => { source: string; nodeCount: number } | null;

const tableGen = (
  kind: string,
  docType: string,
  chapterNo: string,
  sourceChapterNo: string,
  caption: string,
  diagramType: string,
  make: TableBuild
): GeneratorDef => ({
  kind,
  docType,
  chapterNo,
  blockType: "DIAGRAM",
  caption,
  trigger: "table",
  sourceChapterNo,
  async build(db, doc) {
    const source = await docChapter(db, doc, docType, sourceChapterNo);
    if (!source) return null;
    const diagram = make(await readTables(db, doc.id, source), await rootLabelOf(db, doc));
    if (!diagram) return null;
    return { payload: { diagramType, mermaidSource: diagram.source }, info: { sourceChapterNo, nodeCount: diagram.nodeCount } };
  },
});

export const tableGenerators: GeneratorDef[] = [
  tableGen(INTERFACE_KIND, "IDD", "3.1.1.1.1", "3.1.1.1.2", "외부 인터페이스 구성도", "flowchart", (t, root) => buildInterfaceDiagram(root, parseInterfaceLinks(t, "list"))),
  tableGen(INTERFACE_KIND, "IDD", "3.1.1.2.1", "3.1.1.2.2", "내부 인터페이스 구성도", "flowchart", (t, root) => buildInterfaceDiagram(root, parseInterfaceLinks(t, "list"))),
  tableGen(INTERFACE_KIND, "SRS", "2.3.1", "2.3.1", "외부 인터페이스 관계도", "flowchart", (t, root) => buildInterfaceDiagram(root, parseInterfaceLinks(t, "requirement"))),
  tableGen(ORGANIZATION_KIND, "STD", "3.5.1", "3.5.1", "참가조직 구성도", "tree", (t) => buildOrganizationDiagram(t)),
  tableGen(SCHEDULE_KIND, "STD", "5.1", "5.2", "시험 일정계획", "gantt", (t) => buildScheduleGantt(t)),
];
