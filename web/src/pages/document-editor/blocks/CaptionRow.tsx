

export function CaptionRow({
  placeholder,
  caption,
  busy,
  onChange,
  onSave,
}: {
  placeholder: string;
  caption: string;
  busy: boolean;
  onChange: (caption: string) => void;
  onSave: (caption: string) => void;
}) {
  return (
    <div className="row">
      <input
        className="input flex-1"
        placeholder={placeholder}
        value={caption}
        onChange={(e) => onChange(e.target.value)}
 />
      <button className="btn btn-secondary" disabled={busy} onClick={() => onSave(caption)}>
        캡션 저장
      </button>
    </div>
  );
}
