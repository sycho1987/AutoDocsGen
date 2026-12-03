import { useId } from "react";
import type { ControlLevel, ProgramTypeInfo } from "../api/types";
import { controlError, defaultLevelOf, levelHint, LEVEL_LABEL, type ProgramControl } from "../lib/programType";

/** 사업 유형·절차 적용 수준·(기본과 다를 때) 사유 입력. 새 프로젝트와 복제에서 쓴다. 유형을 바꾸면 수준은 그 유형의 기본값으로 돌아간다. */
export function ProgramTypeFields({ types, value, onChange, flexibleDocs }: { types: ProgramTypeInfo[]; value: ProgramControl; onChange: (v: ProgramControl) => void; flexibleDocs?: string[] }) {
  const uid = useId();
  const defaultLevel = defaultLevelOf(types, value.programType);
  const differs = value.controlLevel !== defaultLevel;
  const error = controlError(types, value);
  return (
    <div className="stack gap-2">
      <div className="row">
        <div className="field flex-1">
          <label htmlFor={`${uid}-type`}>사업 유형</label>
          <select
            id={`${uid}-type`}
            className="select"
            value={value.programType}
            onChange={(e) => onChange({ programType: e.target.value, controlLevel: defaultLevelOf(types, e.target.value), controlLevelReason: "" })}
          >
            {types.map((t) => (
              <option key={t.code} value={t.code}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field flex-1">
          <label htmlFor={`${uid}-level`}>절차 적용 수준</label>
          <select
            id={`${uid}-level`}
            className="select"
            value={value.controlLevel}
            aria-describedby={`${uid}-level-hint`}
            onChange={(e) => onChange({ ...value, controlLevel: e.target.value as ControlLevel })}
          >
            {(["STRICT", "FLEXIBLE"] as const).map((l) => (
              <option key={l} value={l}>
                {LEVEL_LABEL[l]}
                {l === defaultLevel ? " (이 유형의 기본)" : ""}
              </option>
            ))}
          </select>
        </div>
      </div>
      <span id={`${uid}-level-hint`} className="hint">
        {levelHint(value.controlLevel, flexibleDocs)} 사업 유형과 수준은 만든 뒤에 바꿀 수 없습니다(바꾸려면 복제).
      </span>
      {differs && (
        <div className="field">
          <label htmlFor={`${uid}-reason`}>기본 수준과 다르게 정한 사유 (필수)</label>
          <input
            id={`${uid}-reason`}
            className="input"
            value={value.controlLevelReason}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${uid}-reason-error` : undefined}
            onChange={(e) => onChange({ ...value, controlLevelReason: e.target.value })}
          />
          {error && (
            <span id={`${uid}-reason-error`} className="hint text-danger">
              {error}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
