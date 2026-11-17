import { useState } from "react";
import type { RequirementMeta } from "../../api/traceability-types";

// 표 안에서 바로 고치는 칸. 글자 칸은 포커스를 잃을 때 바뀌었으면 저장하고, 고르는 칸은 바꾸는 즉시 저장한다.
// 저장 뒤 목록을 다시 읽으면 key(값 포함)가 바뀌어 칸이 새 값으로 다시 그려진다.

export function InlineText({ label, value, disabled, maxLength = 300, onSave }: { label: string; value: string | null; disabled?: boolean; maxLength?: number; onSave: (v: string | null) => void }) {
  return (
    <input
      key={value ?? ""}
      className="input"
      aria-label={label}
      maxLength={maxLength}
      defaultValue={value ?? ""}
      disabled={disabled}
      onBlur={(e) => {
        const next = e.target.value.trim();
        if (next !== (value ?? "").trim()) onSave(next || null);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

/** 여러 개를 고르는 체크박스. 고른 값을 바로 보여 주고(저장이 끝날 때까지 이전 값으로 돌아가지 않게) 저장한다. 서버 값이 바뀌면 key로 새로 그린다. */
export function CheckList({ label, options, value, disabled, onSave }: { label: string; options: { value: string; label: React.ReactNode; className?: string }[]; value: string[]; disabled?: boolean; onSave: (v: string[]) => void }) {
  return <CheckListInner key={value.join(",")} label={label} options={options} value={value} disabled={disabled} onSave={onSave} />;
}
function CheckListInner({ label, options, value, disabled, onSave }: { label: string; options: { value: string; label: React.ReactNode; className?: string }[]; value: string[]; disabled?: boolean; onSave: (v: string[]) => void }) {
  const [cur, setCur] = useState(value);
  return (
    <div className="row gap-2" role="group" aria-label={label}>
      {options.map((o) => (
        <label key={o.value} className={o.className ?? "row gap-1 nowrap"}>
          <input
            type="checkbox"
            checked={cur.includes(o.value)}
            disabled={disabled}
            onChange={(e) => {
              const next = e.target.checked ? [...cur, o.value] : cur.filter((c) => c !== o.value);
              setCur(next);
              onSave(next);
            }}
          />
          {o.label}
        </label>
      ))}
    </div>
  );
}

export function MethodChecks({ label, meta, value, disabled, onSave }: { label: string; meta: RequirementMeta | null; value: string[]; disabled?: boolean; onSave: (v: string[]) => void }) {
  return <CheckList label={label} options={(meta?.verificationMethods ?? []).map((m) => ({ value: m.code, label: m.label }))} value={value} disabled={disabled} onSave={onSave} />;
}

/** 세부 구분(문서의 절). 첫 항목은 기본값이라 빈 값으로 저장한다. */
export function SubcategorySelect({ label, meta, category, system, value, disabled, onSave }: { label: string; meta: RequirementMeta | null; category: string; system: boolean; value: string | null; disabled?: boolean; onSave: (v: string | null) => void }) {
  const options = (meta?.subcategories ?? []).filter((s) => s.category === category && (!s.systemOnly || system));
  return (
    <select key={value ?? ""} className="select" aria-label={label} defaultValue={value ?? ""} disabled={disabled || options.length <= 1} onChange={(e) => onSave(e.target.value || null)}>
      {options.map((s, i) => (
        <option key={s.code} value={i === 0 ? "" : s.code}>
          {s.label} ({system ? `SSRS ${s.ssrs}` : `SRS ${s.srs ?? "-"}`})
        </option>
      ))}
    </select>
  );
}
