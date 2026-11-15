import { useEffect, useState } from "react";
import { api, ApiError } from "../../api/client";
import { Modal } from "../../components/Modal";

// 문서에 손으로 적어 둔 표를 요구사항 자료로 읽어 들인다: 미리보기 → 반영 → (선택) 읽은 표를 자동 생성 표로 바꾸기.
interface Counts {
  added: number;
  filled: number;
  unchanged: number;
}
interface HarvestTable {
  blockId: string;
  document: string;
  chapterNo: string;
  caption: string;
  rows: number;
  convertible: boolean;
}
interface Report {
  requirements: Counts;
  tests: Counts;
  links: { added: number };
  tables: HarvestTable[];
  skipped: { document: string; chapterNo: string; reason: string }[];
}
const panelStyle = { width: "min(88rem, 100%)", height: "auto", maxHeight: "90vh", overflowY: "auto" } as const;
const countText = (c: Counts) => `새로 ${c.added}건 · 빈 칸 채움 ${c.filled}건 · 그대로 ${c.unchanged}건`;

export function HarvestDialog({ projectId, onClose, onChanged }: { projectId: string; onClose: () => void; /** 반영·전환이 끝나면 목록을 다시 읽는다 */ onChanged: () => Promise<unknown> }) {
  const [report, setReport] = useState<Report | null>(null);
  const [applied, setApplied] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const base = `/projects/${projectId}/requirements-harvest`;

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
  useEffect(() => {
    void act(async () => setReport(await api.post<Report>(`${base}?dryRun=true`, {})));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base]);

  const nothing = report && report.tables.length === 0;
  const convertible = report?.tables.filter((t) => t.convertible) ?? [];

  return (
    <Modal title="문서의 표에서 읽어 들이기" onClose={onClose} panelStyle={panelStyle}>
      <div className="stack">
        <p className="hint">
          SRS 2장·3장, SDD 2.7·5장, STD 4.2·9장에 <strong>직접 적어 둔 표</strong>에서 요구사항·설계 결정사항·시험·연결을 읽습니다. 이미 있는 항목은 빈 칸만 채우고 덮어쓰지 않습니다. 양식 예시 행과 "추후결정"은 건너뜁니다.
        </p>
        {error && (
          <div role="alert" className="banner banner-danger">
            {error}
          </div>
        )}
        {message && (
          <div role="status" className="banner banner-info">
            {message}
          </div>
        )}
        {!report && !error && <p role="status">문서를 읽는 중입니다…</p>}
        {nothing && <div className="empty-state">읽을 표가 없습니다. 문서에 직접 고쳐 쓴 요구사항·시험 표가 있을 때 쓸 수 있습니다.</div>}
        {report && !nothing && (
          <>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">대상</th>
                    <th scope="col">{applied ? "반영 결과" : "반영하면"}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row">요구사항</th>
                    <td>{countText(report.requirements)}</td>
                  </tr>
                  <tr>
                    <th scope="row">시험</th>
                    <td>{countText(report.tests)}</td>
                  </tr>
                  <tr>
                    <th scope="row">연결(설계·시험·상위 요구사항)</th>
                    <td>새로 {report.links.added}건</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <section className="stack" aria-label="읽은 표">
              <h3>읽은 표 {report.tables.length}개</h3>
              <div className="table-wrap scroll-y-30rem">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">문서</th>
                      <th scope="col">절</th>
                      <th scope="col">표</th>
                      <th scope="col">읽은 행</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.tables.map((t) => (
                      <tr key={t.blockId}>
                        <td>{t.document}</td>
                        <td>{t.chapterNo}</td>
                        <td>{t.caption || "-"}</td>
                        <td>{t.rows}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
            {report.skipped.length > 0 && (
              <section className="stack" aria-label="건너뛴 것">
                <h3>건너뛰는 것 {report.skipped.length}건</h3>
                <div className="table-wrap scroll-y-30rem">
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">문서</th>
                        <th scope="col">절</th>
                        <th scope="col">이유</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.skipped.map((s, i) => (
                        <tr key={i}>
                          <td>{s.document}</td>
                          <td>{s.chapterNo}</td>
                          <td>{s.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
            {applied && convertible.length > 0 && (
              <div className="banner banner-info">
                <span>
                  읽어 들인 표 {convertible.length}개를 <strong>자동 생성 표</strong>로 바꿀 수 있습니다. 바꾸면 그 표는 자료를 따라 갱신되고, 지금 내용은 이전 리비전으로 남습니다. 바꾸지 않으면 문서의 표는 그대로이고 자동으로 갱신되지 않습니다.
                  {report.tables.some((t) => !t.convertible) && " SRS 2.2의 표는 요구사항마다 절이 따로 만들어지므로 바꾸지 않습니다(필요 없으면 문서에서 직접 지우세요)."}
                </span>
              </div>
            )}
          </>
        )}
        <div className="row justify-end">
          <button className="btn btn-tertiary" onClick={onClose}>
            닫기
          </button>
          {report && !nothing && !applied && (
            <button
              className="btn btn-primary"
              disabled={busy}
              onClick={() =>
                act(async () => {
                  setReport(await api.post<Report>(base, {}));
                  setApplied(true);
                  setMessage("문서의 표를 자료로 읽어 들였습니다.");
                  await onChanged();
                })
              }
            >
              반영
            </button>
          )}
          {applied && convertible.length > 0 && (
            <button
              className="btn btn-secondary"
              disabled={busy}
              onClick={() =>
                act(async () => {
                  const r = await api.post<{ converted: number }>(`${base}/convert`, { blockIds: convertible.map((t) => t.blockId) });
                  setMessage(`표 ${r.converted}개를 자동 생성 표로 바꿨습니다.`);
                  setReport({ ...report!, tables: report!.tables.map((t) => ({ ...t, convertible: false })) });
                  await onChanged();
                })
              }
            >
              자동 생성 표로 바꾸기
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
