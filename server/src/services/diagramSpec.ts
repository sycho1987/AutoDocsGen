import { z } from "zod";

// 로컬 LLM이 만드는 "구조(JSON)"를 Mermaid 코드로 바꾼다. LLM은 문법이 아니라 내용(노드·관계)만 정하고, 코드는 서버가 결정적으로 만든다.
// 그래서 문법 오류가 원천 차단되고, 라벨은 한 곳에서 이스케이프된다(docs/design/diagrams-guide.md 5.2).

const label = z.string().trim().min(1).max(80);
const id = z.string().trim().min(1).max(40);

const GraphSpec = z.object({
  direction: z.enum(["TD", "LR"]).optional(),
  nodes: z.array(z.object({ id, label, shape: z.enum(["box", "round", "decision", "terminal", "actor", "usecase"]).optional() })).min(1).max(40),
  edges: z.array(z.object({ from: id, to: id, label: label.optional() })).max(80),
  groups: z.array(z.object({ id, label, nodes: z.array(id).min(1) })).max(12).optional(),
});

const SequenceSpec = z.object({
  participants: z.array(z.object({ id, label })).min(2).max(12),
  messages: z.array(z.object({ from: id, to: id, text: label, reply: z.boolean().optional() })).min(1).max(60),
});

const ClassSpec = z.object({
  classes: z.array(z.object({ name: id, members: z.array(z.string().trim().min(1).max(60)).max(20).optional() })).min(1).max(20),
  relations: z
    .array(z.object({ from: id, to: id, kind: z.enum(["inherit", "compose", "aggregate", "assoc", "dep"]), label: label.optional() }))
    .max(40),
});

const StateSpec = z.object({
  states: z.array(z.object({ id, label })).min(1).max(30),
  transitions: z.array(z.object({ from: id, to: id, label: label.optional() })).max(60),
});

const ErSpec = z.object({
  entities: z
    .array(z.object({ name: id, attributes: z.array(z.object({ type: id, name: id, key: z.enum(["PK", "FK"]).optional() })).max(20) }))
    .min(1)
    .max(15),
  relations: z.array(z.object({ from: id, to: id, cardinality: z.enum(["one-one", "one-many", "many-many"]), label: label.optional() })).max(30),
});

const GanttSpec = z.object({
  title: label.optional(),
  sections: z
    .array(
      z.object({
        name: label,
        tasks: z.array(z.object({ name: label, start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), afterPrevious: z.boolean().optional(), days: z.number().int().min(1).max(3650) })).min(1),
      })
    )
    .min(1)
    .max(10),
});

export const SPEC_SCHEMAS = {
  flowchart: GraphSpec,
  activity: GraphSpec,
  tree: GraphSpec,
  usecase: GraphSpec,
  sequence: SequenceSpec,
  class: ClassSpec,
  state: StateSpec,
  er: ErSpec,
  gantt: GanttSpec,
} as const;

export type SpecType = keyof typeof SPEC_SCHEMAS;
export const isSpecType = (t: string): t is SpecType => t in SPEC_SCHEMAS;

/** Mermaid 라벨에 안전하게 넣을 수 있게 정리한다(따옴표·꺾쇠·줄바꿈 제거, 길이 제한). */
export function cleanLabel(s: string): string {
  return s.replace(/["`]/g, "'").replace(/[<>{}\\]/g, " ").replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
}

/** 임의의 식별자를 Mermaid에서 안전한 n1, n2… 로 바꾼다. 같은 입력은 같은 이름. */
class Ids {
  private map = new Map<string, string>();
  constructor(private prefix = "n") {}
  of(raw: string): string {
    if (!this.map.has(raw)) this.map.set(raw, `${this.prefix}${this.map.size + 1}`);
    return this.map.get(raw)!;
  }
  has(raw: string): boolean {
    return this.map.has(raw);
  }
}

function nodeText(shape: string | undefined, text: string, nid: string): string {
  const t = `"${text}"`;
  switch (shape) {
    case "round":
      return `${nid}(${t})`;
    case "decision":
      return `${nid}{${t}}`;
    case "terminal":
      return `${nid}([${t}])`;
    case "actor":
      return `${nid}((${t}))`;
    case "usecase":
      return `${nid}([${t}])`;
    default:
      return `${nid}[${t}]`;
  }
}

function graphToMermaid(spec: z.infer<typeof GraphSpec>, defaultDirection: "TD" | "LR"): string {
  const ids = new Ids("n");
  const lines = [`flowchart ${spec.direction ?? defaultDirection}`];
  const grouped = new Set<string>();
  for (const g of spec.groups ?? []) {
    lines.push(`  subgraph g${lines.length}["${cleanLabel(g.label)}"]`);
    for (const raw of g.nodes) {
      const n = spec.nodes.find((x) => x.id === raw);
      if (!n || grouped.has(raw)) continue;
      grouped.add(raw);
      lines.push(`    ${nodeText(n.shape, cleanLabel(n.label), ids.of(raw))}`);
    }
    lines.push("  end");
  }
  for (const n of spec.nodes) if (!grouped.has(n.id)) lines.push(`  ${nodeText(n.shape, cleanLabel(n.label), ids.of(n.id))}`);
  for (const e of spec.edges) {
    if (!ids.has(e.from) || !ids.has(e.to)) continue; // 없는 노드를 가리키는 선은 버린다
    lines.push(`  ${ids.of(e.from)} ${e.label ? `-- "${cleanLabel(e.label)}" -->` : "-->"} ${ids.of(e.to)}`);
  }
  return lines.join("\n");
}

function sequenceToMermaid(spec: z.infer<typeof SequenceSpec>): string {
  const ids = new Ids("P");
  const lines = ["sequenceDiagram"];
  for (const p of spec.participants) lines.push(`  participant ${ids.of(p.id)} as ${cleanLabel(p.label)}`);
  for (const m of spec.messages) {
    if (!ids.has(m.from) || !ids.has(m.to)) continue;
    lines.push(`  ${ids.of(m.from)}${m.reply ? "-->>" : "->>"}${ids.of(m.to)}: ${cleanLabel(m.text)}`);
  }
  return lines.join("\n");
}

function classToMermaid(spec: z.infer<typeof ClassSpec>): string {
  const ids = new Ids("C");
  const lines = ["classDiagram"];
  for (const c of spec.classes) {
    lines.push(`  class ${ids.of(c.name)}["${cleanLabel(c.name)}"] {`);
    for (const m of c.members ?? []) lines.push(`    ${cleanLabel(m).replace(/[\[\]]/g, "")}`);
    lines.push("  }");
  }
  const arrow = { inherit: "<|--", compose: "*--", aggregate: "o--", assoc: "-->", dep: "..>" } as const;
  for (const r of spec.relations) {
    if (!ids.has(r.from) || !ids.has(r.to)) continue;
    // 상속·합성·집합은 "부모/전체 ← 자식/부분" 방향 표기이므로 from(자식/부분) → to(부모/전체)를 뒤집어 쓴다.
    const flip = r.kind === "inherit" || r.kind === "compose" || r.kind === "aggregate";
    const [a, b] = flip ? [r.to, r.from] : [r.from, r.to];
    lines.push(`  ${ids.of(a)} ${arrow[r.kind]} ${ids.of(b)}${r.label ? ` : ${cleanLabel(r.label)}` : ""}`);
  }
  return lines.join("\n");
}

function stateToMermaid(spec: z.infer<typeof StateSpec>): string {
  const ids = new Ids("S");
  const lines = ["stateDiagram-v2"];
  for (const s of spec.states) lines.push(`  state "${cleanLabel(s.label)}" as ${ids.of(s.id)}`);
  const ref = (raw: string) => (raw === "[*]" ? "[*]" : ids.has(raw) ? ids.of(raw) : null);
  for (const t of spec.transitions) {
    const a = ref(t.from);
    const b = ref(t.to);
    if (!a || !b) continue;
    lines.push(`  ${a} --> ${b}${t.label ? ` : ${cleanLabel(t.label)}` : ""}`);
  }
  return lines.join("\n");
}

const safeName = (s: string) => s.replace(/[^A-Za-z0-9_가-힣]/g, "_").slice(0, 40) || "X";

function erToMermaid(spec: z.infer<typeof ErSpec>): string {
  const names = new Set(spec.entities.map((e) => e.name));
  const lines = ["erDiagram"];
  const card = { "one-one": "||--||", "one-many": "||--o{", "many-many": "}o--o{" } as const;
  for (const r of spec.relations) {
    if (!names.has(r.from) || !names.has(r.to)) continue;
    lines.push(`  ${safeName(r.from)} ${card[r.cardinality]} ${safeName(r.to)} : "${cleanLabel(r.label ?? "관계")}"`);
  }
  for (const e of spec.entities) {
    lines.push(`  ${safeName(e.name)} {`);
    for (const a of e.attributes) lines.push(`    ${safeName(a.type)} ${safeName(a.name)}${a.key ? ` ${a.key}` : ""}`);
    lines.push("  }");
  }
  return lines.join("\n");
}

function ganttToMermaid(spec: z.infer<typeof GanttSpec>): string {
  const lines = ["gantt", `  title ${cleanLabel(spec.title ?? "일정")}`, "  dateFormat YYYY-MM-DD"];
  let n = 0;
  for (const s of spec.sections) {
    lines.push(`  section ${cleanLabel(s.name)}`);
    let prev: string | null = null;
    for (const t of s.tasks) {
      const tid = `t${++n}`;
      const start = t.start ?? (prev && t.afterPrevious !== false ? `after ${prev}` : "2026-01-05");
      lines.push(`  ${cleanLabel(t.name).replace(/:/g, " ")} :${tid}, ${start}, ${t.days}d`);
      prev = tid;
    }
  }
  return lines.join("\n");
}

/** 검증된 구조 → Mermaid 코드 */
export function specToMermaid(type: SpecType, spec: unknown): string {
  const parsed = SPEC_SCHEMAS[type].parse(spec);
  switch (type) {
    case "flowchart":
      return graphToMermaid(parsed as z.infer<typeof GraphSpec>, "TD");
    case "tree":
      return graphToMermaid(parsed as z.infer<typeof GraphSpec>, "TD");
    case "activity":
    case "usecase":
      return graphToMermaid(parsed as z.infer<typeof GraphSpec>, "LR");
    case "sequence":
      return sequenceToMermaid(parsed as z.infer<typeof SequenceSpec>);
    case "class":
      return classToMermaid(parsed as z.infer<typeof ClassSpec>);
    case "state":
      return stateToMermaid(parsed as z.infer<typeof StateSpec>);
    case "er":
      return erToMermaid(parsed as z.infer<typeof ErSpec>);
    case "gantt":
      return ganttToMermaid(parsed as z.infer<typeof GanttSpec>);
  }
}

// ───────────── Ollama 구조화 출력용 JSON 스키마(모델이 이 모양으로만 답하게 한다) ─────────────
const str = { type: "string" };
const obj = (properties: Record<string, unknown>, required: string[]) => ({ type: "object", properties, required });
const arr = (items: unknown) => ({ type: "array", items });

const GRAPH_JSON = obj(
  {
    direction: { type: "string", enum: ["TD", "LR"] },
    nodes: arr(obj({ id: str, label: str, shape: { type: "string", enum: ["box", "round", "decision", "terminal", "actor", "usecase"] } }, ["id", "label"])),
    edges: arr(obj({ from: str, to: str, label: str }, ["from", "to"])),
    groups: arr(obj({ id: str, label: str, nodes: arr(str) }, ["id", "label", "nodes"])),
  },
  ["nodes", "edges"]
);

export const SPEC_JSON_SCHEMAS: Record<SpecType, unknown> = {
  flowchart: GRAPH_JSON,
  activity: GRAPH_JSON,
  tree: GRAPH_JSON,
  usecase: GRAPH_JSON,
  sequence: obj(
    { participants: arr(obj({ id: str, label: str }, ["id", "label"])), messages: arr(obj({ from: str, to: str, text: str, reply: { type: "boolean" } }, ["from", "to", "text"])) },
    ["participants", "messages"]
  ),
  class: obj(
    {
      classes: arr(obj({ name: str, members: arr(str) }, ["name"])),
      relations: arr(obj({ from: str, to: str, kind: { type: "string", enum: ["inherit", "compose", "aggregate", "assoc", "dep"] }, label: str }, ["from", "to", "kind"])),
    },
    ["classes", "relations"]
  ),
  state: obj({ states: arr(obj({ id: str, label: str }, ["id", "label"])), transitions: arr(obj({ from: str, to: str, label: str }, ["from", "to"])) }, ["states", "transitions"]),
  er: obj(
    {
      entities: arr(obj({ name: str, attributes: arr(obj({ type: str, name: str, key: { type: "string", enum: ["PK", "FK"] } }, ["type", "name"])) }, ["name", "attributes"])),
      relations: arr(obj({ from: str, to: str, cardinality: { type: "string", enum: ["one-one", "one-many", "many-many"] }, label: str }, ["from", "to", "cardinality"])),
    },
    ["entities", "relations"]
  ),
  gantt: obj(
    {
      title: str,
      sections: arr(obj({ name: str, tasks: arr(obj({ name: str, start: str, afterPrevious: { type: "boolean" }, days: { type: "integer" } }, ["name", "days"])) }, ["name", "tasks"])),
    },
    ["sections"]
  ),
};
