import { type RequirementItem, requirementName, type TestCase, TEST_STATUS_LABEL, type TestStatus, type TraceLink } from "../../api/traceability-types";

// 시험 케이스 목록: 시험명·확인하는 요구사항·절차 수·상태. [명세]로 시험 명세 창을 연다.
const BADGE: Record<TestStatus, string> = { NOT_STARTED: "badge-neutral", PASS: "badge-success", FAIL: "badge-danger", BLOCKED: "badge-warning" };

export function TestCaseTable({ tests, requirements, links, onSpec }: { tests: TestCase[]; requirements: RequirementItem[]; links: TraceLink[]; /** 명세 창을 연다(수정 권한이 없으면 없음) */ onSpec?: (t: TestCase) => void }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th scope="col">시험 식별자</th>
            <th scope="col">시험명</th>
            <th scope="col">확인하는 요구사항</th>
            <th scope="col">절차</th>
            <th scope="col">상태</th>
          </tr>
        </thead>
        <tbody>
          {tests.map((t) => {
            const reqIds = [...new Set(links.filter((l) => l.testId === t.id).map((l) => l.requirementId))];
            return (
              <tr key={t.id}>
                <td>{t.id}</td>
                <td>
                  {t.description || "-"}
                  {onSpec && (
                    <button className="btn btn-ghost" aria-label={`${t.id} 시험 명세`} onClick={() => onSpec(t)}>
                      명세
                    </button>
                  )}
                </td>
                <td>
                  {reqIds.length === 0 ? (
                    <span className="badge badge-warning">미연결</span>
                  ) : (
                    <div className="stack gap-1">
                      {reqIds.map((id) => {
                        const r = requirements.find((x) => x.id === id);
                        return (
                          <span key={id}>
                            {id} {r ? requirementName(r) : ""}
                          </span>
                        );
                      })}
                    </div>
                  )}
                </td>
                <td>{t.spec.steps.length}단계</td>
                <td>
                  <span className={`badge ${BADGE[t.status]}`}>{TEST_STATUS_LABEL[t.status]}</span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {tests.length === 0 && <div className="empty-state">등록된 시험이 없습니다. 위쪽 "시험 식별자" 카드의 편집에서 추가하세요.</div>}
    </div>
  );
}
