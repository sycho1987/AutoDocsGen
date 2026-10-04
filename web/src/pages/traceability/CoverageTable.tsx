import type { TraceabilityMatrixRow } from "../../api/traceability-types";

export function CoverageTable({ matrix }: { matrix: TraceabilityMatrixRow[] | null }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th scope="col">요구사항</th>
            <th scope="col">상위 요구사항</th>
            <th scope="col">카테고리</th>
            <th scope="col">연결된 설계</th>
            <th scope="col">연결된 시험</th>
            <th scope="col">커버리지</th>
          </tr>
        </thead>
        <tbody>
          {matrix?.map((row) => (
            <tr key={row.requirement.id}>
              <td>{row.requirement.id}</td>
              <td>{row.requirement.parentRequirementId ?? "-"}</td>
              <td>{row.requirement.category}</td>
              <td>{row.designs.map((d) => d.id).join(", ") || "-"}</td>
              <td>{row.tests.map((t) => t.id).join(", ") || "-"}</td>
              <td>
                {row.hasCoverageGap ? (
                  <span className="badge badge-danger">갭</span>
                ) : (
                  <span className="badge badge-success">연결됨</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {matrix?.length === 0 && <div className="empty-state">등록된 요구사항이 없습니다.</div>}
    </div>
  );
}
