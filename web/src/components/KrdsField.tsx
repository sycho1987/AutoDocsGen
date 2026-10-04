import { useId, useState, type InputHTMLAttributes, type ReactNode } from "react";

// KRDS "텍스트 입력 필드": 레이블(placeholder로 대신하지 않음) + 입력 + 도움말(hint) / 오류 hint.
// 오류가 있으면 aria-invalid와 aria-describedby로 입력과 연결해 스크린리더가 함께 읽는다.
interface KrdsFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "className"> {
  label: string;
  /** 입력 방법 안내(예: 8자 이상) */
  hint?: ReactNode;
  /** 이 필드의 오류 메시지. 있으면 오류 상태로 표시한다 */
  error?: string | null;
  /** 필수 표시를 보여 줄지(기본 true — 레이블 옆에 "필수") */
  requiredMark?: boolean;
}

export function KrdsField({ label, hint, error, requiredMark = true, required, ...input }: KrdsFieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className="krds-form-group">
      <label className="krds-form-label" htmlFor={id}>
        {label}
        {required && requiredMark && <span className="krds-required"> 필수</span>}
      </label>
      <input {...input} id={id} className="krds-input" required={required} aria-invalid={error ? true : undefined} aria-describedby={describedBy} />
      {hint && (
        <p className="krds-hint" id={hintId}>
          {hint}
        </p>
      )}
      {error && (
        <p className="krds-hint krds-hint-invalid" id={errorId}>
          {error}
        </p>
      )}
    </div>
  );
}

const EyeIcon = ({ off }: { off: boolean }) => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M1.5 12S5.5 5 12 5s10.5 7 10.5 7-4 7-10.5 7S1.5 12 1.5 12Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
    <circle cx="12" cy="12" r="3.2" stroke="currentColor" strokeWidth="1.8" />
    {off && <path d="M4 4l16 16" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />}
  </svg>
);

// KRDS "텍스트 입력 필드(아이콘)": 비밀번호 보기/가리기 버튼. 버튼의 이름은 화면에 보이지 않는 텍스트로 제공하고 상태는 aria-pressed로 알린다.
export function KrdsPasswordField({ label, hint, error, requiredMark = true, required, ...input }: KrdsFieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const [visible, setVisible] = useState(false);
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className="krds-form-group">
      <label className="krds-form-label" htmlFor={id}>
        {label}
        {required && requiredMark && <span className="krds-required"> 필수</span>}
      </label>
      <div className="krds-input-wrap">
        <input {...input} id={id} className="krds-input" type={visible ? "text" : "password"} required={required} aria-invalid={error ? true : undefined} aria-describedby={describedBy} />
        <button type="button" className="krds-input-toggle" aria-pressed={visible} onClick={() => setVisible((v) => !v)}>
          <span className="sr-only">{visible ? "입력한 비밀번호 가리기" : "입력한 비밀번호 보기"}</span>
          <EyeIcon off={visible} />
        </button>
      </div>
      {hint && (
        <p className="krds-hint" id={hintId}>
          {hint}
        </p>
      )}
      {error && (
        <p className="krds-hint krds-hint-invalid" id={errorId}>
          {error}
        </p>
      )}
    </div>
  );
}
