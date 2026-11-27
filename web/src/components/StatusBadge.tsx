// 문서 상태 배지. 상태는 제외·계획·작성 중뿐이다(승인 절차 없음).
const LABELS: Record<string, { label: string; tone: string }> = {
  TAILORED_OUT: { label: "제외", tone: "badge-neutral" },
  PLANNED: { label: "계획", tone: "badge-neutral" },
  DRAFTING: { label: "작성중", tone: "badge-primary" },
};

export function StatusBadge({ status }: { status: string }) {
  const meta = LABELS[status] ?? { label: status, tone: "badge-neutral" };
  return <span className={`badge ${meta.tone}`}>{meta.label}</span>;
}
