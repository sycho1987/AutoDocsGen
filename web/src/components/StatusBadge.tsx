const LABELS: Record<string, { label: string; tone: string }> = {
  TAILORED_OUT: { label: "제외", tone: "badge-neutral" },
  PLANNED: { label: "계획", tone: "badge-neutral" },
  DRAFTING: { label: "작성중", tone: "badge-primary" },
  REVIEW: { label: "검토중", tone: "badge-warning" },
  APPROVED: { label: "승인", tone: "badge-success" },
  BASELINED: { label: "기준선", tone: "badge-info" },
  DRAFT: { label: "초안", tone: "badge-neutral" },
  IN_REVIEW: { label: "검토중", tone: "badge-warning" },
  REVIEW_REQUESTED: { label: "검토의뢰", tone: "badge-warning" },
  AGENCY_REVIEW: { label: "관련기관검토", tone: "badge-warning" },
  REVIEW_MEETING: { label: "검토회의", tone: "badge-warning" },
  RESULT_REFLECTED: { label: "결과반영", tone: "badge-info" },
  NOTIFIED: { label: "통보완료", tone: "badge-success" },
  REQUESTED: { label: "요청", tone: "badge-neutral" },
  UNDER_REVIEW: { label: "검토중", tone: "badge-warning" },
  DELIBERATED: { label: "심의완료", tone: "badge-info" },
  CONDITIONAL: { label: "조건부승인", tone: "badge-warning" },
  REJECTED: { label: "기각", tone: "badge-danger" },
  REFLECTED: { label: "반영완료", tone: "badge-success" },
};

export function StatusBadge({ status }: { status: string }) {
  const meta = LABELS[status] ?? { label: status, tone: "badge-neutral" };
  return <span className={`badge ${meta.tone}`}>{meta.label}</span>;
}
