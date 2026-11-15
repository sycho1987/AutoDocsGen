import { useState } from "react";
import { api, ApiError, downloadFile } from "../../api/client";
import { FileUploadButton } from "../../components/FileUploadButton";
import { Modal } from "../../components/Modal";
import { HarvestDialog } from "./HarvestDialog";

// 요구사항–설계 결정사항–설계–시험의 관계를 엑셀로 내려받고 올린다.
// 올리면 먼저 무엇이 바뀔지(미리보기)를 보여 주고, [반영]을 눌러야 저장한다.
interface Counts {
  added: number;
  updated: number;
  unchanged: number;
}
interface Report {
  dryRun: boolean;
  requirements: Counts;
  tests: Counts;
  links: { added: number };
  useCases: Counts;
  skipped: { sheet: string; row: number; reason: string }[];
}
const panelStyle = { width: "min(80rem, 100%)", height: "auto", maxHeight: "90vh", overflowY: "auto" } as const;
const countText = (c: Counts) => `새로 ${c.added}건 · 수정 ${c.updated}건 · 그대로 ${c.unchanged}건`;

export function ExcelCard({ projectId, canEdit, onImported }: { projectId: string; canEdit: boolean; /** 반영이 끝나면 목록을 다시 읽는다 */ onImported: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, setPending] = useState<{ file: File; report: Report } | null>(null);
  const [harvest, setHarvest] = useState(false);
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
    <div className="card mb-5">
      <h2>한꺼번에 넣기 · 내려받기</h2>
      <p className="hint">요구사항 명세, 설계 결정사항, 연결된 설계·시험 식별자, 시험 명세와 절차를 엑셀 한 파일로 내려받고 올립니다. 올릴 때 식별자가 이미 있으면 그 항목을 고치고(빈 칸은 그대로 둡니다) 없으면 새로 만듭니다. 삭제는 하지 않습니다.</p>
      <div className="row">
        <button className="btn btn-secondary" disabled={busy} onClick={() => act(() => downloadFile(`${base}?filled=true`, "요구사항-설계-시험.xlsx"))}>
          지금 내용 내려받기
        </button>
        <button className="btn btn-tertiary" disabled={busy} onClick={() => act(() => downloadFile(base, "요구사항-설계-시험-양식.xlsx"))}>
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
                    <th scope="row">시험</th>
                    <td>{countText(pending.report.tests)}</td>
                  </tr>
                  <tr>
                    <th scope="row">Use Case</th>
                    <td>{countText(pending.report.useCases)}</td>
                  </tr>
                  <tr>
                    <th scope="row">연결(설계·시험·Use Case)</th>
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
                    setDone(`엑셀을 반영했습니다. 요구사항 ${countText(r.requirements)}, 시험 ${countText(r.tests)}, Use Case ${countText(r.useCases)}, 연결 새로 ${r.links.added}건${r.skipped.length ? `, 건너뛴 행 ${r.skipped.length}건` : ""}.`);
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
