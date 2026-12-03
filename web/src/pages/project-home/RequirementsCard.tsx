import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api/client";
import type { ControlLevel } from "../../api/types";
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
// 유연 프로젝트는 열지 않는 회의를 골라 준비도에서 뺄 수 있다(PATCH /projects/:id의 skippedMilestones).
type ReadinessResponse = { milestones: MilestoneReadiness[]; catalog: { code: string; name: string }[]; controlLevel: ControlLevel; skipped: string[] };

export function ReviewReadinessCard({ projectId, refreshKey, onError }: { projectId: string; /** 일정을 저장하면 다시 읽는다 */ refreshKey: unknown; onError?: (err: unknown) => void }) {
  const [data, setData] = useState<ReadinessResponse | null>(null);
  const [saved, setSaved] = useState(0);
  useEffect(() => {
    let live = true;
    api.get<ReadinessResponse>(`/projects/${projectId}/milestone-readiness`).then((r) => live && setData(r)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [projectId, refreshKey, saved]);
  if (!data) return null;
  return (
    <>
      {data.controlLevel === "FLEXIBLE" && (
        <SkippedMilestones
          key={data.skipped.join(",")}
          catalog={data.catalog}
          skipped={data.skipped}
          onSave={async (next) => {
            try {
              await api.patch(`/projects/${projectId}`, { skippedMilestones: next });
              setSaved((n) => n + 1);
            } catch (err) {
              onError?.(err);
            }
          }}
        />
      )}
      <ReadinessCard milestones={data.milestones} projectId={projectId} />
    </>
  );
}

/** 유연 프로젝트에서 열지 않는 검토회의 고르기. 고르면 바로 저장한다. */
function SkippedMilestones({ catalog, skipped, onSave }: { catalog: { code: string; name: string }[]; skipped: string[]; onSave: (next: string[]) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  // 누르면 바로 보이게 한다(저장은 뒤에서). 서버 값이 바뀌면 부모가 key로 다시 만든다.
  const [value, setValue] = useState(skipped);
  return (
    <section className="card mb-0" aria-labelledby="skipped-title">
      <h2 id="skipped-title">열지 않는 검토회의</h2>
      <p className="hint">유연 프로젝트는 사업에서 열지 않는 검토회의를 준비도에서 뺄 수 있습니다. 준비도의 미비 항목은 경고로 표시됩니다.</p>
      <div className="row gap-3" role="group" aria-label="열지 않는 검토회의">
        {catalog.map((m) => (
          <label key={m.code} className="row gap-1 nowrap">
            <input
              type="checkbox"
              disabled={busy}
              checked={value.includes(m.code)}
              onChange={async (e) => {
                const next = catalog.map((c) => c.code).filter((c) => (c === m.code ? e.target.checked : value.includes(c)));
                setValue(next);
                setBusy(true);
                await onSave(next);
                setBusy(false);
              }}
            />
            {m.code} {m.name}
          </label>
        ))}
      </div>
    </section>
  );
}
