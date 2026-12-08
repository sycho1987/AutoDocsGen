import { z } from "zod";
import { pool } from "../db";
import { notFound, unprocessable } from "../http";
import { arr, ask, blankMarks, blankUnknownNumbers, cut, labelled, obj, oneOf, onlyKnownNumbers, reasonText, RULES, squash, str } from "./aiCommon";
import { ChatFn } from "./llmClient";
import { SUBCATEGORIES, subcategoryOf } from "./requirementSections";
import { withoutMarker } from "./sourceLines";
import { CRITERIA_ROWS, EXPECTED_ROWS, INPUT_ROWS, MAX_CELL, PRECONDITION_ROWS } from "./testSpec";
import { parseMethods, VERIFICATION_METHODS } from "./verification";

// 요구사항·시험 자료의 초안을 쓰는 AI(선택 기능, 저장하지 않음): 시험 명세 초안, 원문에서 요구사항 뽑기, SW 요구사항 도출.
// 원문·식별자·행 이름은 서버가 정하고 LLM은 고르기와 문장만 맡는다. 근거에 없는 수치는 비우거나 버린다.

/** 글을 정리한다: 근거에 없는 수치를 비우고 빈 값 표시를 맞춘다. */
const clean = (text: string, source: string, max = MAX_CELL) => cut(blankMarks(blankUnknownNumbers(text.trim(), source)), max - 1);

// ───────────── 시험 명세 초안 ─────────────

export interface TestDraft {
  purpose: string;
  /** 고정 표의 행 번호와 값 */
  preconditions: { row: number; condition: string; content: string }[];
  inputs: { row: number; condition: string; content: string }[];
  expected: { row: number; content: string }[];
  criteria: { row: number; content: string }[];
  steps: { procedure: string; expected: string }[];
  requirements: string[];
}

export async function draftTest(projectId: string, testId: string, form: { description: string; purpose: string }, chat: ChatFn): Promise<TestDraft> {
  const test = (await pool.query(`SELECT id FROM test_cases WHERE id = $1 AND project_id = $2`, [testId, projectId])).rows[0];
  if (!test) throw notFound("시험을 찾을 수 없습니다.");
  const reqs = (
    await pool.query(
      `SELECT DISTINCT r.id, r.title, r.description, r.design_overview AS overview, r.verification_methods AS methods
         FROM requirement_items r JOIN traceability_links l ON l.requirement_id = r.id WHERE l.test_id = $1 AND r.project_id = $2 ORDER BY r.id`,
      [testId, projectId]
    )
  ).rows as { id: string; title: string | null; description: string | null; overview: string | null; methods: string | null }[];
  if (!reqs.some((r) => r.title || r.description)) throw unprocessable("이 시험에 연결된 요구사항의 글이 없습니다. 먼저 요구사항을 연결하세요.");
  const source = reqs
    .map((r) => {
      const methods = parseMethods(r.methods).map((c) => VERIFICATION_METHODS.find((m) => m.code === c)?.label).filter(Boolean).join(", ");
      return `- ${r.id} ${r.title ?? ""}: ${cut(squash(r.description ?? ""), 1500)}${r.overview ? ` / 구현 개요: ${cut(squash(r.overview), 500)}` : ""}${methods ? ` / 검증 방법: ${methods}` : ""}`;
    })
    .join("\n");
  const known = `${source}\n${form.description}\n${form.purpose}`;
  const rows = (prefix: string, names: readonly string[]) => names.map((n, i) => `${prefix}${i + 1}: ${n}`).join("\n");
  const ref = (prefix: string, names: readonly string[]) => oneOf(names.map((_, i) => `${prefix}${i + 1}`));
  const Row = z.object({ row: z.string(), condition: z.string().default(""), content: z.string() });
  const answer = await ask(
    chat,
    [
      "당신은 국방 소프트웨어 통합시험 절차의 초안을 쓰는 도우미다. 요구사항이 만족되는지 확인하는 시험을 쓴다.",
      RULES,
      "합격 기준의 수치는 요구사항에 있는 것만 쓴다. 없는 값은 〔반복 횟수〕처럼 〔〕로 비운다. 시험 결과(양호·불량)는 쓰지 않는다.",
      "steps: 시험자가 하는 동작을 한 단계에 하나씩 순서대로(3~10단계). procedure는 동작, expected는 그 단계에서 눈으로 확인할 결과.",
      "purpose: 무엇을 확인하는 시험인지 한두 문장. 비우지 않는다.",
      "표: 선행 조건 1~3행, 입력자료 1~4행, 예상 결과(E1은 꼭), 평가 기준(C1은 꼭)을 요구사항에 맞게 채운다. 요구사항에서 알 수 없는 행은 넣지 않는다. 행 이름을 content에 옮겨 적지 않는다. row는 아래 기호만 쓴다.",
      "문장은 한국어로 짧게 쓴다(…한다).",
    ].join("\n"),
    [
      `[시험명] ${form.description || "(없음)"}`,
      `[시험 목적] ${form.purpose || "(없음)"}`,
      `[확인할 요구사항]\n${source}`,
      `[선행 조건 표(preconditions)]\n${rows("P", PRECONDITION_ROWS)}`,
      `[시험 입력자료 표(inputs)]\n${rows("I", INPUT_ROWS)}`,
      `[예상 결과 표(expected)]\n${rows("E", EXPECTED_ROWS)}`,
      `[결과 평가 기준 표(criteria)]\n${rows("C", CRITERIA_ROWS)}`,
    ].join("\n\n"),
    obj({
      purpose: str,
      steps: arr(obj({ procedure: str, expected: str })),
      preconditions: arr(obj({ row: ref("P", PRECONDITION_ROWS), condition: str, content: str })),
      inputs: arr(obj({ row: ref("I", INPUT_ROWS), condition: str, content: str })),
      expected: arr(obj({ row: ref("E", EXPECTED_ROWS), content: str })),
      criteria: arr(obj({ row: ref("C", CRITERIA_ROWS), content: str })),
    }),
    z.object({ purpose: z.string().trim().min(1), steps: z.array(z.object({ procedure: z.string().trim().min(1), expected: z.string() })).min(1).max(50), preconditions: z.array(Row).max(50), inputs: z.array(Row).max(50), expected: z.array(Row).min(1).max(50), criteria: z.array(Row).max(50) })
  );
  // 뜻 없는 〔〕뿐인 칸과 행 이름을 되풀이한 칸은 버린다.
  const value = (t: string) => { const v = clean(t, known); return /^[\s〔〕.\-]*$/.test(v) ? "" : v; };
  const same = (a: string, b: string) => a.replace(/[^\p{L}]/gu, "") === b.replace(/[^\p{L}]/gu, "");
  const pick = (list: z.infer<typeof Row>[], prefix: string, names: readonly string[]) => {
    const seen = new Set<number>();
    return list.flatMap((r) => {
      const row = r.row.trim().startsWith(prefix) ? Number(r.row.trim().slice(1)) - 1 : -1;
      const content = same(r.content, names[row] ?? "") ? "" : value(r.content);
      const condition = same(r.condition, names[row] ?? "") ? "" : value(r.condition);
      if (!Number.isInteger(row) || row < 0 || row >= names.length || seen.has(row) || (!condition && !content)) return [];
      seen.add(row);
      return [{ row, condition, content }];
    });
  };
  const cells = (list: z.infer<typeof Row>[], prefix: string, names: readonly string[]) => pick(list, prefix, names).filter((r) => r.content).map(({ row, content }) => ({ row, content }));
  return {
    purpose: clean(answer.purpose, known),
    preconditions: pick(answer.preconditions, "P", PRECONDITION_ROWS),
    inputs: pick(answer.inputs, "I", INPUT_ROWS),
    expected: cells(answer.expected, "E", EXPECTED_ROWS),
    criteria: cells(answer.criteria, "C", CRITERIA_ROWS),
    steps: answer.steps.slice(0, 20).map((s) => ({ procedure: clean(s.procedure.replace(/^\s*\d+(?:-\d+)?[.)]\s+/, ""), known), expected: clean(s.expected, known) })),
    requirements: reqs.map((r) => r.id),
  };
}

// ───────────── 원문에서 요구사항 뽑기 ─────────────

export interface Extracted {
  /** 요구사항이 된 문장의 번호(보낸 순서, 0부터) */
  lines: number[];
  title: string;
  /** 원문 그대로 */
  text: string;
  category: string;
  subcategory: string;
  /** 같은 글의 요구사항이 이미 있으면 그 식별자 */
  existing: string | null;
}

export async function extractRequirements(projectId: string, lines: string[], chat: ChatFn): Promise<{ items: Extracted[] }> {
  const kinds = SUBCATEGORIES.map((s) => s.code);
  const marks = lines.map((_, i) => `L${i + 1}`);
  const Mark = z.string().trim().regex(/^L\d+$/, "원문 줄 앞의 기호(L1 등)를 그대로 써야 한다");
  const answer = await ask(
    chat,
    [
      "당신은 제안요청서·체계 규격 같은 문서에서 체계가 만족해야 할 요구사항을 골라내는 도우미다.",
      RULES,
      "체계·장비·소프트웨어가 해야 할 일, 지켜야 할 성능·환경(온도 등)·조건·제한을 말하는 문장만 고른다. 제목, 배경 설명, 용어 풀이는 고르지 않는다. 사람이나 업체가 할 일(제안서·보고서 제출, 일정, 계약, 교육 참석)도 요구사항이 아니다.",
      "요구사항 하나에 항목 하나를 만든다. 앞뒤 문장이 합쳐야 뜻이 통하면 from과 to로 이어진 범위를 고르고, 한 문장이면 from과 to를 같게 한다. from과 to에는 그 줄 앞의 기호(L7 등)를 쓴다. 항목의 순번이 아니다.",
      "빠뜨리지 않는 것이 중요하다. 요구사항일 수 있으면 고른다.",
      "title: 무엇을 요구하는지 명사형으로 짧게(예: 표적 정보 표시). 원문에 없는 내용을 넣지 않는다.",
      `kind: ${SUBCATEGORIES.map((s) => `${s.code}(${s.label})`).join(", ")}`,
    ].join("\n"),
    `[원문]\n${lines.map((l, i) => `L${i + 1}: ${l}`).join("\n")}`,
    obj({ items: arr(obj({ from: oneOf(marks), to: oneOf(marks), title: str, kind: oneOf(kinds) })) }),
    z.object({ items: z.array(z.object({ from: Mark, to: Mark, title: z.string(), kind: z.string() })).max(200) })
  );
  const key = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, "");
  const have = new Map(
    ((await pool.query(`SELECT id, description FROM requirement_items WHERE project_id = $1`, [projectId])).rows as { id: string; description: string | null }[]).filter((r) => r.description).map((r) => [key(r.description!), r.id])
  );
  const at = (mark: string) => marks.indexOf(mark);
  // 제목과 원문이 한 군데도 겹치지 않으면 다른 줄을 가리킨 것이다.
  const related = (title: string, text: string) => { const [t, b] = [key(title), key(text)]; return t.length < 2 || [...t].some((c, i) => i + 1 < t.length && b.includes(c + t[i + 1])); };
  const used = new Set<number>();
  return {
    items: answer.items.flatMap((i): Extracted[] => {
      const [from, to] = [at(i.from), at(i.to)];
      if (from < 0 || to < from || to - from > 9) return [];
      const range = Array.from({ length: to - from + 1 }, (_, k) => from + k);
      if (range.every((n) => used.has(n))) return [];
      const text = range.map((n) => withoutMarker(lines[n])).join("\n");
      if (!related(i.title, text)) return [];
      range.forEach((n) => used.add(n));
      const sub = SUBCATEGORIES.find((s) => s.code === i.kind) ?? SUBCATEGORIES[0];
      const title = cut(squash(i.title), 100);
      return [{ lines: range, title: onlyKnownNumbers(title, text) ? title : "", text, category: sub.category, subcategory: sub.code, existing: have.get(key(text)) ?? null }];
    }).sort((a, b) => a.lines[0] - b.lines[0]),
  };
}

// ───────────── SW 요구사항 도출 ─────────────

export interface Derived {
  deviceId: string;
  deviceName: string;
  title: string;
  description: string;
  category: string;
  subcategory: string;
  reason: string;
}

export async function deriveRequirements(projectId: string, id: string, draft: { title: string; description: string }, chat: ChatFn): Promise<{ items: Derived[]; note: string }> {
  const me = (await pool.query(`SELECT id, category, subcategory, device_id AS "deviceId" FROM requirement_items WHERE id = $1 AND project_id = $2`, [id, projectId])).rows[0] as { id: string; category: string; subcategory: string | null; deviceId: string | null } | undefined;
  if (!me) throw notFound("요구사항을 찾을 수 없습니다.");
  if (me.deviceId) throw unprocessable("체계 요구사항에서만 SW 요구사항을 도출합니다.");
  if (!`${draft.title}${draft.description}`.trim()) throw unprocessable("제목과 본문이 모두 비어 있습니다.");
  const own = subcategoryOf(me.category, me.subcategory);
  if (own.systemOnly) return { items: [], note: `'${own.label}'은(는) 체계에만 두는 구분이라 소프트웨어 요구사항으로 나누지 않습니다.` };
  const devices = (await pool.query(`SELECT id, name FROM devices WHERE project_id = $1 ORDER BY id`, [projectId])).rows as { id: string; name: string }[];
  if (!devices.length) throw unprocessable("등록된 CSCI가 없습니다. 프로젝트 홈의 구성·요구사항 탭에서 먼저 등록하세요.");
  const units = (await pool.query(`SELECT u.device_id AS "deviceId", u.name FROM software_units u JOIN devices d ON d.id = u.device_id WHERE d.project_id = $1 AND u.level = 'CSC' ORDER BY u.order_index`, [projectId])).rows as { deviceId: string; name: string }[];
  const children = (
    await pool.query(`SELECT r.id, r.title, r.description, r.device_id AS "deviceId" FROM requirement_items r JOIN requirement_parents p ON p.requirement_id = r.id WHERE p.parent_requirement_id = $1 AND r.project_id = $2 ORDER BY r.id`, [id, projectId])
  ).rows as { id: string; title: string | null; description: string | null; deviceId: string | null }[];
  const csci = labelled("C", devices.slice(0, 30).map((d) => ({ id: d.id, text: `${d.name}${units.some((u) => u.deviceId === d.id) ? ` (구성: ${units.filter((u) => u.deviceId === d.id).map((u) => u.name).join(", ")})` : ""}` })), 400);
  const source = `${draft.title}\n${draft.description}`;
  const kinds = SUBCATEGORIES.filter((s) => !s.systemOnly);
  const answer = await ask(
    chat,
    [
      "당신은 체계 요구사항 하나를 소프트웨어 형상항목(CSCI)마다의 소프트웨어 요구사항으로 나누는 도우미다.",
      RULES,
      "먼저 software에 소프트웨어가 할 일이 있는지(yes/no), why에 그 이유를 쓴다. 무게·포장·재질·온도·전원·설치 장소처럼 장비나 사람이 만족시키는 요구사항이면 no이고 items는 빈 목록이다. 소프트웨어를 억지로 만들지 않는다.",
      "이 요구사항을 만족하는 데 꼭 필요한 CSCI만 고르고, CSCI마다 그 CSCI가 할 일을 쓴다. 이미 있는 SW 요구사항과 같은 것은 만들지 않는다.",
      "description: '○○는 …하여야 한다.' 한두 문장. 체계 요구사항에 없는 기능을 더하지 않는다. 성능값을 CSCI끼리 나누어 정하지 않고, 정해야 할 값은 〔처리 시간〕처럼 〔〕로 비운다.",
      "title: 명사형으로 짧게. reason: 이 CSCI가 맡는 이유. 많아도 8개.",
      `kind: ${kinds.map((s) => `${s.code}(${s.label})`).join(", ")}`,
    ].join("\n"),
    [`[체계 요구사항] ${id}\n제목: ${draft.title}\n본문: ${draft.description}`, `[CSCI]\n${csci.lines}`, `[이미 있는 SW 요구사항]\n${children.map((c) => `- ${c.title ?? ""}: ${cut(squash(c.description ?? ""), 200)}`).join("\n") || "(없음)"}`].join("\n\n"),
    obj({ software: oneOf(["yes", "no"]), why: str, items: arr(obj({ csci: oneOf(csci.refs), title: str, description: str, kind: oneOf(kinds.map((s) => s.code)), reason: str })) }),
    z.object({ software: z.enum(["yes", "no"]), why: reasonText, items: z.array(z.object({ csci: z.string(), title: z.string().trim().min(1), description: z.string().trim().min(1), kind: z.string(), reason: reasonText })).max(30) })
  );
  if (answer.software === "no") return { items: [], note: answer.why };
  const key = (d: string | null, t: string) => `${d}:${t.replace(/\s+/g, "")}`;
  const seen = new Set(children.map((c) => key(c.deviceId, c.title ?? "")));
  return {
    items: answer.items.flatMap((i): Derived[] => {
      const device = devices[Number(i.csci.trim().slice(1)) - 1];
      if (!device || !csci.refs.includes(i.csci.trim()) || seen.has(key(device.id, i.title))) return [];
      seen.add(key(device.id, i.title));
      const sub = kinds.find((s) => s.code === i.kind) ?? subcategoryOf(me.category, me.subcategory);
      return [{ deviceId: device.id, deviceName: device.name, title: cut(squash(blankMarks(blankUnknownNumbers(i.title, source))), 200), description: clean(i.description, source), category: sub.category, subcategory: sub.code, reason: i.reason }];
    }).slice(0, 8),
    note: "",
  };
}
