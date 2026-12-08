import { useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import { api } from "../../api/client";
import { AiFeature, AiProgress } from "../../components/AiFeature";
import { useAiRequest } from "../../lib/useAi";

// 요구사항 명세 창의 AI 도우미(선택 기능): 문장·분류 검토, 추적 후보 찾기, 변경의 영향. 기능마다 켜고 끈다.
// 누를 때만 LLM에 묻고, 제안은 하나씩 적용하거나 넘긴다. 적용은 명세 창의 칸을 채울 뿐이고 창의 "저장"을 눌러야 저장된다.
type Kind = "issue" | "duplicate" | "subcategory" | "methods" | "parent" | "unit" | "test" | "impact";
interface Link {
  id: string;
  text: string;
  reason: string;
}
interface Quality {
  model: string;
  issues: { kind: string; label: string; quote: string; reason: string; replacement: string | null }[];
  duplicates: Link[];
  subcategory: { code: string; label: string; reason: string } | null;
  methods: { codes: string[]; label: string; reason: string } | null;
}
interface Trace {
  model: string;
  parents: Link[];
  units: Link[];
  tests: Link[];
}
interface Impact {
  model: string;
  items: (Link & { kind: "requirement" | "unit" | "test" | "section"; documentId?: string; sectionId?: string })[];
}
interface Suggestion {
  key: string;
  kind: Kind;
  badge: string;
  text: string;
  reason: string;
  /** 없으면 알려 주기만 한다 */
  apply?: () => boolean;
  /** 그 문서 절로 가는 주소(새 창) */
  href?: string;
}
export interface AiApply {
  /** 제목·본문의 인용을 바꾼다. 그 사이 글이 바뀌어 인용이 없으면 false */
  replaceText: (quote: string, replacement: string) => boolean;
  setSubcategory: (code: string) => void;
  setMethods: (codes: string[]) => void;
  addParent: (id: string) => void;
  addUnit: (id: string) => void;
  addTest: (id: string) => void;
}

const always = (f: () => void) => () => {
  f();
  return true;
};

function qualitySuggestions(r: Quality, a: AiApply): Suggestion[] {
  const { subcategory, methods } = r;
  return [
    ...r.issues.map((i, n): Suggestion => {
      const replacement = i.replacement;
      return {
        key: `issue:${n}`,
        kind: "issue",
        badge: i.label,
        text: replacement === null ? `“${i.quote}”` : `“${i.quote}” → “${replacement}”`,
        reason: i.reason,
        apply: replacement === null ? undefined : () => a.replaceText(i.quote, replacement),
      };
    }),
    ...r.duplicates.map((d): Suggestion => ({ key: `duplicate:${d.id}`, kind: "duplicate", badge: "겹치는 요구사항", text: `${d.id} ${d.text}`, reason: d.reason })),
    ...(subcategory ? [{ key: "subcategory", kind: "subcategory" as const, badge: "세부 구분", text: subcategory.label, reason: subcategory.reason, apply: always(() => a.setSubcategory(subcategory.code)) }] : []),
    ...(methods ? [{ key: "methods", kind: "methods" as const, badge: "검증 방법", text: methods.label, reason: methods.reason, apply: always(() => a.setMethods(methods.codes)) }] : []),
  ];
}
function traceSuggestions(r: Trace, a: AiApply): Suggestion[] {
  const links = (kind: Kind, badge: string, list: Link[], add: (id: string) => void, showId: boolean): Suggestion[] =>
    list.map((l) => ({ key: `${kind}:${l.id}`, kind, badge, text: showId ? `${l.id} ${l.text}` : l.text, reason: l.reason, apply: always(() => add(l.id)) }));
  return [...links("parent", "상위 요구사항", r.parents, a.addParent, true), ...links("unit", "설계 할당", r.units, a.addUnit, false), ...links("test", "시험", r.tests, a.addTest, true)];
}
const IMPACT_LABEL = { requirement: "이어진 요구사항", unit: "설계", test: "시험", section: "문서" } as const;
const impactSuggestions = (r: Impact, projectId: string): Suggestion[] =>
  r.items.map((i) => ({
    key: `impact:${i.kind}:${i.id}`,
    kind: "impact",
    badge: IMPACT_LABEL[i.kind],
    text: i.kind === "section" || i.text.startsWith(i.id) ? i.text : `${i.id} ${i.text}`,
    reason: i.reason,
    href: i.kind === "section" ? `/projects/${projectId}/documents/${i.documentId}?section=${i.sectionId}` : undefined,
  }));

export function RequirementAiPanel({ projectId, requirementId, title, description, system, changed, apply }: {
  projectId: string;
  requirementId: string;
  /** 지금 창에 적힌 글(저장 전이어도 이 글을 검토한다) */
  title: string;
  description: string;
  /** 체계 요구사항이면 추적 후보를 찾지 않는다 */
  system: boolean;
  /** 저장된 제목·본문과 다른지(변경의 영향을 볼 수 있는지) */
  changed: boolean;
  apply: AiApply;
}) {
  const base = `/projects/${projectId}/requirements/${encodeURIComponent(requirementId)}`;
  const quality = useAiRequest<Quality>();
  const trace = useAiRequest<Trace>();
  const impact = useAiRequest<Impact>();
  const empty = !title.trim() && !description.trim();
  const texts = { title, description };
  const button = (label: string, r: { running: boolean }, disabled: boolean, onClick: () => void) => (
    <div>
      <button type="button" className="btn btn-tertiary" disabled={r.running || disabled} onClick={onClick}>
        {label}
      </button>
    </div>
  );
  return (
    <section className="stack gap-2" aria-label="AI 도우미">
      <AiFeature feature="requirement-quality" label="AI 문장·분류 검토" sends="이 요구사항과 견줄 다른 요구사항의 글">
        {button("문장·분류 검토", quality, empty, () => void quality.request(`${base}/ai-review`, { aspect: "quality", ...texts }))}
        <AiProgress {...quality} />
        {quality.result && <Suggestions key={JSON.stringify(quality.result)} base={base} model={quality.result.model} list={qualitySuggestions(quality.result, apply)} />}
      </AiFeature>
      {!system && (
        <AiFeature feature="requirement-trace" label="AI 추적 후보 찾기" sends="이 요구사항과 체계 요구사항·CSC/CSU·시험의 이름과 글">
          {button("추적 후보 찾기", trace, empty, () => void trace.request(`${base}/ai-review`, { aspect: "trace", ...texts }))}
          <AiProgress {...trace} />
          {trace.result && <Suggestions key={JSON.stringify(trace.result)} base={base} model={trace.result.model} list={traceSuggestions(trace.result, apply)} />}
        </AiFeature>
      )}
      <AiFeature feature="change-impact" label="AI 변경 영향 보기" sends="고치기 전후의 요구사항과, 이어진 항목·관련 문서 절의 글">
        {button("변경 영향 보기", impact, empty || !changed, () => void impact.request(`${base}/ai-impact`, texts))}
        {!changed && <span className="hint">제목이나 본문을 고친 뒤, 저장하기 전에 누르면 다시 확인할 설계·시험·문서 절을 찾습니다.</span>}
        <AiProgress {...impact} />
        {impact.result && <Suggestions key={JSON.stringify(impact.result)} base={base} model={impact.result.model} list={impactSuggestions(impact.result, projectId)} />}
      </AiFeature>
    </section>
  );
}

function Suggestions({ base, model, list }: { base: string; model: string; list: Suggestion[] }) {
  const [decided, setDecided] = useState<Record<string, "applied" | "dismissed">>({});
  const [error, setError] = useState<string | null>(null);
  function decide(s: Suggestion, decision: "applied" | "dismissed") {
    if (decision === "applied" && s.apply && !s.apply()) {
      setError("그 사이 글이 바뀌어 적용할 곳을 찾지 못했습니다. 직접 고치거나 다시 검토하세요.");
      return;
    }
    setError(null);
    setDecided((d) => ({ ...d, [s.key]: decision }));
    // 적용·넘김의 수만 남긴다. 실패해도 작성에는 영향이 없다.
    void api.post(`${base}/ai-decisions`, { kind: s.kind, decision }).catch(() => undefined);
  }
  if (list.length === 0) return <p role="status">제안할 것이 없습니다({model}). 문제가 없다는 보증은 아닙니다.</p>;
  return (
    <>
      <p role="status" className="hint">제안 {list.length}건 · {model}{list.some((s) => s.apply) && " · 적용한 것은 이 창의 저장을 눌러야 저장됩니다."}</p>
      {error && <div role="alert" className="banner banner-danger">{error}</div>}
      <ul className="ai-list stack gap-1" aria-label="AI 제안">
        {list.map((s) => (
          <li key={s.key} className="ai-draft row items-start">
            <div className="flex-1">
              <span className="badge badge-warning">{s.badge}</span>{" "}
              {s.href ? (
                <RouterLink to={s.href} target="_blank" title="새 창 열기">
                  {s.text}
                </RouterLink>
              ) : (
                s.text
              )}
              <p className="hint">{s.reason}</p>
            </div>
            {decided[s.key] ? (
              <span className="hint" role="status">{decided[s.key] === "applied" ? "적용함(저장 전)" : s.apply ? "넘김" : "확인함"}</span>
            ) : (
              <div className="row gap-1">
                {s.apply && (
                  <button type="button" className="btn btn-secondary" aria-label={`${s.badge} 제안 적용: ${s.text}`} onClick={() => decide(s, "applied")}>
                    적용
                  </button>
                )}
                <button type="button" className="btn btn-text" aria-label={`${s.badge} 제안 ${s.apply ? "넘기기" : "확인"}: ${s.text}`} onClick={() => decide(s, "dismissed")}>
                  {s.apply ? "넘기기" : "확인"}
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
