import { useState } from "react";
import { type RequirementItem, type RequirementMeta, requirementName, type TestCase, TEST_STATUS_LABEL, type TraceLink } from "../../api/traceability-types";
import type { Device, SoftwareUnit } from "../../api/types";
import { testDocsLabel } from "../../lib/programType";
import { CheckList, InlineText, MethodChecks, SubcategorySelect } from "./InlineFields";
import { useUnsavedChanges } from "../../lib/unsavedChanges";

// 요구사항 화면의 단계별 탭 본문. 짧은 칸은 표에서 바로 고치고, 긴 글(본문·설계 결정사항·시험 명세)은 명세 창에서 쓴다.
//   체계 요구사항(SRR·SFR) → SW 요구사항(SSR) → 설계(PDR·CDR) → 시험(TRR)

export type Patch = Record<string, unknown>;
interface Common {
  meta: RequirementMeta | null;
  canEdit: boolean;
  busy: boolean;
  save: (id: string, patch: Patch) => void;
  openSpec: (id: string) => void;
  /** 가장 최근 기준선 이후 추가·변경된 요구사항(기준선이 없으면 비어 있음) */
  marks: Map<string, "added" | "changed">;
}

/** 기준선 이후 바뀐 행 표시 */
function Mark({ kind }: { kind: "added" | "changed" | undefined }) {
  if (!kind) return null;
  return <span className={`badge ${kind === "added" ? "badge-info" : "badge-warning"} ml-1`}>{kind === "added" ? "기준선 후 추가" : "기준선 후 변경"}</span>;
}

const methodLabel = (meta: RequirementMeta | null, codes: string[] | undefined) =>
  (codes ?? []).map((c) => meta?.verificationMethods.find((m) => m.code === c)?.label ?? c).join(", ");

function SpecButton({ id, onClick }: { id: string; onClick: () => void }) {
  return (
    <button type="button" className="btn btn-ghost" aria-label={`${id} 명세`} onClick={onClick}>
      명세
    </button>
  );
}

function CategorySelect({ id, label, value, codes, onChange }: { id: string; label: string; value: string; codes: RequirementMeta["functionCodes"]; onChange: (v: string) => void }) {
  return (
    <select id={id} className="select" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      {codes.map((f) => (
        <option key={f.code} value={f.code}>
          {f.code} · {f.label}
        </option>
      ))}
    </select>
  );
}

/** CSCI 거르기(SW 요구사항·설계·시험 탭) */
export function DeviceFilter({ devices, value, onChange }: { devices: Device[]; value: string; onChange: (v: string) => void }) {
  return (
    <select className="select w-auto" aria-label="CSCI로 거르기" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">모든 CSCI</option>
      {devices.map((d) => (
        <option key={d.id} value={d.id}>
          {d.code} · {d.name}
        </option>
      ))}
    </select>
  );
}

// ───────────── 체계 요구사항 (SRR·SFR → SSRS) ─────────────

export function SystemTab({ reqs, all, create, ...c }: Common & { reqs: RequirementItem[]; all: RequirementItem[]; create: (body: Patch) => void }) {
  const [draft, setDraft] = useState({ category: "SFR", title: "" });
  useUnsavedChanges(!!draft.title.trim());
  const childrenOf = (id: string) => all.filter((r) => r.deviceId && (r.parentRequirementIds ?? []).includes(id)).map((r) => r.id);
  return (
    <div className="stack">
      <p className="hint">담당 CSCI가 없는 요구사항입니다. 체계/부체계 요구사항명세서(SSRS) 3장(세부 구분이 정하는 절), 4장 만족여부 판단 방법, 5장 추적성에 들어갑니다. SW 요구사항 탭에서 상위 요구사항으로 고르면 할당됩니다.</p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">식별자</th>
              <th scope="col">제목</th>
              <th scope="col">세부 구분</th>
              <th scope="col">출처</th>
              <th scope="col">출처 항목</th>
              <th scope="col">검증 방법</th>
              <th scope="col">할당된 SW 요구사항</th>
            </tr>
          </thead>
          <tbody>
            {reqs.length === 0 && (
              <tr>
                <td colSpan={7}>등록된 체계 요구사항이 없습니다.</td>
              </tr>
            )}
            {reqs.map((r) => {
              const kids = childrenOf(r.id);
              return (
                <tr key={r.id}>
                  <td className="nowrap">
                    {r.id}
                    {c.canEdit && <SpecButton id={r.id} onClick={() => c.openSpec(r.id)} />}
                    <Mark kind={c.marks.get(r.id)} />
                  </td>
                  <td><InlineText label={`${r.id} 제목`} value={r.title} disabled={!c.canEdit} onSave={(v) => c.save(r.id, { title: v })} /></td>
                  <td><SubcategorySelect label={`${r.id} 세부 구분`} meta={c.meta} category={r.category} system value={r.subcategory} disabled={!c.canEdit} onSave={(v) => c.save(r.id, { subcategory: v })} /></td>
                  <td><InlineText label={`${r.id} 출처`} value={r.source} disabled={!c.canEdit} onSave={(v) => c.save(r.id, { source: v })} /></td>
                  <td><InlineText label={`${r.id} 출처 항목`} value={r.sourceRef ?? null} disabled={!c.canEdit} onSave={(v) => c.save(r.id, { sourceRef: v })} /></td>
                  <td><MethodChecks label={`${r.id} 검증 방법`} meta={c.meta} value={r.verificationMethods ?? []} disabled={!c.canEdit} onSave={(v) => c.save(r.id, { verificationMethods: v })} /></td>
                  <td>{kids.length ? kids.join(", ") : <span className="badge badge-warning">미할당</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {c.canEdit && (
        <form
          className="row items-end gap-2"
          aria-label="체계 요구사항 추가"
          onSubmit={(e) => {
            e.preventDefault();
            create({ category: draft.category, title: draft.title.trim() || undefined });
            setDraft({ ...draft, title: "" });
          }}
        >
          <div className="field">
            <label htmlFor="sys-new-category">기능구분</label>
            <CategorySelect id="sys-new-category" label="새 체계 요구사항 기능구분" codes={c.meta?.functionCodes ?? []} value={draft.category} onChange={(category) => setDraft({ ...draft, category })} />
          </div>
          <div className="field flex-1">
            <label htmlFor="sys-new-title">제목</label>
            <input id="sys-new-title" className="input" aria-label="새 체계 요구사항 제목" maxLength={300} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          </div>
          <button type="submit" className="btn btn-secondary" disabled={c.busy}>
            + 체계 요구사항 추가
          </button>
        </form>
      )}
    </div>
  );
}

// ───────────── SW 요구사항 (SSR → SRS) ─────────────

export function SoftwareTab({ reqs, system, devices, create, ...c }: Common & { reqs: RequirementItem[]; system: RequirementItem[]; devices: Device[]; create: (body: Patch) => void }) {
  const [draft, setDraft] = useState({ deviceId: devices[0]?.id ?? "", category: "SFR", title: "", parent: "" });
  useUnsavedChanges(!!draft.title.trim());
  const deviceId = draft.deviceId || devices[0]?.id || "";
  return (
    <div className="stack">
      <p className="hint">CSCI에 딸린 요구사항입니다. 소프트웨어요구사항명세서(SRS) 2장과 3장 추적성 표에 들어갑니다. 본문·상위 요구사항(여러 개)·관련 Use Case는 <strong>명세</strong>에서 고칩니다.</p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">식별자</th>
              <th scope="col">CSCI</th>
              <th scope="col">제목</th>
              <th scope="col">세부 구분</th>
              <th scope="col">상위 체계 요구사항</th>
              <th scope="col">검증 방법</th>
              <th scope="col">본문</th>
            </tr>
          </thead>
          <tbody>
            {reqs.length === 0 && (
              <tr>
                <td colSpan={7}>등록된 SW 요구사항이 없습니다.</td>
              </tr>
            )}
            {reqs.map((r) => {
              const d = devices.find((x) => x.id === r.deviceId);
              const parents = r.parentRequirementIds ?? [];
              return (
                <tr key={r.id}>
                  <td className="nowrap">
                    {r.id}
                    {c.canEdit && <SpecButton id={r.id} onClick={() => c.openSpec(r.id)} />}
                    <Mark kind={c.marks.get(r.id)} />
                  </td>
                  <td>{d ? d.code : r.deviceId}</td>
                  <td><InlineText label={`${r.id} 제목`} value={r.title} disabled={!c.canEdit} onSave={(v) => c.save(r.id, { title: v })} /></td>
                  <td><SubcategorySelect label={`${r.id} 세부 구분`} meta={c.meta} category={r.category} system={false} value={r.subcategory} disabled={!c.canEdit} onSave={(v) => c.save(r.id, { subcategory: v })} /></td>
                  <td>{parents.length ? parents.join(", ") : system.length ? <span className="badge badge-warning">없음</span> : "-"}</td>
                  <td><MethodChecks label={`${r.id} 검증 방법`} meta={c.meta} value={r.verificationMethods ?? []} disabled={!c.canEdit} onSave={(v) => c.save(r.id, { verificationMethods: v })} /></td>
                  <td>{(r.description ?? "").trim() ? <span className="badge badge-success">작성</span> : <span className="badge badge-warning">미작성</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {c.canEdit && devices.length > 0 && (
        <form
          className="row items-end gap-2"
          aria-label="SW 요구사항 추가"
          onSubmit={(e) => {
            e.preventDefault();
            create({ category: draft.category, deviceId, title: draft.title.trim() || undefined, parentRequirementIds: draft.parent ? [draft.parent] : undefined });
            setDraft({ ...draft, title: "" });
          }}
        >
          <div className="field">
            <label htmlFor="sw-new-device">CSCI</label>
            <select id="sw-new-device" className="select" aria-label="새 SW 요구사항 CSCI" value={deviceId} onChange={(e) => setDraft({ ...draft, deviceId: e.target.value })}>
              {devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.code} · {d.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="sw-new-category">기능구분</label>
            <CategorySelect id="sw-new-category" label="새 SW 요구사항 기능구분" codes={c.meta?.functionCodes ?? []} value={draft.category} onChange={(category) => setDraft({ ...draft, category })} />
          </div>
          <div className="field flex-1">
            <label htmlFor="sw-new-title">제목</label>
            <input id="sw-new-title" className="input" aria-label="새 SW 요구사항 제목" maxLength={300} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          </div>
          {system.length > 0 && (
            <div className="field">
              <label htmlFor="sw-new-parent">상위 체계 요구사항</label>
              <select id="sw-new-parent" className="select" aria-label="새 SW 요구사항 상위 체계 요구사항" value={draft.parent} onChange={(e) => setDraft({ ...draft, parent: e.target.value })}>
                <option value="">없음</option>
                {system.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.id} {requirementName(s)}
                  </option>
                ))}
              </select>
            </div>
          )}
          <button type="submit" className="btn btn-secondary" disabled={c.busy}>
            + SW 요구사항 추가
          </button>
        </form>
      )}
      {devices.length === 0 && <p className="hint">등록된 CSCI가 없습니다. 프로젝트 홈의 구성 탭에서 CSCI를 먼저 등록하세요.</p>}
    </div>
  );
}

// ───────────── 설계 (PDR·CDR → SDD) ─────────────

export function DesignTab({ reqs, units, ...c }: Common & { reqs: RequirementItem[]; units: SoftwareUnit[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const unitName = (id: string) => units.find((u) => u.id === id);
  return (
    <div className="stack">
      <p className="hint">SW 요구사항마다 설계 결정사항(SDD 2.7.x)을 적고 CSC/CSU에 할당합니다. PDR까지는 CSC, CDR까지는 CSU에 할당하고, 할당은 SDD 5장 추적성 표의 설계 식별자가 됩니다. 결정사항은 <strong>명세</strong>에서 적습니다.</p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">식별자</th>
              <th scope="col">제목</th>
              <th scope="col">설계 결정</th>
              <th scope="col">할당 CSC/CSU</th>
            </tr>
          </thead>
          <tbody>
            {reqs.length === 0 && (
              <tr>
                <td colSpan={4}>등록된 SW 요구사항이 없습니다.</td>
              </tr>
            )}
            {reqs.map((r) => {
              const allocated = r.allocatedUnitIds ?? [];
              const mine = units.filter((u) => u.deviceId === r.deviceId);
              const hasSection = Boolean(c.meta?.decisionSections[r.category]);
              const decided = Boolean((r.designOverview ?? "").trim() || (r.designDecisions ?? "").trim());
              return (
                <tr key={r.id}>
                  <td className="nowrap">
                    {r.id}
                    {c.canEdit && <SpecButton id={r.id} onClick={() => c.openSpec(r.id)} />}
                    <Mark kind={c.marks.get(r.id)} />
                  </td>
                  <td>{requirementName(r) || "-"}</td>
                  <td>{!hasSection ? <span className="hint">양식에 칸 없음</span> : decided ? <span className="badge badge-success">작성</span> : <span className="badge badge-warning">미작성</span>}</td>
                  <td>
                    <div className="row gap-1">
                      {allocated.length === 0 && <span className="badge badge-warning">미할당</span>}
                      {allocated.map((id) => {
                        const u = unitName(id);
                        return (
                          <span key={id} className="badge badge-neutral">
                            {u ? `${u.level} ${u.name}` : id}
                          </span>
                        );
                      })}
                      {c.canEdit && (
                        <button type="button" className="btn btn-ghost" aria-expanded={open === r.id} aria-label={`${r.id} 할당 편집`} onClick={() => setOpen(open === r.id ? null : r.id)}>
                          {open === r.id ? "닫기" : "할당"}
                        </button>
                      )}
                    </div>
                    {open === r.id && (
                      <div className="mt-2">
                        {mine.length === 0 ? (
                          <span className="hint">이 CSCI에 등록된 CSC/CSU가 없습니다.</span>
                        ) : (
                          <CheckList
                            label={`${r.id} 할당할 CSC/CSU`}
                            value={allocated}
                            disabled={c.busy}
                            onSave={(v) => c.save(r.id, { allocatedUnitIds: v })}
                            options={mine.map((u) => ({
                              value: u.id,
                              className: u.level === "CSU" ? "row gap-1 pl-5" : "row gap-1",
                              label: (
                                <>
                                  <strong>{u.level}</strong> {u.name} {u.designIdentifier && <span className="hint">({u.designIdentifier})</span>}
                                </>
                              ),
                            }))}
                          />
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ───────────── 시험 (TRR → STD) ─────────────

export function TestTab({ reqs, tests, links, addTest, openTest, manualVersion, ...c }: Common & { reqs: RequirementItem[]; tests: TestCase[]; links: TraceLink[]; addTest: (r: RequirementItem) => void; openTest: (id: string) => void; manualVersion?: string }) {
  return (
    <div className="stack">
      <p className="hint">검증 방법에 '시험'이 있는 요구사항에는 시험 케이스가 있어야 합니다. <strong>+ 시험</strong>은 같은 CSCI·기능구분으로 시험을 만들어 요구사항에 잇고 시험 명세 창을 엽니다. 시험은 {testDocsLabel(manualVersion)}에 들어갑니다.</p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">식별자</th>
              <th scope="col">제목</th>
              <th scope="col">검증 방법</th>
              <th scope="col">시험</th>
            </tr>
          </thead>
          <tbody>
            {reqs.length === 0 && (
              <tr>
                <td colSpan={4}>등록된 SW 요구사항이 없습니다.</td>
              </tr>
            )}
            {reqs.map((r) => {
              const testIds = [...new Set(links.filter((l) => l.requirementId === r.id && l.testId).map((l) => l.testId!))];
              const needs = (r.verificationMethods ?? []).includes("TEST");
              return (
                <tr key={r.id}>
                  <td className="nowrap">
                    {r.id}
                    <Mark kind={c.marks.get(r.id)} />
                  </td>
                  <td>{requirementName(r) || "-"}</td>
                  <td>{methodLabel(c.meta, r.verificationMethods) || <span className="badge badge-warning">미정</span>}</td>
                  <td>
                    <div className="row gap-1">
                      {testIds.length === 0 && needs && <span className="badge badge-danger">시험 없음</span>}
                      {testIds.map((id) => {
                        const t = tests.find((x) => x.id === id);
                        const text = t ? `${id} · ${TEST_STATUS_LABEL[t.status]}` : id;
                        return c.canEdit ? (
                          // 이름은 보이는 글자로 시작해야 음성 명령으로 누를 수 있다(WCAG 2.5.3).
                          <button key={id} type="button" className="btn btn-ghost" aria-label={`${text} 시험 명세`} onClick={() => openTest(id)}>
                            {text}
                          </button>
                        ) : (
                          <span key={id}>
                            {id} {t && `· ${TEST_STATUS_LABEL[t.status]}`}
                          </span>
                        );
                      })}
                      {c.canEdit && (
                        <button type="button" className="btn btn-ghost" aria-label={`${r.id}에 시험 추가`} disabled={c.busy} onClick={() => addTest(r)}>
                          + 시험
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
