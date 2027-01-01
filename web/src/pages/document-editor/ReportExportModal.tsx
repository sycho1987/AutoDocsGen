import { useEffect, useState } from "react";
import { api, downloadFile, errorText } from "../../api/client";
import type { ReportCheck } from "../../api/types";
import { Modal } from "../../components/Modal";

// 일반보고서 내보내기: 보고서는 장절번호 체계가 달라(Ⅰ. → 1. → 가.) 본문의 번호 가운데 확인할 곳을 먼저 보여 주고,
// 사람이 정하는 값(보고서 번호·요약문 등)은 빈칸으로 나간다는 것을 알린 뒤 내려받는다.
export function ReportExportModal({ base, blanks, onClose }: { base: string; blanks: string[]; onClose: () => void }) {
  const [check, setCheck] = useState<ReportCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let left = false;
    api
      .get<ReportCheck>(`${base}/report-check`)
      .then((c) => !left && setCheck(c))
      .catch((err) => !left && setError(errorText(err, "확인할 번호를 찾지 못했습니다.")));
    return () => {
      left = true;
    };
  }, [base]);

  async function download() {
    setBusy(true);
    setError(null);
    try {
      await downloadFile(`${base}/report-hwpx`);
    } catch (err) {
      setError(errorText(err, "일반보고서를 만들지 못했습니다."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="일반보고서로 내보내기" onClose={onClose} panelStyle={{ width: "min(80rem, 100%)", height: "auto", maxHeight: "90vh", overflowY: "auto" }}>
      <p className="hint">문서 내용을 기관의 일반보고서 서식으로 옮긴 한글 파일을 만듭니다. 장절번호는 보고서 방식(I. → 1. → 가.)으로 바뀌고, 한글에서 열면 차례의 쪽번호가 채워집니다.</p>
      <h3 className="mt-3 mb-2">한글에서 채울 빈칸</h3>
      <ul>
        {blanks.map((b) => (
          <li key={b}>{b}</li>
        ))}
      </ul>
      <h3 className="mt-3 mb-2">본문의 장절번호</h3>
      {!check && !error && <p role="status">확인할 번호를 찾는 중입니다.</p>}
      {check && (
        <>
          <p role="status">
            새 번호로 바꾸는 곳 {check.changed.length}곳, 확인할 곳 {check.reviewTotal}곳
          </p>
          {check.changed.length > 0 && (
            <details className="krds-disclosure mb-3">
              <summary>새 번호로 바꾸는 곳 보기</summary>
              <div className="table-wrap" tabIndex={0} role="region" aria-label="새 번호로 바꾸는 곳">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">절</th>
                      <th scope="col">지금</th>
                      <th scope="col">보고서</th>
                    </tr>
                  </thead>
                  <tbody>
                    {check.changed.map((c, i) => (
                      <tr key={i}>
                        <td>{c.section}</td>
                        <td>{c.from}</td>
                        <td>{c.to}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
          {check.review.length > 0 && (
            <>
              <p className="hint">아래 번호는 이 문서를 가리키는지 분명하지 않아 그대로 둡니다. 다른 문서나 제품 버전의 번호면 고치지 않아도 됩니다.</p>
              <div className="table-wrap" tabIndex={0} role="region" aria-label="확인할 번호" style={{ maxHeight: "40vh", overflowY: "auto" }}>
                <table>
                  <thead>
                    <tr>
                      <th scope="col">절(보고서 번호)</th>
                      <th scope="col">번호</th>
                      <th scope="col">앞뒤 글</th>
                    </tr>
                  </thead>
                  <tbody>
                    {check.review.map((r, i) => (
                      <tr key={i}>
                        <td>{r.section}</td>
                        <td>{r.found}</td>
                        <td>{r.context}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {check.reviewTotal > check.review.length && <p className="hint">앞의 {check.review.length}곳만 보입니다.</p>}
            </>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      <div className="row mt-3">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void download()}>
          {busy ? "만드는 중..." : "일반보고서 내려받기"}
        </button>
      </div>
    </Modal>
  );
}
