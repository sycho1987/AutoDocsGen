import type { TraceabilityMatrixRow } from "../../api/traceability-types";
import { DESIGN_TYPES } from "./ManageDialogs";

// 추적표: 요구사항(식별자·종류·요구사항명) → 설계(식별자·종류) → 시험(식별자). 한 요구사항에 여럿이 연결되면 줄을 나눠 보여 준다.
const lines = (items: string[]) =>
  items.length === 0 ? (
    "-"
  ) : (
    <div className="stack gap-1">
      {items.map((x) => (
        <span key={x}>{x}</span>
      ))}
    </div>
  );

export function CoverageTable({ matrix }: { matrix: TraceabilityMatrixRow[] | null }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th scope="col">요구사항 식별자</th>
            <th scope="col">종류</th>
            <th scope="col">요구사항명</th>
            <th scope="col">상위 요구사항</th>
            <th scope="col">설계 식별자</th>
            <th scope="col">설계 종류</th>
            <th scope="col">시험 식별자</th>
            <th scope="col">커버리지</th>
          </tr>
        </thead>
        <tbody>
          {matrix?.map((row) => (
            <tr key={row.requirement.id}>
              <td>{row.requirement.id}</td>
              <td>{row.requirement.category}</td>
              <td>{row.requirement.description ?? "-"}</td>
              <td>{row.requirement.parentRequirementId ?? "-"}</td>
              <td>{lines(row.designs.map((d) => d.id))}</td>
              <td>{lines(row.designs.map((d) => DESIGN_TYPES[d.type] ?? d.type))}</td>
              <td>{lines(row.tests.map((t) => t.id))}</td>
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
