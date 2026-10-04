export function RegisteredList({ items, empty }: { items: string[]; empty: string }) {
  if (items.length === 0) return <span className="hint">{empty}</span>;
  return (
    <div className="stack gap-1 scroll-y-10rem">
      {items.map((item) => (
        <span key={item} className="hint">
          {item}
        </span>
      ))}
    </div>
  );
}
