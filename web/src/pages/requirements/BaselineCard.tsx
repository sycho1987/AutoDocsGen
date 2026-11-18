import { useEffect, useState } from "react";
import { api } from "../../api/client";
import type { BaselineDiff, RequirementBaseline } from "../../api/traceability-types";

// 요구사항 기준선: 검토회의 시점의 요구사항·시험·연결을 고정하고, 지금(또는 다른 기준선)과 비교한다.
// 문서 버전을 묶는 형상 기준선과는 다르다. 고정한 기준선은 고치거나 지울 수 없다.
const MILESTONES = ["SRR", "SFR", "SSR", "PDR", "CDR", "TRR"] as const;
const KIND = { added: { label: "추가", badge: "badge-success" }, removed: { label: "삭제", badge: "badge-danger" }, changed: { label: "변경", badge: "badge-warning" } } as const;

const when = (v: string) => new Date(v).toLocaleString("ko-KR", { dateStyle: "medium", timeStyle: "short" });

export function BaselineCard({ projectId, baselines, defaultMilestone, canEdit, busy, run }: {
  projectId: string;
  baselines: RequirementBaseline[];
  defaultMilestone: string;
  canEdit: boolean;
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
}) {
  const [draft, setDraft] = useState({ milestone: defaultMilestone, name: "", note: "" });
  const [selected, setSelected] = useState<string | null>(null);
  const [against, setAgainst] = useState("");
  const [diff, setDiff] = useState<BaselineDiff | null>(null);
  const base = baselines.find((b) => b.id === selected) ?? baselines[0];
  // 목록이 다시 읽히면(편집·고정 뒤) 비교도 다시 계산한다.
  const listKey = baselines.map((b) => b.id).join(",");

  useEffect(() => {
    if (!base) return;
    let live = true;
    api.get<BaselineDiff>(`/projects/${projectId}/requirement-baselines/${encodeURIComponent(base.id)}/diff${against ? `?to=${encodeURIComponent(against)}` : ""}`).then((d) => live && setDiff(d)).catch(() => live && setDiff(null));
    return () => {
      live = false;
    };
  }, [projectId, base?.id, against, listKey, base]);

  return (
    <section className="card" aria-labelledby="baseline-title">
      <h2 id="baseline-title">요구사항 기준선</h2>
      <p className="hint">검토회의를 마친 시점의 요구사항·시험·연결을 고정해 두고, 그 뒤에 바뀐 것을 비교합니다. 고정한 뒤에도 편집은 그대로 할 수 있고, 위 표에는 가장 최근 기준선 이후 바뀐 행이 표시됩니다. 고정한 기준선은 고치거나 지울 수 없습니다(문서 버전을 묶는 형상 기준선과는 별개입니다).</p>

      {canEdit && (
        <form
          className="row items-end gap-2 mb-4"
          aria-label="기준선 고정"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              const created = await api.post<RequirementBaseline>(`/projects/${projectId}/requirement-baselines`, { milestone: draft.milestone, name: draft.name.trim() || undefined, note: draft.note.trim() || undefined });
              setSelected(created.id);
              setAgainst("");
              setDraft({ ...draft, name: "", note: "" });
            });
          }}
        >
          <div className="field">
            <label htmlFor="baseline-milestone">검토회의</label>
            <select id="baseline-milestone" className="select" value={draft.milestone} onChange={(e) => setDraft({ ...draft, milestone: e.target.value })}>
              {MILESTONES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
          <div className="field flex-1">
            <label htmlFor="baseline-name">이름(선택, 비우면 "{draft.milestone} 기준선")</label>
            <input id="baseline-name" className="input" maxLength={200} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          </div>
          <div className="field flex-1">
            <label htmlFor="baseline-note">메모(선택)</label>
            <input id="baseline-note" className="input" maxLength={4000} value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
          </div>
          <button type="submit" className="btn btn-secondary" disabled={busy}>
            지금 내용으로 고정
          </button>
        </form>
      )}

      {baselines.length === 0 ? (
        <p>고정한 기준선이 없습니다.</p>
      ) : (
        <>
          <div className="table-wrap mb-4">
            <table>
              <thead>
                <tr>
                  <th scope="col">검토회의</th>
                  <th scope="col">이름</th>
                  <th scope="col">고정한 때</th>
                  <th scope="col">고정한 사람</th>
                  <th scope="col">요구사항·시험</th>
                  <th scope="col">메모</th>
                </tr>
              </thead>
              <tbody>
                {baselines.map((b) => (
                  <tr key={b.id} aria-current={b.id === base?.id ? "true" : undefined}>
                    <td>{b.milestone}</td>
                    <td>
                      <button type="button" className="btn btn-ghost" aria-pressed={b.id === base?.id} onClick={() => setSelected(b.id)}>
                        {b.name}
                      </button>
                    </td>
                    <td>{when(b.createdAt)}</td>
                    <td>{b.createdByName ?? "-"}</td>
                    <td>
                      {b.requirements} · {b.tests}
                    </td>
                    <td>{b.note || "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {base && (
            <div className="stack">
              <div className="row items-end gap-2">
                <h3 className="mb-0 flex-1">
                  {base.name} 이후 바뀐 것
                </h3>
                <div className="field">
                  <label htmlFor="baseline-against">비교 대상</label>
                  <select id="baseline-against" className="select" value={against} onChange={(e) => setAgainst(e.target.value)}>
                    <option value="">지금 내용</option>
                    {baselines.filter((b) => b.id !== base.id).map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.milestone} · {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {diff && (
                <>
                  <p role="status">
                    추가 {diff.summary.added}건 · 삭제 {diff.summary.removed}건 · 변경 {diff.summary.changed}건
                  </p>
                  <ChangeTable title="요구사항" items={diff.requirements} />
                  <ChangeTable title="시험" items={diff.tests} />
                </>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function ChangeTable({ title, items }: { title: string; items: BaselineDiff["requirements"] }) {
  if (items.length === 0) return null;
  return (
    <div className="table-wrap">
      <table>
        <caption>{title}</caption>
        <thead>
          <tr>
            <th scope="col">식별자</th>
            <th scope="col">구분</th>
            <th scope="col">이름</th>
            <th scope="col">바뀐 칸</th>
          </tr>
        </thead>
        <tbody>
          {items.map((c) => (
            <tr key={`${c.kind}:${c.id}`}>
              <td className="nowrap">{c.id}</td>
              <td>
                <span className={`badge ${KIND[c.kind].badge}`}>{KIND[c.kind].label}</span>
              </td>
              <td>{c.name || "-"}</td>
              <td>
                {c.changes.length === 0
                  ? "-"
                  : c.changes.map((f) => (
                      <div key={f.field}>
                        <strong>{f.label}</strong>: <del>{f.before || "(없음)"}</del> → <ins>{f.after || "(없음)"}</ins>
                      </div>
                    ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
