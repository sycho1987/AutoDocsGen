import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api/client";
import type { MilestoneReadiness } from "../../api/traceability-types";
import { EditCard, OpenLink } from "../../components/EditCard";
import { ReadinessCard } from "../traceability/ReadinessCard";

// 프로젝트 홈 "구성·요구사항" 탭의 요구사항 카드: 요구사항 화면의 각 탭으로 가는 길.
export function RequirementsCard({ projectId }: { projectId: string }) {
  const to = (tab: string) => `/projects/${projectId}/requirements${tab ? `?tab=${tab}` : ""}`;
  return (
    <EditCard
      anchorId="card-requirements"
      title="요구사항"
      hint="검토회의 순서대로 체계 요구사항 → SW 요구사항 → 설계 결정·할당 → 시험을 작성하면 SSRS·SRS·SDD·STD의 해당 장절과 추적성 표가 자동으로 맞춰집니다. 설계 할당은 위에 등록한 CSC/CSU를 고릅니다."
      editing={false}
      headerExtra={<OpenLink to={to("")}>요구사항 열기</OpenLink>}
    >
      <nav aria-label="요구사항 바로 가기" className="row gap-2">
        <Link className="btn btn-tertiary" to={to("system")}>체계 요구사항</Link>
        <Link className="btn btn-tertiary" to={to("software")}>SW 요구사항</Link>
        <Link className="btn btn-tertiary" to={to("design")}>설계 결정·할당</Link>
        <Link className="btn btn-tertiary" to={to("test")}>시험</Link>
        <Link className="btn btn-tertiary" to={to("trace")}>추적표</Link>
        <Link className="btn btn-tertiary" to={to("manage")}>식별자 · 엑셀</Link>
      </nav>
    </EditCard>
  );
}

// 프로젝트 홈 "일정" 탭: 일정의 검토회의(마일스톤 이름에 SRR·PDR 등 약어)와 그 회의의 준비도, 회의 발표자료 초안(PPTX).
export function ReviewReadinessCard({ projectId, refreshKey }: { projectId: string; /** 일정을 저장하면 다시 읽는다 */ refreshKey: unknown }) {
  const [readiness, setReadiness] = useState<MilestoneReadiness[]>([]);
  useEffect(() => {
    let live = true;
    api.get<{ milestones: MilestoneReadiness[] }>(`/projects/${projectId}/milestone-readiness`).then((r) => live && setReadiness(r.milestones)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [projectId, refreshKey]);
  return <ReadinessCard milestones={readiness} projectId={projectId} />;
}
