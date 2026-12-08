import { z } from "zod";
import { pool } from "../db";
import { unprocessable } from "../http";
import { arr, ask, bigrams, Candidate, cut, labelled, obj, oneOf, onlyKnownNumbers, RULES, squash, str } from "./aiCommon";
import { passages } from "./documentText";
import { ChatFn } from "./llmClient";
import type { SearchHit } from "./search";

// 문서에 묻기(선택 기능, 저장하지 않음): 서버가 질문과 가까운 글을 고르고, LLM은 그 글만으로 답하며 근거를 댄다. 근거를 대지 못한 답은 버린다.

export interface AskResult {
  /** 찾지 못했으면 빈 글자 */
  answer: string;
  sources: SearchHit[];
}

/** 긴 글을 줄 단위로 나눈다(표는 첫 줄의 머리글을 조각마다 붙이지 않고 절 이름으로 알아보게 한다). */
function pieces(text: string, size = 700): string[] {
  const out: string[] = [];
  for (const line of text.split("\n").map((l) => l.trim()).filter(Boolean)) {
    const last = out[out.length - 1];
    if (last !== undefined && last.length + line.length < size) out[out.length - 1] = `${last}\n${line}`;
    else out.push(cut(line, size));
  }
  return out;
}

/** 질문과 가까운 자료: 두 글자씩 겹치는 정도. "요구사항"처럼 어디에나 있는 글자는 가볍게, 드문 글자는 무겁게 본다. */
export function rankPassages(question: string, list: Candidate[], max: number): Candidate[] {
  const grams = (s: string) => bigrams(s.toLowerCase());
  const asked = grams(question);
  const docs = list.map((c) => grams(c.text));
  const weight = new Map([...asked].map((g) => [g, Math.log(1 + list.length / (1 + docs.filter((d) => d.has(g)).length))]));
  return list
    .map((c, i) => ({ c, s: [...asked].reduce((sum, g) => sum + (docs[i].has(g) ? weight.get(g)! : 0), 0) / Math.pow(docs[i].size + 20, 0.25) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, max)
    .map((x) => x.c);
}

/** 자료의 2027.03.29를 답에서 2027년 3월 29일로 써도 되게 날짜를 나누어 더한다. */
export const withDateParts = (text: string) => `${text}\n${(text.match(/\d{4}[.-]\d{1,2}(?:[.-]\d{1,2})?/g) ?? []).map((d) => d.split(/[.-]/).flatMap((n) => [n, String(Number(n))]).join(" ")).join(" ")}`;

export async function askDocuments(projectId: string, question: string, documentId: string | undefined, chat: ChatFn): Promise<AskResult> {
  const hits = new Map<string, SearchHit>();
  const list: Candidate[] = [];
  const add = (text: string, hit: SearchHit) => {
    const id = String(list.length);
    list.push({ id, text });
    hits.set(id, hit);
  };
  const seen = new Set<string>(); // 여러 문서가 함께 쓰는 글은 한 번만
  for (const p of await passages("pd.project_id = $1", projectId)) {
    if (documentId && p.documentId !== documentId) continue;
    if (!p.edited && !p.auto) continue; // 손대지 않은 양식 예시는 이 사업의 내용이 아니다
    for (const t of pieces(p.text)) {
      if (seen.has(t) || t.length < 10) continue; // "시험 전" 같은 짧은 글은 답이 되지 않는다
      seen.add(t);
      const field = p.type === "TEXT" ? "본문" : p.type === "TABLE" ? "표" : "캡션";
      add(`[${p.doc} ${p.chapterNo} ${p.title}] ${t}`, { kind: "document", documentId: p.documentId, documentTypeCode: p.code!, deviceName: p.device ?? null, sectionId: p.sectionId, chapterNo: p.chapterNo, sectionTitle: p.title, blockId: p.blockId, field, snippet: cut(squash(t), 160), count: 1 });
    }
  }
  if (!documentId) {
    const reqs = (await pool.query(`SELECT id, title, description, source, design_overview AS o, design_decisions AS d, device_id AS "deviceId" FROM requirement_items WHERE project_id = $1 ORDER BY id`, [projectId])).rows as Record<string, string | null>[];
    for (const r of reqs) {
      const t = [r.title, r.description, r.o, r.d, r.source && `출처: ${r.source}`].filter(Boolean).join(" — ");
      if (t) add(`[요구사항 ${r.id}] ${cut(t, 900)}`, { kind: "requirement", id: r.id!, tab: r.deviceId ? "software" : "system", field: "요구사항", snippet: cut(squash(t), 160), count: 1 });
    }
    const tests = (await pool.query(`SELECT id, description, purpose, result_summary AS s, status FROM test_cases WHERE project_id = $1 ORDER BY id`, [projectId])).rows as Record<string, string | null>[];
    for (const r of tests) {
      const t = [r.description, r.purpose, r.s].filter(Boolean).join(" — ");
      if (t) add(`[시험 ${r.id}] ${cut(t, 900)}`, { kind: "test", id: r.id!, tab: "test", field: "시험", snippet: cut(squash(t), 160), count: 1 });
    }
  }
  if (!list.length) throw unprocessable("찾아볼 글이 없습니다. 작성한 문서나 요구사항이 있어야 합니다.");
  const refs = labelled("S", rankPassages(question, list, 14), 1000);
  if (!refs.refs.length) return { answer: "", sources: [] };
  const known = withDateParts(`${question}\n${refs.lines}`);
  const answer = await ask(
    chat,
    [
      "당신은 작성 중인 문서에서 답을 찾아 주는 도우미다. 아래 자료에 적힌 것만으로 질문에 답한다.",
      RULES,
      "answer: 한국어로 짧게(다섯 문장 이내). 자료마다 내용이 다르면 다르다고 쓴다. 자료에 답이 없으면 빈 문자열로 둔다.",
      "sources: 답의 근거가 된 자료의 기호(S1 등)만 넣는다. 답 안에는 기호를 쓰지 않는다.",
    ].join("\n"),
    `[질문] ${question}\n\n[자료]\n${refs.lines}`,
    obj({ answer: str, sources: arr(oneOf(refs.refs)) }),
    z.object({ answer: z.string().max(5000), sources: z.array(z.string()).max(50) }).refine((a) => onlyKnownNumbers(a.answer, known), "자료에 없는 수치가 있다. 자료의 수치만 쓴다.")
  );
  const sources = refs.pick(answer.sources.map((ref) => ({ ref, reason: "" }))).slice(0, 6).map((s) => hits.get(s.id)!);
  // 근거를 대지 못한 답은 보여 주지 않는다.
  return sources.length && answer.answer.trim() ? { answer: answer.answer.trim().replace(/\s*[([]S\d+(?:,\s*S\d+)*[)\]]/g, ""), sources } : { answer: "", sources: [] };
}
