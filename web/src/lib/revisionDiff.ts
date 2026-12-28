// 블록의 지금 내용과 이전 내용을 비교한다(이전 내용 창). 방향은 "지금 → 이전 내용"이다:
// add는 되돌리면 생기는 것, del은 되돌리면 없어지는 것.

export type Kind = "same" | "add" | "del";
export interface Part {
  kind: Kind;
  text: string;
}
export interface DiffColumn {
  kind: Kind;
  name: string;
}
export interface DiffRow {
  /** change: 같은 행의 칸이 바뀐 것(칸마다 parts에 표시) */
  kind: Kind | "change";
  cells: Part[][];
}
export interface TableDiff {
  columns: DiffColumn[];
  rows: DiffRow[];
}

/** 비교 표의 크기 한도. 넘으면 가운데 다른 부분을 통째로 바뀐 것으로 본다(브라우저가 멈추지 않게). */
const MAX_CELLS = 4_000_000;

type Op = { kind: Kind; from?: number; to?: number };

/** 두 배열의 최장 공통 부분으로 맞춘 순서(앞뒤 같은 부분은 먼저 떼어 낸다). */
export function align(from: string[], to: string[]): Op[] {
  let head = 0;
  while (head < from.length && head < to.length && from[head] === to[head]) head++;
  let tail = 0;
  while (tail < from.length - head && tail < to.length - head && from[from.length - 1 - tail] === to[to.length - 1 - tail]) tail++;
  const n = from.length - head - tail;
  const m = to.length - head - tail;
  const ops: Op[] = [];
  for (let i = 0; i < head; i++) ops.push({ kind: "same", from: i, to: i });
  let i = 0;
  let j = 0;
  if (n > 0 && m > 0 && n * m <= MAX_CELLS) {
    const w = m + 1;
    const len = new Uint32Array((n + 1) * w);
    for (let a = n - 1; a >= 0; a--) {
      for (let b = m - 1; b >= 0; b--) len[a * w + b] = from[head + a] === to[head + b] ? len[(a + 1) * w + b + 1] + 1 : Math.max(len[(a + 1) * w + b], len[a * w + b + 1]);
    }
    while (i < n && j < m) {
      if (from[head + i] === to[head + j]) ops.push({ kind: "same", from: head + i++, to: head + j++ });
      else if (len[(i + 1) * w + j] >= len[i * w + j + 1]) ops.push({ kind: "del", from: head + i++ });
      else ops.push({ kind: "add", to: head + j++ });
    }
  }
  while (i < n) ops.push({ kind: "del", from: head + i++ });
  while (j < m) ops.push({ kind: "add", to: head + j++ });
  for (let k = 0; k < tail; k++) ops.push({ kind: "same", from: head + n + k, to: head + m + k });
  return ops;
}

/** 글을 어절(과 그 사이 공백) 단위로 비교하고, 이어지는 같은 종류는 하나로 묶는다. */
export function diffText(from: string, to: string): Part[] {
  const split = (s: string) => s.match(/\s+|\S+/g) ?? [];
  const a = split(from);
  const b = split(to);
  const parts: Part[] = [];
  for (const op of align(a, b)) {
    const text = op.kind === "add" ? b[op.to!] : a[op.from!];
    const last = parts.at(-1);
    if (last?.kind === op.kind) last.text += text;
    else parts.push({ kind: op.kind, text });
  }
  return parts;
}

const whole = (kind: Kind, text: string): Part[] => (text ? [{ kind, text }] : []);

/** 표를 비교한다. 열은 이름으로 맞추고, 행은 양쪽에 다 있는 열의 값으로 맞춘다(열이 하나 늘었다고 모든 행이 바뀐 것으로 보이지 않게). */
export function diffTable(from: { columns: string[]; rows: string[][] }, to: { columns: string[]; rows: string[][] }): TableDiff {
  const cols = align(from.columns, to.columns);
  const common = cols.filter((c) => c.kind === "same");
  const keyOf = (row: string[], side: "from" | "to") => JSON.stringify(common.map((c) => row[c[side]!] ?? ""));
  const rowCells = (kind: "same" | "add" | "del", a: string[] | null, b: string[] | null) =>
    cols.map((c) => {
      if (c.kind === "same") return whole(kind, (kind === "add" ? b![c.to!] : a![c.from!]) ?? "");
      // 한쪽에만 있는 열의 칸
      return c.kind === "add" ? whole("add", b?.[c.to!] ?? "") : whole("del", a?.[c.from!] ?? "");
    });

  const ops = align(from.rows.map((r) => keyOf(r, "from")), to.rows.map((r) => keyOf(r, "to")));
  const rows: DiffRow[] = [];
  for (let k = 0; k < ops.length; ) {
    if (ops[k].kind === "same") {
      rows.push({ kind: "same", cells: rowCells("same", from.rows[ops[k].from!], to.rows[ops[k].to!]) });
      k++;
      continue;
    }
    const dels: string[][] = [];
    const adds: string[][] = [];
    for (; k < ops.length && ops[k].kind !== "same"; k++) {
      if (ops[k].kind === "del") dels.push(from.rows[ops[k].from!]);
      else adds.push(to.rows[ops[k].to!]);
    }
    // 같은 자리에서 사라지고 생긴 행은 하나라도 같은 칸이 있으면 "칸이 바뀐 행"으로 짝짓는다.
    const n = Math.max(dels.length, adds.length);
    for (let i = 0; i < n; i++) {
      const a = dels[i];
      const b = adds[i];
      if (a && b && common.some((c) => (a[c.from!] ?? "") !== "" && a[c.from!] === b[c.to!])) {
        rows.push({ kind: "change", cells: cols.map((c) => (c.kind === "same" ? diffText(a[c.from!] ?? "", b[c.to!] ?? "") : c.kind === "add" ? whole("add", b[c.to!] ?? "") : whole("del", a[c.from!] ?? ""))) });
        continue;
      }
      if (a) rows.push({ kind: "del", cells: rowCells("del", a, null) });
      if (b) rows.push({ kind: "add", cells: rowCells("add", null, b) });
    }
  }
  return { columns: cols.map((c) => ({ kind: c.kind, name: c.kind === "add" ? to.columns[c.to!] : from.columns[c.from!] })), rows };
}
