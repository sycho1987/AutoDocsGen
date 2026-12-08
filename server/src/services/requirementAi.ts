import { z } from "zod";
import { pool } from "../db";
import { notFound, unprocessable } from "../http";
import { FUNCTION_CODE_LIST } from "./identifiers";
import { arr, ask, blankMarks, Candidate, cut, labelled, Link, nearest, numbers, obj, oneOf, reasonText, RefList, refSchema, RULES, squash, str } from "./aiCommon";
import { ChatFn } from "./llmClient";
import { loadAllocations } from "./requirementAllocations";
import { loadParents } from "./requirementParents";
import { SUBCATEGORIES, subcategoryOf } from "./requirementSections";
import { parseMethods, VERIFICATION_CODES, VERIFICATION_METHODS } from "./verification";

// 요구사항 AI 검토(선택 기능): 사용자가 누를 때만 LLM에 묻고 제안을 돌려준다.
//  - 아무것도 저장하지 않는다. 적용은 사람이 하나씩 고르고, 화면이 평소와 같은 저장 경로(요구사항 수정·추적 연결)를 부른다.
//  - 준비도·작성 규칙 점검·작성 진도는 이 결과를 쓰지 않는다(AI가 없어도 모든 일을 할 수 있어야 한다).
//  - 후보는 짧은 기호(P1, U1…)로 주고 서버가 식별자로 되돌린다. 후보에 없는 것, 원문에 없는 인용, 원문에 없던 수치가 든 고침은 버린다.

export const ASPECTS = ["quality", "trace"] as const;
export type Aspect = (typeof ASPECTS)[number];

export const ISSUE_LABELS = { AMBIGUOUS: "모호한 표현", UNTESTABLE: "확인할 수 없는 문장", COMPOUND: "여러 요구가 섞임", INCOMPLETE: "빠진 조건" } as const;
type IssueKind = keyof typeof ISSUE_LABELS;
const ISSUE_KINDS = Object.keys(ISSUE_LABELS) as [IssueKind, ...IssueKind[]];

export interface ReviewInput {
  id: string;
  title: string;
  description: string;
  category: string;
  subcategory: string | null;
  methods: string[];
  system: boolean;
  /** 겹치는지 볼 같은 수준의 요구사항 */
  peers: Candidate[];
  /** 아직 잇지 않은 추적 후보(체계 요구사항이면 비어 있다) */
  parents: Candidate[];
  units: Candidate[];
  tests: Candidate[];
}

export interface QualityResult {
  issues: { kind: IssueKind; label: string; quote: string; reason: string; /** 인용을 바꿀 문장(없으면 null) */ replacement: string | null }[];
  duplicates: Link[];
  subcategory: { code: string; label: string; reason: string } | null;
  methods: { codes: string[]; label: string; reason: string } | null;
}
export interface TraceResult {
  parents: Link[];
  units: Link[];
  tests: Link[];
}

const requirementText = (r: ReviewInput) => `[요구사항 ${r.id}]\n제목: ${r.title || "(없음)"}\n본문: ${r.description || "(없음)"}`;
export async function reviewQuality(r: ReviewInput, chat: ChatFn): Promise<QualityResult> {
  const peers = labelled("Q", nearest(`${r.title} ${r.description}`, r.peers));
  const subs = SUBCATEGORIES.filter((s) => s.category === r.category && (r.system || !s.systemOnly));
  const current = subcategoryOf(r.category, r.subcategory);
  const system = [
    "당신은 국방 소프트웨어 요구사항 문장을 검토하는 도우미다.",
    RULES,
    "issues: 문장의 문제만 적는다. kind는 AMBIGUOUS(신속하게·충분한처럼 사람마다 다르게 읽는 표현), UNTESTABLE(만족 여부를 확인할 수 없음), COMPOUND(서로 다른 요구가 한 문장에 섞임), INCOMPLETE(꼭 필요한 조건·대상이 빠짐).",
    "quote는 제목이나 본문에서 문제가 되는 부분을 글자 그대로 옮긴다. replacement는 quote 자리에 그대로 넣을 글이다. 정해야 할 값은 지어내지 말고 〔응답시간〕처럼 〔〕로 비운다. 고쳐 쓸 글이 없으면 빈 문자열.",
    "문장이 명확하면 issues를 비운다. 문체나 취향은 지적하지 않는다.",
    "duplicates: 다른 요구사항 가운데 같은 것을 요구하는 것만 고른다. 주제가 비슷하기만 하면 고르지 않는다.",
    "subcategory: 이 요구사항에 가장 맞는 세부 구분의 코드 하나.",
    "methods: 만족 여부를 판단할 방법의 코드. DEMO=동작을 보여 확인, TEST=장비나 절차로 재서 확인, ANALYSIS=계산·자료로 확인, INSPECTION=눈이나 문서로 확인. 꼭 필요한 것만 고른다.",
  ].join("\n");
  const user = [
    requirementText(r),
    `[세부 구분 후보]\n${subs.map((s) => `${s.code}: ${s.label}`).join("\n")}`,
    `[검증 방법 후보]\n${VERIFICATION_METHODS.map((m) => `${m.code}: ${m.label}`).join("\n")}`,
    `[다른 요구사항]\n${peers.lines}`,
  ].join("\n\n");
  const codes = subs.map((s) => s.code);
  const answer = await ask(
    chat,
    system,
    user,
    obj({
      issues: arr(obj({ kind: oneOf(ISSUE_KINDS), quote: str, reason: str, replacement: str })),
      duplicates: refSchema(peers.refs),
      subcategory: obj({ code: oneOf(codes), reason: str }),
      methods: obj({ codes: arr(oneOf(VERIFICATION_CODES)), reason: str }),
    }),
    z.object({
      issues: z.array(z.object({ kind: z.enum(ISSUE_KINDS), quote: z.string(), reason: reasonText, replacement: z.string() })).max(50),
      duplicates: RefList,
      subcategory: z.object({ code: z.string(), reason: reasonText }),
      methods: z.object({ codes: z.array(z.string()).max(20), reason: reasonText }),
    })
  );
  const source = `${r.title}\n${r.description}`;
  const known = new Set(numbers(source));
  const sub = subs.find((s) => s.code === answer.subcategory.code);
  const methods = parseMethods(answer.methods.codes.join(","));
  return {
    issues: answer.issues.flatMap((i) => {
      const quote = i.quote.trim();
      if (!quote || !(r.title.includes(quote) || r.description.includes(quote))) return [];
      const text = blankMarks(i.replacement.trim());
      const usable = text !== "" && text !== quote && text.length <= 2000 && numbers(text).every((n) => known.has(n));
      return [{ kind: i.kind, label: ISSUE_LABELS[i.kind], quote, reason: i.reason, replacement: usable ? text : null }];
    }).slice(0, 10),
    duplicates: peers.pick(answer.duplicates).slice(0, 5),
    subcategory: sub && sub.code !== current.code ? { code: sub.code, label: sub.label, reason: answer.subcategory.reason } : null,
    methods:
      methods.length && methods.join() !== parseMethods(r.methods.join(",")).join()
        ? { codes: methods, label: methods.map((c) => VERIFICATION_METHODS.find((m) => m.code === c)!.label).join(", "), reason: answer.methods.reason }
        : null,
  };
}

export async function reviewTrace(r: ReviewInput, chat: ChatFn): Promise<TraceResult> {
  const text = `${r.title} ${r.description}`;
  const groups = { parents: labelled("P", nearest(text, r.parents)), units: labelled("U", nearest(text, r.units)), tests: labelled("T", nearest(text, r.tests)) };
  if (!Object.values(groups).some((g) => g.refs.length)) return { parents: [], units: [], tests: [] };
  const system = [
    "당신은 국방 소프트웨어의 요구사항 추적성을 검토하는 도우미다. 소프트웨어 요구사항 하나에 이을 후보를 고른다.",
    RULES,
    "parents: 이 요구사항이 직접 구현하는 체계 요구사항.",
    "units: 이 요구사항을 직접 구현하는 구성 단위(CSC/CSU).",
    "tests: 이 요구사항의 만족 여부를 직접 확인하는 시험.",
    "낱말이 비슷한 것만으로 고르지 않는다. ref는 후보의 기호(P1, U1, T1)만 쓴다.",
  ].join("\n");
  const user = [requirementText(r), `[체계 요구사항 후보]\n${groups.parents.lines}`, `[구성 단위 후보]\n${groups.units.lines}`, `[시험 후보]\n${groups.tests.lines}`].join("\n\n");
  const answer = await ask(
    chat,
    system,
    user,
    obj({ parents: refSchema(groups.parents.refs), units: refSchema(groups.units.refs), tests: refSchema(groups.tests.refs) }),
    z.object({ parents: RefList, units: RefList, tests: RefList })
  );
  return { parents: groups.parents.pick(answer.parents).slice(0, 5), units: groups.units.pick(answer.units).slice(0, 5), tests: groups.tests.pick(answer.tests).slice(0, 5) };
}

/** 요구사항 하나와 후보(같은 프로젝트의 것만, 이미 이은 것은 뺀다)를 읽는다. draft는 화면에 적힌 아직 저장하지 않은 글. */
export async function loadReviewInput(projectId: string, id: string, draft: { title?: string; description?: string } = {}): Promise<ReviewInput> {
  type Row = { id: string; title: string | null; description: string | null; category: string; subcategory: string | null; methods: string | null; deviceId: string | null };
  const rows = (
    await pool.query(
      `SELECT id, title, description, category, subcategory, verification_methods AS methods, device_id AS "deviceId" FROM requirement_items WHERE project_id = $1 ORDER BY id`,
      [projectId]
    )
  ).rows as Row[];
  const me = rows.find((r) => r.id === id);
  if (!me) throw notFound("요구사항을 찾을 수 없습니다.");
  const candidate = (r: Row): Candidate => ({ id: r.id, text: [r.title, r.description].filter(Boolean).join(" — ") });
  const written = (c: Candidate) => c.text.trim() !== "";
  const base = {
    id: me.id,
    title: draft.title ?? me.title ?? "",
    description: draft.description ?? me.description ?? "",
    category: (FUNCTION_CODE_LIST as readonly string[]).includes(me.category) ? me.category : "SFR",
    subcategory: me.subcategory,
    methods: parseMethods(me.methods),
    system: !me.deviceId,
    peers: rows.filter((r) => r.id !== id && r.deviceId === me.deviceId).map(candidate).filter(written),
  };
  if (!written({ id, text: base.title + base.description })) throw unprocessable("제목과 본문이 모두 비어 있어 검토할 내용이 없습니다.");
  if (!me.deviceId) return { ...base, parents: [], units: [], tests: [] };

  const linkedParents = new Set((await loadParents(pool, projectId)).get(id) ?? []);
  const linkedUnits = new Set((await loadAllocations(pool, projectId)).get(id) ?? []);
  const linkedTests = new Set((await pool.query(`SELECT test_id AS t FROM traceability_links WHERE requirement_id = $1 AND test_id IS NOT NULL`, [id])).rows.map((r: { t: string }) => r.t));
  const units = (
    await pool.query(
      `SELECT u.id, u.name, u.level, p.name AS parent FROM software_units u LEFT JOIN software_units p ON p.id = u.parent_unit_id WHERE u.device_id = $1 ORDER BY u.level, u.order_index`,
      [me.deviceId]
    )
  ).rows as { id: string; name: string; level: string; parent: string | null }[];
  const tests = (
    await pool.query(`SELECT id, description, purpose FROM test_cases WHERE project_id = $1 AND (device_id = $2 OR device_id IS NULL) ORDER BY id`, [projectId, me.deviceId])
  ).rows as { id: string; description: string | null; purpose: string | null }[];
  return {
    ...base,
    parents: rows.filter((r) => !r.deviceId && !linkedParents.has(r.id)).map(candidate).filter(written),
    units: units.filter((u) => !linkedUnits.has(u.id)).map((u) => ({ id: u.id, text: `${u.level} ${u.name}${u.parent ? ` (${u.parent} 아래)` : ""}` })),
    tests: tests.filter((t) => !linkedTests.has(t.id)).map((t) => ({ id: t.id, text: [t.description, t.purpose].filter(Boolean).join(" — ") })).filter(written),
  };
}
