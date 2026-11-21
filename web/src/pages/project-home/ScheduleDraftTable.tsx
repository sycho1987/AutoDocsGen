// 프로젝트 일정 편집 표: 작업(구분·이름·시작·종료)과 마일스톤 회의(이름·날짜) 한 줄씩.
export interface Draft {
  key: string;
  id: string | null; // 서버에 있는 항목이면 id
  kind: "TASK" | "MILESTONE";
  groupName: string;
  name: string;
  startDate: string;
  endDate: string;
}

export function ScheduleDraftTable({ drafts, onPatch, onRemove }: { drafts: Draft[]; onPatch: (key: string, p: Partial<Draft>) => void; onRemove: (key: string) => void }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th scope="col">종류</th>
            <th scope="col">구분(빌드·단계)</th>
            <th scope="col">이름</th>
            <th scope="col">시작일(날짜)</th>
            <th scope="col">종료일</th>
            <th scope="col">
              <span className="sr-only">삭제</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {drafts.map((d, n) => {
            const task = d.kind === "TASK";
            const who = `${n + 1}번째 ${task ? "작업" : "마일스톤"}`;
            return (
              <tr key={d.key}>
                <td>{task ? "작업" : "마일스톤 회의"}</td>
                <td>{task && <input className="input" aria-label={`${who} 구분`} placeholder="예: 빌드1" value={d.groupName} onChange={(e) => onPatch(d.key, { groupName: e.target.value })} />}</td>
                <td>
                  <input className="input" aria-label={`${who} 이름`} placeholder={task ? "예: 요구사항 분석/설계" : "예: 설계검토회"} value={d.name} onChange={(e) => onPatch(d.key, { name: e.target.value })} />
                </td>
                <td>
                  <input className="input" type="date" aria-label={`${who} ${task ? "시작일" : "날짜"}`} value={d.startDate} onChange={(e) => onPatch(d.key, { startDate: e.target.value })} />
                </td>
                <td>{task && <input className="input" type="date" aria-label={`${who} 종료일`} value={d.endDate} onChange={(e) => onPatch(d.key, { endDate: e.target.value })} />}</td>
                <td>
                  <button type="button" className="btn btn-ghost" aria-label={`${who} 삭제`} onClick={() => onRemove(d.key)}>
                    삭제
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
