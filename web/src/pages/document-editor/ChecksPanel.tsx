import type { CheckFinding, CheckResult, CheckSeverity } from "../../api/types";

const LABEL: Record<CheckSeverity, string> = { ERROR: "오류", WARNING: "경고", INFO: "참고" };
const BADGE: Record<CheckSeverity, string> = { ERROR: "badge-danger", WARNING: "badge-warning", INFO: "badge-neutral" };

export function ChecksSummary({ result }: { result: CheckResult }) {
  const { errors, warnings, infos } = result.summary;
  return (
    <span className="row gap-1">
      <span className={`badge ${errors ? "badge-danger" : "badge-success"}`}>오류 {errors}</span>
      <span className={`badge ${warnings ? "badge-warning" : "badge-neutral"}`}>경고 {warnings}</span>
      <span className="badge badge-neutral">참고 {infos}</span>
    </span>
  );
}

/** 점검 결과 목록. 오류 → 경고 → 참고 순이며 절 번호가 있으면 그 절로 이동할 수 있다. */
export function ChecksPanel({
  result,
  onSelectChapter,
}: {
  result: CheckResult | null;
  onSelectChapter: (chapterNo: string) => void;
}) {
  if (!result) return <p className="hint">점검 중...</p>;
  const groups: [CheckSeverity, CheckFinding[]][] = (["ERROR", "WARNING", "INFO"] as const).map((sev) => [
    sev,
    result.findings.filter((f) => f.severity === sev),
  ]);

  return (
    <div className="stack gap-2">
      <div className="row between">
        <strong>{result.mode === "VERSION" ? "확정 버전 점검" : "작성 중인 내용 점검"}</strong>
        <ChecksSummary result={result} />
      </div>
      {result.findings.length === 0 && <span className="hint">점검 항목이 없습니다.</span>}
      {groups.map(([severity, items]) =>
        items.length === 0 ? null : (
          <details key={severity} open={severity !== "INFO"}>
            <summary>
              <span className={`badge ${BADGE[severity]}`}>{LABEL[severity]}</span> {items.length}건
            </summary>
            <ul className="stack gap-1 mt-2">
              {items.map((f, i) => (
                <li key={`${f.code}-${f.chapterNo ?? ""}-${i}`} className="row between gap-1">
                  <span className="flex-1">{f.message}</span>
                  {f.chapterNo && (
                    <button className="btn btn-ghost" onClick={() => onSelectChapter(f.chapterNo!)}>
                      {f.chapterNo}로 이동
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </details>
        )
      )}
    </div>
  );
}
