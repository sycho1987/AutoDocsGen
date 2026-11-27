import { useEffect, useId, useState } from "react";
import { api, downloadFile } from "../../api/client";
import type { ControlLevel } from "../../api/types";

interface Row {
  code: string;
  nameKr: string;
  category: string;
  applied: string;
  reason: string;
}

// 문서 탭 "테일러링 결과": 산출물 선택의 결과(SDP 3.2 표와 같은 내용)를 읽기 전용으로 보여 주고 엑셀로 내려받는다.
// 계약자료요구목록(CDRL)에 반영할 때 쓰고, SDP를 뺀 유연 프로젝트는 결과가 여기에만 남는다.
export function TailoringSummaryCard({ projectId, controlLevel, refreshKey, hasSdp }: { projectId: string; controlLevel: ControlLevel; refreshKey: unknown; hasSdp: boolean }) {
  const uid = useId();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    api.get<Row[]>(`/projects/${projectId}/tailoring-summary`).then((r) => alive && setRows(r)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [projectId, refreshKey]);
  if (!rows) return null;
  const shown = rows.filter((r) => r.applied !== "제외" || r.reason || r.category !== "선택");

  return (
    <section className="card mb-0" aria-labelledby={`${uid}-title`}>
      <div className="row items-center justify-between">
        <h2 id={`${uid}-title`} className="mb-0">
          테일러링 결과
        </h2>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => {
            setError(null);
            downloadFile(`/projects/${projectId}/tailoring-summary?format=xlsx`, "테일러링결과.xlsx").catch((err) => setError(err instanceof Error ? err.message : "내려받지 못했습니다."));
          }}
        >
          엑셀 내려받기
        </button>
      </div>
      <p className="hint">
        산출물 선택의 결과입니다(계약자료요구목록(CDRL)에 반영). {hasSdp ? "같은 내용이 SDP 3.2 표에 자동으로 들어갑니다." : "SDP를 작성하지 않으므로 결과는 여기와 엑셀에만 남습니다."}
        {controlLevel === "FLEXIBLE" ? " 유연 프로젝트는 SRS·SDD·STD만 필수입니다." : ""} 작성하지 않는 선택 문서 가운데 사유가 없는 것은 줄였습니다(엑셀에는 모두 들어갑니다).
      </p>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">산출물</th>
              <th scope="col">구분</th>
              <th scope="col">적용</th>
              <th scope="col">사유 / 대체 산출물</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.code}>
                <td>
                  {r.nameKr}({r.code})
                </td>
                <td>{r.category}</td>
                <td>{r.applied}</td>
                <td>{r.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
