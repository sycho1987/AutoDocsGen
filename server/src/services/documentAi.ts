import { z } from "zod";
import { pool } from "../db";
import { notFound, unprocessable } from "../http";
import { arr, ask, blankMarks, Candidate, cut, labelled, Link, nearest, numbers, obj, onlyKnownNumbers, oneOf, reasonText, RefList, refSchema, RULES, squash, str } from "./aiCommon";
import { ChatFn } from "./llmClient";
import { loadMilestoneReadiness, MilestoneCode } from "./milestoneReadiness";

// 문서·검토회의의 AI 도우미(선택 기능, 저장하지 않음): 절 본문 초안, 절 내용 점검, 변경 요약 초안, 요구사항 변경의 영향, 검토회의 예상 질문·요약, 문서 간 모순 찾기.
// 무엇을 비교할지는 서버가 규칙으로 좁히고(바뀐 절, 이어진 항목, 글자가 겹치는 문장), LLM은 판단과 문장만 맡는다.

// ───────────── 문서의 글 읽기 ─────────────

type Payload = Record<string, unknown>;
export interface Passage {
  documentId: string;
  code?: string;
  device?: string | null;
  type?: string;
  doc: string;
  sectionId: string;
  chapterNo: string;
  title: string;
  blockId: string;
  text: string;
  /** 자료에서 자동으로 만든 블록 */
  auto: boolean;
  /** 사람이 고친 블록(양식 예시 그대로가 아님) */
  edited: boolean;
}

const cell = (v: unknown) => (v == null ? "" : String(v));
/** 블록의 글(도식 코드는 빼고 캡션만) */
export function blockText(type: string, raw: unknown): string {
  const p = ((typeof raw === "string" ? JSON.parse(raw) : raw) ?? {}) as Payload;
  const caption = typeof p.caption === "string" ? p.caption : "";
  if (type === "TEXT") return typeof p.markdown === "string" ? p.markdown : "";
  if (type === "TABLE") {
    const cols = Array.isArray(p.columns) ? p.columns.map(cell).join(" | ") : "";
    const rows = Array.isArray(p.rows) ? (p.rows as unknown[]).map((r) => (Array.isArray(r) ? r.map(cell).join(" | ") : "")) : [];
    return [caption, cols, ...rows].filter(Boolean).join("\n");
  }
  return caption;
}

const LATEST = `(SELECT x.id FROM content_block_revisions x WHERE x.block_id = cb.id ORDER BY x.revision_no DESC LIMIT 1)`;

/** 작성 중인 최신 글. where는 고정된 조건문만 넣는다(값은 $1). */
export async function passages(where: "pd.project_id = $1" | "ds.id = $1", id: string): Promise<Passage[]> {
  const rows = (
    await pool.query(
      `SELECT pd.id AS "documentId", pd.document_type_code AS code, d.name AS device, ds.id AS "sectionId", ds.chapter_no AS "chapterNo",
              COALESCE(ds.title_override, ds.title) AS title, cb.id AS "blockId", cb.block_type AS type, r.payload, r.revision_no AS rev, r.author_id AS author
         FROM section_block_bindings sbb
         JOIN document_sections ds ON ds.id = sbb.section_id
         JOIN project_documents pd ON pd.id = ds.project_document_id
         LEFT JOIN devices d ON d.id = pd.device_id
         JOIN content_blocks cb ON cb.id = sbb.block_id
         JOIN content_block_revisions r ON r.id = ${LATEST}
        WHERE ${where} AND pd.status <> 'TAILORED_OUT'
        ORDER BY pd.document_type_code, d.name NULLS FIRST, chapter_sort_key(ds.chapter_no), sbb.order_index`,
      [id]
    )
  ).rows as { documentId: string; code: string; device: string | null; sectionId: string; chapterNo: string; title: string; blockId: string; type: string; payload: unknown; rev: number; author: string | null }[];
  return rows.map((r) => {
    const p = (typeof r.payload === "string" ? JSON.parse(r.payload) : r.payload) as Payload | null;
    return {
      documentId: r.documentId, code: r.code, device: r.device, type: r.type, doc: r.device ? `${r.code}(${r.device})` : r.code, sectionId: r.sectionId, chapterNo: r.chapterNo, title: r.title, blockId: r.blockId,
      text: blockText(r.type, p), auto: Boolean(p?.generator), edited: r.author !== null || Number(r.rev) > 1,
    };
  });
}

export async function sectionInfo(sectionId: string) {
  const s = (
    await pool.query(
      `SELECT ds.chapter_no AS "chapterNo", COALESCE(ds.title_override, ds.title) AS title, st.guidance, pd.project_id AS "projectId", pd.device_id AS "deviceId",
              pd.document_type_code AS code, t.name_kr AS "docName"
         FROM document_sections ds
         JOIN project_documents pd ON pd.id = ds.project_document_id
         JOIN document_type_templates t ON t.code = pd.document_type_code
         LEFT JOIN section_templates st ON st.id = ds.template_section_id
        WHERE ds.id = $1`,
      [sectionId]
    )
  ).rows[0] as { chapterNo: string; title: string; guidance: string | null; projectId: string; deviceId: string | null; code: string; docName: string } | undefined;
  if (!s) throw notFound("절을 찾을 수 없습니다.");
  return s;
}
export const heading = (s: { code: string; docName: string; chapterNo: string; title: string; guidance: string | null }) =>
  `[문서] ${s.code} ${s.docName}\n[절] ${s.chapterNo} ${s.title}\n[작성 안내]\n${cut(s.guidance ?? "(없음)", 3000)}`;

// ───────────── 절 본문 초안 ─────────────

export interface DraftResult {
  markdown: string;
  /** 근거로 준 자료 */
  used: Link[];
}

/** 초안의 근거로 줄 자료: 프로젝트의 구성과, 절의 제목·안내·부탁과 글자가 겹치는 요구사항 */
async function draftFacts(s: Awaited<ReturnType<typeof sectionInfo>>, instruction: string): Promise<{ project: string; facts: Candidate[] }> {
  const p = (await pool.query(`SELECT name, model_no AS "modelNo" FROM projects WHERE id = $1`, [s.projectId])).rows[0] as { name: string; modelNo: string | null };
  const only = <T extends { deviceId: string | null }>(list: T[]) => (s.deviceId ? list.filter((x) => !x.deviceId || x.deviceId === s.deviceId) : list);
  const devices = (await pool.query(`SELECT id, name FROM devices WHERE project_id = $1 ORDER BY id`, [s.projectId])).rows as { id: string; name: string }[];
  const units = only((await pool.query(`SELECT u.id, u.name, u.level, u.device_id AS "deviceId", p.name AS parent FROM software_units u JOIN devices d ON d.id = u.device_id LEFT JOIN software_units p ON p.id = u.parent_unit_id WHERE d.project_id = $1 ORDER BY u.device_id, u.level, u.order_index`, [s.projectId])).rows as { id: string; name: string; level: string; deviceId: string; parent: string | null }[]);
  const reqs = only((await pool.query(`SELECT id, title, description, design_overview AS o, device_id AS "deviceId" FROM requirement_items WHERE project_id = $1 ORDER BY id`, [s.projectId])).rows as { id: string; title: string | null; description: string | null; o: string | null; deviceId: string | null }[]);
  const topic = `${s.title} ${s.guidance ?? ""} ${instruction}`;
  const name = new Map(devices.map((d) => [d.id, d.name]));
  return {
    project: `${p.name}${p.modelNo ? ` (모델번호 ${p.modelNo})` : ""}`,
    facts: [
      ...devices.filter((d) => !s.deviceId || d.id === s.deviceId).slice(0, 15).map((d) => ({ id: d.id, text: `CSCI ${d.name}` })),
      ...nearest(topic, units.map((u) => ({ id: u.name, text: `${u.level} ${u.name} (${name.get(u.deviceId)}${u.parent ? ` > ${u.parent}` : ""})` })), 25),
      ...nearest(topic, reqs.map((r) => ({ id: r.id, text: `요구사항 ${r.id} ${[r.title, r.description, r.o].filter(Boolean).join(" — ")}` })), 25),
    ],
  };
}

export async function draftSection(sectionId: string, instruction: string, chat: ChatFn): Promise<DraftResult> {
  const s = await sectionInfo(sectionId);
  const { project, facts } = await draftFacts(s, instruction);
  const refs = labelled("F", facts);
  const source = `${instruction}\n${project}\n${s.guidance ?? ""}\n${s.chapterNo}\n${facts.map((f) => f.text).join("\n")}`;
  const answer = await ask(
    chat,
    [
      "당신은 국방 소프트웨어 기술문서의 한 절을 처음 쓰도록 돕는 도우미다. 작성 안내에 맞춰 초안을 쓴다.",
      RULES,
      "아래 자료와 사용자의 부탁에 있는 사실만 쓴다. 모르는 값·이름·날짜는 〔응답시간〕처럼 〔〕로 비운다.",
      "markdown: 한국어 문어체(…한다)로 짧게 쓴 본문. 절 제목은 쓰지 않는다. 문단과 '- ' 목록만 쓰고 표·코드·그림은 쓰지 않는다.",
      "used: 본문의 문장에 직접 근거가 된 자료만 기호로 고른다(많아도 8개). reason에는 어느 문장의 근거인지 쓴다.",
    ].join("\n"),
    `${heading(s)}\n\n[프로젝트] ${project}\n\n[자료]\n${refs.lines}\n\n[사용자의 부탁]\n${instruction || "(없음)"}`,
    obj({ markdown: str, used: refSchema(refs.refs) }),
    z.object({ markdown: z.string().trim().min(1).max(20000), used: RefList })
  );
  return { markdown: blankMarks(blankUnknownNumbers(answer.markdown, source)), used: refs.pick(answer.used).slice(0, 8) };
}

/** 자료에 없는 수치(단위가 붙은 것)를 〔값〕으로 비운다. 목록 번호처럼 단위가 없는 숫자는 둔다. */
export function blankUnknownNumbers(text: string, source: string): string {
  const known = new Set(numbers(source));
  return text.replace(/(\d+(?:[.,]\d+)*)(\s*(?:밀리초|초|분|시간|일|주|개월|년|회|개|건|명|대|배|단계|ms|s|Hz|kHz|MHz|GHz|kbps|Mbps|Gbps|bps|KB|MB|GB|TB|mm|cm|m|km|kg|g|V|A|W|%|퍼센트|도|℃)(?![A-Za-z]))/g, (all, n: string, unit: string) => (known.has(n) ? all : `〔값〕${unit}`));
}

// ───────────── 절 내용 점검 ─────────────

export const SECTION_ISSUES = { MISSING: "빠진 내용", MISPLACED: "이 절과 맞지 않음", UNCLEAR: "모호한 설명", CONTRADICTION: "절 안의 모순" } as const;
type SectionIssue = keyof typeof SECTION_ISSUES;
const SECTION_ISSUE_KINDS = Object.keys(SECTION_ISSUES) as [SectionIssue, ...SectionIssue[]];
export interface CheckResult {
  issues: { kind: SectionIssue; label: string; quote: string; reason: string }[];
}

export async function checkSection(sectionId: string, chat: ChatFn): Promise<CheckResult> {
  const s = await sectionInfo(sectionId);
  const text = (await passages("ds.id = $1", sectionId)).map((p) => p.text).filter((t) => t.trim()).join("\n\n");
  if (!text) throw unprocessable("이 절에 점검할 글이 없습니다.");
  const shown = text.slice(0, 12000);
  const answer = await ask(
    chat,
    [
      "당신은 국방 소프트웨어 기술문서를 검토하는 도우미다. 절의 내용이 작성 안내에 맞는지 본다.",
      RULES,
      "issues의 kind: MISSING(작성 안내가 요구하는데 없음), MISPLACED(이 절에 쓸 내용이 아님), UNCLEAR(읽는 사람마다 다르게 이해할 설명), CONTRADICTION(절 안에서 서로 어긋남).",
      "quote는 문제가 되는 부분을 본문에서 글자 그대로 옮긴다. MISSING이면 빈 문자열.",
      "reason에는 무엇을 확인하거나 보완할지 쓴다. 작성 안내에 없는 것을 요구하지 않는다. 문체·맞춤법·서식은 지적하지 않는다. 그림은 캡션만 보이므로 그림이 없다고 하지 않는다.",
    ].join("\n"),
    `${heading(s)}\n\n[본문]\n${shown}${text.length > shown.length ? "\n(뒤는 생략 — 생략된 부분에 있을 수 있는 것을 빠졌다고 하지 않는다)" : ""}`,
    obj({ issues: arr(obj({ kind: oneOf(SECTION_ISSUE_KINDS), quote: str, reason: str })) }),
    z.object({ issues: z.array(z.object({ kind: z.enum(SECTION_ISSUE_KINDS), quote: z.string(), reason: reasonText })).max(50) })
  );
  return {
    issues: answer.issues.flatMap((i): CheckResult["issues"] => {
      const quote = i.quote.trim();
      if (i.kind === "MISSING") return s.guidance ? [{ kind: i.kind, label: SECTION_ISSUES[i.kind], quote: "", reason: i.reason }] : [];
      return quote && text.includes(quote) ? [{ kind: i.kind, label: SECTION_ISSUES[i.kind], quote: cut(quote, 300), reason: i.reason }] : [];
    }).slice(0, 10),
  };
}

// ───────────── 변경 요약 초안 ─────────────

export interface SectionChange {
  chapterNo: string;
  title: string;
  before: string;
  after: string;
  /** 확정 뒤에 생긴 절(구성에서 자동으로 만든 절 포함) */
  added: boolean;
}
export interface SummaryResult {
  summary: string;
  baseVersion: string;
  sections: { chapterNo: string; title: string }[];
}

/** 마지막 확정 버전과 지금 내용이 다른 절 */
export async function changedSections(documentId: string): Promise<{ baseVersion: string; changes: SectionChange[] }> {
  const base = (await pool.query(`SELECT id, version_no AS no FROM document_versions WHERE project_document_id = $1 ORDER BY created_at DESC, version_no DESC LIMIT 1`, [documentId])).rows[0] as { id: string; no: string } | undefined;
  if (!base) throw unprocessable("비교할 확정 버전이 없습니다. 첫 버전의 변경 요약은 '신규 제정'처럼 직접 적으세요.");
  type Row = { sectionId: string; chapterNo: string; title: string; blockId: string; type: string; revisionId: string; payload: unknown };
  const COLS = `ds.id AS "sectionId", ds.chapter_no AS "chapterNo", COALESCE(ds.title_override, ds.title) AS title, cb.id AS "blockId", cb.block_type AS type, r.id AS "revisionId", r.payload`;
  const before = (await pool.query(`SELECT ${COLS} FROM document_version_snapshots v JOIN document_sections ds ON ds.id = v.section_id JOIN content_blocks cb ON cb.id = v.block_id JOIN content_block_revisions r ON r.id = v.block_revision_id WHERE v.document_version_id = $1 ORDER BY chapter_sort_key(ds.chapter_no), v.order_index`, [base.id])).rows as Row[];
  const after = (await pool.query(`SELECT ${COLS} FROM section_block_bindings sbb JOIN document_sections ds ON ds.id = sbb.section_id JOIN content_blocks cb ON cb.id = sbb.block_id JOIN content_block_revisions r ON r.id = ${LATEST} WHERE ds.project_document_id = $1 ORDER BY chapter_sort_key(ds.chapter_no), sbb.order_index`, [documentId])).rows as Row[];
  const key = (r: Row) => `${r.sectionId}:${r.blockId}`;
  const old = new Map(before.map((r) => [key(r), r]));
  const now = new Map(after.map((r) => [key(r), r]));
  const known = new Set(before.map((r) => r.sectionId));
  const bySection = new Map<string, SectionChange>();
  const add = (r: Row, b: Row | undefined, a: Row | undefined) => {
    const c = bySection.get(r.sectionId) ?? bySection.set(r.sectionId, { chapterNo: r.chapterNo, title: r.title, before: "", after: "", added: !known.has(r.sectionId) }).get(r.sectionId)!;
    const lines = (x: Row | undefined) => (x ? blockText(x.type, x.payload).split("\n") : []);
    const [bl, al] = [lines(b), lines(a)];
    const note = r.type === "DIAGRAM" || r.type === "IMAGE" ? `(${r.type === "IMAGE" ? "그림" : "도식"} 바뀜)\n` : "";
    c.before += b ? `${bl.filter((l) => !al.includes(l)).join("\n")}\n` : "";
    c.after += a ? `${note}${al.filter((l) => !bl.includes(l)).join("\n")}\n` : "";
  };
  for (const r of after) if (old.get(key(r))?.revisionId !== r.revisionId) add(r, old.get(key(r)), r);
  for (const r of before) if (!now.has(key(r))) add(r, r, undefined);
  return { baseVersion: base.no, changes: [...bySection.values()].map((c) => ({ ...c, before: c.before.trim(), after: c.after.trim() })).filter((c) => c.before || c.after) };
}

export async function summarizeChanges(documentId: string, chat: ChatFn): Promise<SummaryResult> {
  const { baseVersion, changes } = await changedSections(documentId);
  if (!changes.length) throw unprocessable(`${baseVersion}에서 바뀐 내용이 없습니다.`);
  // 고친 절은 앞뒤 글을, 새로 생긴 절은 이름만 준다(CSU를 더하면 절이 수십 개 생겨 고친 내용을 덮는다).
  const edited = changes.filter((c) => !c.added).slice(0, 30);
  const added = changes.filter((c) => c.added);
  const each = Math.max(150, Math.floor(10000 / Math.max(1, edited.length) / 2));
  const source = [
    ...edited.map((c) => `## 고친 절 ${c.chapterNo} ${c.title}\n전: ${cut(c.before, each) || "(없음)"}\n후: ${cut(c.after, each) || "(삭제)"}`),
    ...(added.length ? [`## 새로 생긴 절 ${added.length}개\n${added.slice(0, 40).map((c) => `${c.chapterNo} ${c.title}`).join(", ")}`] : []),
  ].join("\n\n");
  // 절을 하나도 대지 않는 요약("바뀐 절에 대한 요약입니다")은 다시 쓰게 한다.
  // 바뀐 절의 상위 절 번호("4.1.1")와 개수는 지어낸 수치가 아니다.
  const chapters = changes.flatMap((c) => c.chapterNo.split(".").map((_, i, parts) => parts.slice(0, i + 1).join(".")));
  const known = [source, baseVersion, ...chapters, changes.length, edited.length, added.length].join(" ");
  const names = changes.flatMap((c) => [c.title, c.chapterNo.split(".").slice(0, 2).join(".")]);
  const answer = await ask(
    chat,
    [
      "당신은 문서 개정이력의 변경 요약을 쓰도록 돕는 도우미다.",
      RULES,
      "summary: 무엇이 바뀌었는지 개정이력 표에 넣을 한 줄(150자 이내). 중요한 변경부터 '절 번호 + 무엇을 추가/변경/삭제'로 쓴다. 고친 절을 먼저 쓰고 새로 생긴 절은 묶어서 쓴다. 바뀐 이유는 자료에 없으므로 쓰지 않는다.",
      "예: 2.4 보안 방안의 접속 절차 변경, 4.1에 구성요소별 설계 절 추가",
    ].join("\n"),
    `[${baseVersion}에서 바뀐 절 ${changes.length}개]\n${source}`,
    obj({ summary: str }),
    z.object({ summary: z.string().trim().min(1).refine((s) => names.some((n) => s.includes(n)), "바뀐 절의 번호나 제목이 없다").refine((s) => onlyKnownNumbers(s, known), "바뀐 내용에 없는 수치가 있다") })
  );
  return { summary: cut(squash(answer.summary), 300), baseVersion, sections: changes.map(({ chapterNo, title }) => ({ chapterNo, title })) };
}

// ───────────── 요구사항 변경의 영향 ─────────────

export interface ImpactResult {
  items: (Link & { kind: "requirement" | "unit" | "test" | "section"; documentId?: string; sectionId?: string })[];
}

/** 시험 명세(JSON)의 글만 */
const specText = (raw: string | null) => {
  const out: string[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === "string" && v.trim()) out.push(v.trim());
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  if (raw) walk(JSON.parse(raw));
  return out.join(" / ");
};

/** 저장된 요구사항과 화면에 고쳐 적은 글을 견주어, 이어진 항목과 손으로 쓴 문서 절 가운데 다시 볼 것을 고른다. */
export async function reviewImpact(projectId: string, id: string, draft: { title: string; description: string }, chat: ChatFn): Promise<ImpactResult> {
  const me = (await pool.query(`SELECT title, description FROM requirement_items WHERE id = $1 AND project_id = $2`, [id, projectId])).rows[0] as { title: string | null; description: string | null } | undefined;
  if (!me) throw notFound("요구사항을 찾을 수 없습니다.");
  const before = { title: me.title ?? "", description: me.description ?? "" };
  if (squash(before.title) === squash(draft.title) && squash(before.description) === squash(draft.description)) throw unprocessable("저장된 글과 같아 견줄 변경이 없습니다. 제목이나 본문을 고친 뒤 저장하기 전에 누르세요.");
  type Item = ImpactResult["items"][number];
  const items = new Map<string, Item>();
  const put = (kind: Item["kind"], ref: string, text: string, extra: Partial<Item> = {}) => void items.set(`${kind}:${ref}`, { kind, id: ref, text, reason: "", ...extra });
  const related = (
    await pool.query(
      `SELECT DISTINCT r.id, r.title, r.description FROM requirement_items r JOIN requirement_parents rp ON (rp.requirement_id = r.id AND rp.parent_requirement_id = $1) OR (rp.parent_requirement_id = r.id AND rp.requirement_id = $1) ORDER BY r.id`,
      [id]
    )
  ).rows as { id: string; title: string | null; description: string | null }[];
  for (const r of related) put("requirement", r.id, [r.title, r.description].filter(Boolean).join(" — "));
  const links = (
    await pool.query(
      `SELECT d.id AS design, d.description AS "designText", u.name AS unit, t.id AS test, t.description AS "testText", t.purpose, CAST(t.test_spec AS TEXT) AS spec
         FROM traceability_links l LEFT JOIN design_items d ON d.id = l.design_id LEFT JOIN software_units u ON u.id = d.software_unit_id LEFT JOIN test_cases t ON t.id = l.test_id WHERE l.requirement_id = $1`,
      [id]
    )
  ).rows as { design: string | null; designText: string | null; unit: string | null; test: string | null; testText: string | null; purpose: string | null; spec: string | null }[];
  for (const l of links) {
    if (l.design) put("unit", l.design, l.unit ?? l.designText ?? l.design);
    if (l.test) put("test", l.test, [l.testText, l.purpose, specText(l.spec)].filter(Boolean).join(" — "));
  }
  // 자동 생성 블록은 저장하면 따라 바뀌므로 사람이 쓴 글만 본다.
  const topic = `${before.title} ${before.description} ${draft.title} ${draft.description}`;
  const written = (await passages("pd.project_id = $1", projectId)).filter((p) => !p.auto && p.edited && p.text.trim());
  const mention = written.filter((p) => p.text.includes(id));
  const near = nearest(topic, written.filter((p) => !p.text.includes(id)).map((p) => ({ id: p.blockId + p.sectionId, text: p.text })), 12);
  const nearIds = new Set(near.map((n) => n.id));
  for (const p of [...mention.slice(0, 12), ...written.filter((w) => nearIds.has(w.blockId + w.sectionId))]) put("section", p.sectionId, `${p.doc} ${p.chapterNo} ${p.title}: ${p.text}`, { documentId: p.documentId, sectionId: p.sectionId });
  if (!items.size) return { items: [] };
  const refs = labelled("I", [...items].slice(0, 50).map(([key, i]) => ({ id: key, text: i.text })));
  const answer = await ask(
    chat,
    [
      "당신은 요구사항 변경의 영향을 살피는 도우미다. 요구사항이 바뀌면 내용을 다시 확인해야 할 항목을 고른다.",
      RULES,
      "affected: 바뀐 부분 때문에 내용이 어긋날 수 있는 항목만 고른다. 주제가 같기만 하면 고르지 않는다. reason에는 무엇을 확인할지 쓴다.",
    ].join("\n"),
    `[요구사항 ${id}]\n바꾸기 전: ${before.title} — ${before.description}\n바꾼 뒤: ${draft.title} — ${draft.description}\n\n[항목]\n${refs.lines}`,
    obj({ affected: refSchema(refs.refs) }),
    z.object({ affected: RefList })
  );
  return { items: refs.pick(answer.affected).map((a) => ({ ...items.get(a.id)!, text: a.text, reason: a.reason })).slice(0, 20) };
}

// ───────────── 검토회의 예상 질문·요약 ─────────────

export interface QuestionsResult {
  summary: string[];
  questions: { question: string; about: string; prepare: string }[];
}

export async function reviewQuestions(projectId: string, code: MilestoneCode, chat: ChatFn): Promise<QuestionsResult> {
  const m = (await loadMilestoneReadiness(pool, projectId)).find((x) => x.code === code);
  if (!m) throw notFound("이 프로젝트에서 열지 않는 검토회의입니다.");
  const system = code === "SRR" || code === "SFR";
  const reqs = (
    await pool.query(
      `SELECT id, title, description, design_overview AS o, design_decisions AS d FROM requirement_items WHERE project_id = $1 AND ${system ? "device_id IS NULL" : "device_id IS NOT NULL"} ORDER BY id`,
      [projectId]
    )
  ).rows as { id: string; title: string | null; description: string | null; o: string | null; d: string | null }[];
  const design = code === "PDR" || code === "CDR";
  const tests = code === "TRR" ? ((await pool.query(`SELECT id, description, purpose, status FROM test_cases WHERE project_id = $1 ORDER BY id`, [projectId])).rows as { id: string; description: string | null; purpose: string | null; status: string }[]) : [];
  const facts: Candidate[] = [
    ...m.findings.map((f) => ({ id: f.message, text: `준비도 ${f.severity === "error" ? "미비" : "확인"}: ${f.message} (${f.count}건${f.items[0] && f.items[0] !== "-" ? `: ${f.items.slice(0, 8).join(", ")}` : ""})` })),
    ...reqs.slice(0, 40).map((r) => ({ id: r.id, text: `${r.id} ${[r.title, r.description, ...(design ? [r.o, r.d] : [])].filter(Boolean).join(" — ")}` })),
    ...tests.slice(0, 30).map((t) => ({ id: t.id, text: `${t.id} ${[t.description, t.purpose].filter(Boolean).join(" — ")}` })),
  ];
  if (!reqs.length && !tests.length) throw unprocessable("이 회의에서 볼 요구사항·시험 자료가 아직 없습니다.");
  const refs = labelled("M", facts);
  const source = `${facts.map((f) => f.text).join("\n")} ${m.findings.length} ${reqs.length} ${tests.length}`;
  const answer = await ask(
    chat,
    [
      `당신은 ${m.name}(${code})를 준비하는 발표자를 돕는 도우미다.`,
      RULES,
      "summary: 발표 첫머리에 말할 핵심 3~5개. 자료에 있는 사실만 한 문장씩 쓴다.",
      "questions: 검토위원이 물을 만한 질문 5~8개. ref는 질문의 근거가 된 자료의 기호, prepare는 미리 확인하거나 준비할 것 한 문장. 답을 지어내지 않는다.",
    ].join("\n"),
    `[검토 대상] ${m.docs.join(", ")}\n[자료: 요구사항 ${reqs.length}건${tests.length ? `, 시험 ${tests.length}건` : ""}]\n${refs.lines}`,
    obj({ summary: arr(str), questions: arr(obj({ ref: oneOf(refs.refs), question: str, prepare: str })) }),
    z.object({ summary: z.array(reasonText).max(20), questions: z.array(z.object({ ref: z.string(), question: reasonText, prepare: reasonText })).max(30) })
  );
  return {
    summary: answer.summary.filter((s) => s && onlyKnownNumbers(s, source)).slice(0, 5),
    questions: answer.questions.flatMap((x) => {
      const about = refs.pick([{ ref: x.ref, reason: "" }])[0];
      return about && x.question ? [{ question: x.question, about: about.id, prepare: x.prepare }] : [];
    }).slice(0, 8),
  };
}

// ───────────── 문서 간 모순 찾기 ─────────────

interface Sentence {
  passage: Passage;
  text: string;
  grams: Set<string>;
}
export interface Place {
  doc: string;
  documentId: string;
  sectionId: string;
  chapterNo: string;
  title: string;
  quote: string;
}
export interface ConsistencyResult {
  /** 견준 문장 쌍의 수와, 한도 때문에 견주지 못한 수 */
  compared: number;
  skipped: number;
  conflicts: { a: Place; b: Place; reason: string }[];
}
export const MAX_PAIRS = 48;
const BATCH = 12;

const gramsOf = (s: string) => {
  const t = s.replace(/[^\p{L}]/gu, ""); // 수치는 빼고 견준다(수치만 다른 문장을 같은 대상으로 본다)
  return new Set(Array.from({ length: Math.max(0, t.length - 1) }, (_, i) => t.slice(i, i + 2)));
};

/** 서로 다른 문서에서 같은 대상을 말하는 듯한(글자가 많이 겹치는) 문장 쌍. 똑같은 문장은 뺀다. 수치가 다른 쌍을 앞에 둔다. */
export function similarPairs(list: Passage[], max = MAX_PAIRS): { pairs: [Sentence, Sentence][]; skipped: number } {
  const seen = new Set<string>();
  const sentences: Sentence[] = [];
  for (const passage of list) {
    for (const raw of passage.text.split(/\n|(?<=다\.)\s+/)) {
      const text = squash(raw.replace(/^[\s\-*○·#|]+/, ""));
      const key = `${passage.documentId}:${text}`;
      if (text.length < 12 || text.length > 400 || seen.has(key)) continue;
      seen.add(key);
      const grams = gramsOf(text);
      if (grams.size >= 8) sentences.push({ passage, text, grams });
    }
  }
  const index = new Map<string, number[]>();
  sentences.forEach((s, i) => s.grams.forEach((g) => void (index.get(g) ?? index.set(g, []).get(g)!).push(i)));
  const found: { pair: [Sentence, Sentence]; score: number }[] = [];
  const texts = new Set<string>();
  sentences.forEach((s, i) => {
    const shared = new Map<number, number>();
    for (const g of s.grams) {
      const at = index.get(g)!;
      if (at.length > 400) continue; // 너무 흔한 글자는 세지 않는다
      for (const j of at) if (j > i) shared.set(j, (shared.get(j) ?? 0) + 1);
    }
    for (const [j, n] of shared) {
      const t = sentences[j];
      if (t.passage.documentId === s.passage.documentId || t.text === s.text) continue;
      const overlap = n / Math.min(s.grams.size, t.grams.size);
      const key = [s.text, t.text].sort().join("\u0000");
      if (overlap < 0.5 || texts.has(key)) continue;
      texts.add(key);
      const [x, y] = [numbers(s.text).join(), numbers(t.text).join()];
      found.push({ pair: [s, t], score: overlap + (x && y && x !== y ? 1 : 0) });
    }
  });
  found.sort((a, b) => b.score - a.score);
  return { pairs: found.slice(0, max).map((f) => f.pair), skipped: Math.max(0, found.length - max) };
}

export async function findConflicts(projectId: string, chat: ChatFn, cancelled: () => boolean = () => false): Promise<ConsistencyResult> {
  const { pairs, skipped } = similarPairs((await passages("pd.project_id = $1", projectId)).filter((p) => p.edited && !p.auto));
  const conflicts: ConsistencyResult["conflicts"] = [];
  const place = (s: Sentence): Place => ({ doc: s.passage.doc, documentId: s.passage.documentId, sectionId: s.passage.sectionId, chapterNo: s.passage.chapterNo, title: s.passage.title, quote: s.text });
  for (let i = 0; i < pairs.length && !cancelled(); i += BATCH) {
    const batch = new Map(pairs.slice(i, i + BATCH).map((p, n) => [`C${n + 1}`, p]));
    const answer = await ask(
      chat,
      [
        "당신은 여러 기술문서가 서로 어긋나는 곳을 찾는 도우미다. 문장 쌍마다 같은 대상을 서로 다르게 말하는지 본다.",
        RULES,
        "conflicts: 두 문장이 함께 참일 수 없는 쌍만 고른다(같은 대상의 수치·조건·이름이 다름). 대상이 다르거나, 한쪽이 더 자세할 뿐이거나, 표현만 다르면 고르지 않는다.",
        "reason에는 무엇이 어떻게 다른지 쓴다.",
      ].join("\n"),
      [...batch].map(([ref, [a, b]]) => `${ref}\n  가(${a.passage.doc} ${a.passage.chapterNo} ${a.passage.title}): ${a.text}\n  나(${b.passage.doc} ${b.passage.chapterNo} ${b.passage.title}): ${b.text}`).join("\n"),
      obj({ conflicts: refSchema([...batch.keys()]) }),
      z.object({ conflicts: RefList })
    );
    for (const c of answer.conflicts) {
      const pair = batch.get(c.ref.trim());
      if (!pair) continue;
      batch.delete(c.ref.trim());
      conflicts.push({ a: place(pair[0]), b: place(pair[1]), reason: c.reason });
    }
  }
  return { compared: pairs.length, skipped, conflicts };
}
