import { useState } from "react";
import { api, ApiError, downloadFile } from "../../api/client";
import { FileUploadButton } from "../../components/FileUploadButton";
import { Modal } from "../../components/Modal";
import { HarvestDialog } from "./HarvestDialog";

// 체계 요구사항 → SW 요구사항 → 설계 → 시험 항목을 검토회의 단계별 시트로 내려받고 올린다(시트는 서버 services/requirementExcel.ts).
// 올리면 먼저 무엇이 바뀔지(미리보기)를 보여 주고, [반영]을 눌러야 저장한다.
interface Counts {
  added: number;
  updated: number;
  unchanged: number;
}
interface Report {
  dryRun: boolean;
  requirements: Counts;
  design: Counts;
  tests: Counts;
  links: { added: number };
  useCases: Counts;
  skipped: { sheet: string; row: number; reason: string }[];
}
const panelStyle = { width: "min(80rem, 100%)", height: "auto", maxHeight: "90vh", overflowY: "auto" } as const;
// 내려받을 범위: 그 검토회의까지의 시트만(SRR·SFR: 체계 요구사항, SSR: +SW 요구사항·Use Case, PDR·CDR: +설계, TRR: +시험)
const SCOPES = [
  { value: "", label: "전체(모든 시트)" },
  { value: "SFR", label: "SRR·SFR까지 — 체계 요구사항" },
  { value: "SSR", label: "SSR까지 — + SW 요구사항" },
  { value: "CDR", label: "PDR·CDR까지 — + 설계" },
  { value: "TRR", label: "TRR까지 — + 시험" },
] as const;
const countText = (c: Counts) => `새로 ${c.added}건 · 수정 ${c.updated}건 · 그대로 ${c.unchanged}건`;

export function ExcelCard({ projectId, canEdit, onImported }: { projectId: string; canEdit: boolean; /** 반영이 끝나면 목록을 다시 읽는다 */ onImported: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, setPending] = useState<{ file: File; report: Report } | null>(null);
  const [harvest, setHarvest] = useState(false);
  const [scope, setScope] = useState("");
  const scopeQuery = scope ? `scope=${scope}` : "";
  const fileName = (filled: boolean) => `요구사항-설계-시험${scope ? `-${scope}까지` : ""}${filled ? "" : "-양식"}.xlsx`;
  const base = `/projects/${projectId}/requirements-excel`;

  async function act(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail ?? err.message : "요청에 실패했습니다.");
    } finally {
      setBusy(false);
    }
  }
  const send = (file: File, dryRun: boolean) => {
    const form = new FormData();
    form.append("file", file);
    return api.postForm<Report>(`${base}/import${dryRun ? "?dryRun=true" : ""}`, form);
  };

  return (
    <div className="card mb-0">
      <h2>한꺼번에 넣기 · 내려받기</h2>
      <p className="hint">검토회의 순서의 시트(체계 요구사항 → SW 요구사항 → 설계 → 시험 항목, 시험 절차·고정표, Use Case)로 내려받고 올립니다. 시트끼리는 식별자 열(상위 요구사항, 요구사항 식별자, 확인하는 요구사항)로 잇고, 지금 내용에는 읽기 전용 추적 매트릭스가 붙습니다. 올릴 때 식별자가 이미 있으면 그 항목을 고치고(빈 칸은 그대로 둡니다) 없으면 새로 만듭니다. 삭제는 하지 않습니다.</p>
      <div className="row items-end">
        <div className="field">
          <label htmlFor="excel-scope">내려받을 범위</label>
          <select id="excel-scope" className="select" value={scope} onChange={(e) => setScope(e.target.value)}>
            {SCOPES.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        <button className="btn btn-secondary" disabled={busy} onClick={() => act(() => downloadFile(`${base}?filled=true${scopeQuery ? `&${scopeQuery}` : ""}`, fileName(true)))}>
          지금 내용 내려받기
        </button>
        <button className="btn btn-tertiary" disabled={busy} onClick={() => act(() => downloadFile(`${base}${scopeQuery ? `?${scopeQuery}` : ""}`, fileName(false)))}>
          빈 양식 내려받기
        </button>
        {canEdit && (
          <FileUploadButton
            accept=".xlsx"
            disabled={busy}
            label="엑셀 올리기"
            onFile={(file) =>
              act(async () => {
                setDone(null);
                setPending({ file, report: await send(file, true) });
              })
            }
          />
        )}
        {canEdit && (
          <button className="btn btn-tertiary" disabled={busy} onClick={() => setHarvest(true)}>
            문서의 표에서 읽어 들이기
          </button>
        )}
      </div>
      {harvest && <HarvestDialog projectId={projectId} onClose={() => setHarvest(false)} onChanged={onImported} />}
      {error && (
        <div role="alert" className="banner banner-danger mt-3">
          {error}
        </div>
      )}
      {done && (
        <div role="status" className="banner banner-info mt-3">
          {done}
        </div>
      )}

      {pending && (
        <Modal title="엑셀 올리기 — 반영 전 확인" onClose={() => setPending(null)} panelStyle={panelStyle}>
          <div className="stack">
            <p>
              <strong>{pending.file.name}</strong>을(를) 반영하면 아래와 같이 바뀝니다. 아직 저장되지 않았습니다.
            </p>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">대상</th>
                    <th scope="col">결과</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row">요구사항</th>
                    <td>{countText(pending.report.requirements)}</td>
                  </tr>
                  <tr>
                    <th scope="row">설계(결정사항·할당)</th>
                    <td>수정 {pending.report.design.updated}건 · 그대로 {pending.report.design.unchanged}건</td>
                  </tr>
                  <tr>
                    <th scope="row">시험</th>
                    <td>{countText(pending.report.tests)}</td>
                  </tr>
                  <tr>
                    <th scope="row">Use Case</th>
                    <td>{countText(pending.report.useCases)}</td>
                  </tr>
                  <tr>
                    <th scope="row">연결(상위 요구사항·할당·설계·시험·Use Case)</th>
                    <td>새로 {pending.report.links.added}건</td>
                  </tr>
                </tbody>
              </table>
            </div>
            {pending.report.skipped.length > 0 && (
              <section className="stack" aria-label="건너뛴 행">
                <h3>건너뛰는 행 {pending.report.skipped.length}건</h3>
                <div className="table-wrap scroll-y-30rem">
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">시트</th>
                        <th scope="col">행</th>
                        <th scope="col">이유</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pending.report.skipped.map((s, i) => (
                        <tr key={i}>
                          <td>{s.sheet}</td>
                          <td>{s.row || "-"}</td>
                          <td>{s.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
            <div className="row justify-end">
              <button className="btn btn-tertiary" onClick={() => setPending(null)}>
                취소
              </button>
              <button
                className="btn btn-primary"
                disabled={busy}
                onClick={() =>
                  act(async () => {
                    const r = await send(pending.file, false);
                    setPending(null);
                    setDone(`엑셀을 반영했습니다. 요구사항 ${countText(r.requirements)}, 설계 수정 ${r.design.updated}건, 시험 ${countText(r.tests)}, Use Case ${countText(r.useCases)}, 연결 새로 ${r.links.added}건${r.skipped.length ? `, 건너뛴 행 ${r.skipped.length}건` : ""}.`);
                    await onImported();
                  })
                }
              >
                반영
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
