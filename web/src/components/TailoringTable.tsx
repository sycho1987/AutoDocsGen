import type { ControlLevel, DocumentTypeTemplate } from "../api/types";
import type { TailoringChoices, TailoringMode } from "../lib/tailoring";

// docTypes는 프로젝트의 적용 규정·수준에 맞춘 규칙이다(GET /document-types?level=&manual=). 유연이면 필수는 SRS·SDD·통합시험 문서뿐이라 "필수"로 표시한다.
function categoryBadge(t: DocumentTypeTemplate, level: ControlLevel) {
  if (t.standardizationRequired) return <span className="badge badge-danger">{level === "FLEXIBLE" ? "필수" : "필수 규격화"}</span>;
  if (t.defaultTarget) return <span className="badge badge-primary">기본 작성</span>;
  return <span className="badge">선택</span>;
}

/** 산출물별로 작성 / 제외 / 포함을 고르고 사유를 적는 표. 필수 규격화 대상은 제외를 고를 수 없다. */
export function TailoringTable({
  level = "STRICT",
  docTypes,
  choices,
  initial,
  errors,
  onChange,
}: {
  level?: ControlLevel;
  docTypes: DocumentTypeTemplate[];
  choices: TailoringChoices;
  /** 이미 제외돼 있던 문서는 '제외'를 계속 보여 줄 수 있어야 하므로, 저장된 초기 선택을 함께 받는다. */
  initial: TailoringChoices;
  errors: Record<string, string>;
  onChange: (code: string, patch: Partial<TailoringChoices[string]>) => void;
}) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th scope="col">코드</th>
            <th scope="col">문서명</th>
            <th scope="col">구분</th>
            <th scope="col">적용</th>
            <th scope="col">사유 / 대체 산출물</th>
          </tr>
        </thead>
        <tbody>
          {docTypes.map((t) => {
            const c = choices[t.code];
            const canExclude = !t.standardizationRequired || initial[t.code]?.mode === "EXCLUDE";
            return (
              <tr key={t.code}>
                <td>{t.code}</td>
                <td>{t.nameKr}</td>
                <td>{categoryBadge(t, level)}</td>
                <td>
                  <select
                    className="select"
                    aria-label={`${t.code} 적용`}
                    value={c.mode}
                    onChange={(e) => onChange(t.code, { mode: e.target.value as TailoringMode })}
                  >
                    <option value="WRITE">작성</option>
                    {canExclude && <option value="EXCLUDE">제외</option>}
                    {t.mergeableInto && <option value="MERGE">{t.mergeableInto}에 포함</option>}
                  </select>
                </td>
                <td>
                  {c.mode !== "WRITE" && (
                    <div className="stack gap-1">
                      <input
                        className="input"
                        aria-label={`${t.code} 사유`}
                        placeholder={t.defaultTarget ? "사유 (필수)" : "사유 (선택)"}
                        value={c.note}
                        onChange={(e) => onChange(t.code, { note: e.target.value })}
                      />
                      {c.mode === "EXCLUDE" && (
                        <input
                          className="input"
                          aria-label={`${t.code} 대체 산출물`}
                          placeholder="대체 산출물 (있으면)"
                          value={c.substitute}
                          onChange={(e) => onChange(t.code, { substitute: e.target.value })}
                        />
                      )}
                      {errors[t.code] && <span className="hint text-danger">{errors[t.code]}</span>}
                    </div>
                  )}
                  {c.mode === "WRITE" && errors[t.code] && <span className="hint text-danger">{errors[t.code]}</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
