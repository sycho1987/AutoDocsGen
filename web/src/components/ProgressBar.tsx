// 진도 막대: 보조기기에는 progressbar 역할과 값을, 눈으로는 막대와 숫자를 보여 준다.
export function ProgressBar({ percent, label, detail }: { percent: number | null; label: string; detail?: string }) {
  if (percent === null) return <span className="hint">-</span>;
  return (
    <div className="progress-bar-wrap" title={detail}>
      <div className="progress-bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={`${percent}%`}>
        <div className="progress-bar-fill" style={{ width: `${percent}%` }} />
      </div>
      <strong className="progress-bar-text">{percent}%</strong>
    </div>
  );
}
