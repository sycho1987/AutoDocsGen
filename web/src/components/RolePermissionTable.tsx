import { useEffect, useState } from "react";
import { api } from "../api/client";
import type { PermissionTable } from "../api/types";

// 역할별 권한표(서버의 권한표를 그대로 보여 준다). 역할을 고르는 화면에서 접어 두고 필요할 때 펼쳐 본다.
export function RolePermissionTable() {
  const [table, setTable] = useState<PermissionTable | null>(null);
  useEffect(() => {
    api.get<PermissionTable>("/permissions").then(setTable).catch(() => setTable(null));
  }, []);
  if (!table) return null;
  return (
    <details className="krds-disclosure">
      <summary>역할별 권한 보기</summary>
      <div className="expand-in table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">역할</th>
              {table.capabilities.map((c) => (
                <th key={c.id}>{c.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.roles.map((r) => (
              <tr key={r.role}>
                <td>{r.label}</td>
                {table.capabilities.map((c) => (
                  <td key={c.id}>{r.capabilities.includes(c.id) ? "●" : ""}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <span className="hint">프로젝트 참여자 관리·프로젝트 삭제는 역할이 아니라 프로젝트 소유자(또는 전체 관리자)만 할 수 있습니다.</span>
    </details>
  );
}
