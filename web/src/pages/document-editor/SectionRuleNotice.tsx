import type { DocumentSection } from "../../api/types";

/** 현재 절에 적용되는 작성 규칙(엄격한 부분/유연한 부분)을 짧게 알려 준다. */
export function SectionRuleNotice({ section }: { section: DocumentSection }) {
  const { requirementLevel: level, ruleNote, notApplicable, contentFlexible, naAllowed } = section;
  const lines: string[] = [];
  if (level === "REQUIRED") {
    lines.push(
      naAllowed
        ? "표준 목차의 필수 절입니다(삭제 불가). 가이드에서 '해당없음' 기재를 허용하므로 해당 사항이 없으면 '해당없음'으로 표시할 수 있습니다."
        : "표준 목차의 필수 절입니다(삭제 불가). 해당 사항이 없으면 사유를 남기고 '해당없음'으로 표시하세요."
    );
  } else if (level === "CONDITIONAL") {
    lines.push(`조건부 절: ${ruleNote ?? "조건을 만족할 때만 사유를 남기고 삭제할 수 있습니다."}`);
  } else if (level === "OPTIONAL") {
    lines.push(`생략 가능: ${ruleNote ?? "필요하지 않으면 삭제할 수 있습니다."}`);
  }
  if (section.contentLock === "FIXED") lines.push("🔒 표준 문안·고정 형식 절입니다. 내용을 고치거나 블록을 추가·삭제할 수 없습니다(프로젝트 정보를 바꾼 뒤 '양식 예시 다시 가져오기'로 문안을 다시 채웁니다).");
  if (section.contentLock === "EDIT_ONLY") lines.push("🔒 고정 형식 절입니다. 기존 내용의 첨삭만 가능하고 블록은 추가·삭제할 수 없습니다.");
  if (contentFlexible) lines.push("가이드상 내용·형식을 상황에 맞게 첨삭할 수 있는 절입니다.");

  if (!notApplicable && lines.length === 0) return null;
  return (
    <div className="stack gap-1 mb-3">
      {notApplicable && (
        <div role="status" className="banner banner-info">
          이 절은 '해당없음'으로 표시되었습니다{notApplicable.reason ? ` (사유: ${notApplicable.reason})` : ""}.
        </div>
      )}
      {lines.map((line) => (
        <span key={line} className="hint">
          {line}
        </span>
      ))}
    </div>
  );
}
