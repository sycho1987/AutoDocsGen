import { type RequirementItem, type RequirementMeta, requirementName, type TraceabilityMatrixRow } from "../../api/traceability-types";
import { sectionLabel } from "./sectionLabel";
import type { Device } from "../../api/types";
import { deviceCode } from "../../lib/identifiers";
import { DESIGN_TYPES } from "./constants";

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

export function CoverageTable({ matrix, devices, meta, onSpec }: { matrix: TraceabilityMatrixRow[] | null; devices: Device[]; meta: RequirementMeta | null; /** 명세 창을 연다(수정 권한이 없으면 없음) */ onSpec?: (r: RequirementItem) => void }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th scope="col">요구사항 식별자</th>
            <th scope="col">종류</th>
            <th scope="col">담당</th>
            <th scope="col">요구사항명</th>
            <th scope="col">반영 절</th>
            <th scope="col">설계 결정</th>
            <th scope="col">상위 요구사항 · 할당</th>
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
              <td>
                {row.requirement.deviceId ? (
                  <>
                    {(() => {
                      const d = devices.find((x) => x.id === row.requirement.deviceId);
                      return d ? deviceCode(d) : row.requirement.deviceId;
                    })()}
                    {row.requirement.softwareUnitName && <span className="hint block">{row.requirement.softwareUnitName}</span>}
                  </>
                ) : (
                  <span className="hint">체계</span>
                )}
              </td>
              <td>
                {requirementName(row.requirement) || "-"}
                {onSpec && (
                  <button className="btn btn-ghost" aria-label={`${row.requirement.id} 명세`} onClick={() => onSpec(row.requirement)}>
                    명세
                  </button>
                )}
              </td>
              <td>{sectionLabel(meta, row.requirement) || "-"}</td>
              <td>
                {!meta?.decisionSections[row.requirement.category] ? (
                  <span className="hint">해당 없음</span>
                ) : row.requirement.designOverview || row.requirement.designDecisions ? (
                  <span className="badge badge-success">작성</span>
                ) : (
                  <span className="badge badge-warning">미작성</span>
                )}
              </td>
              <td>
                {row.requirement.deviceId ? (
                  lines(row.requirement.parentRequirementIds ?? [])
                ) : (row.requirement.allocatedTo ?? []).length > 0 ? (
                  <span className="hint">할당 {row.requirement.allocatedTo!.length}건</span>
                ) : (
                  <span className="badge badge-warning">미할당</span>
                )}
              </td>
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
