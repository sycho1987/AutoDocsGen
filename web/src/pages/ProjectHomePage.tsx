import { useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import type {
  ContentBlock,
  Device,
  DocumentTypeTemplate,
  ProjectMember,
  ProjectProgress,
  Project,
  ProjectDocument,
} from "../api/types";
import { projectHomeHelp } from "../help/content";
import { useHelp } from "../help/useHelp";
import { usePageActions } from "../lib/usePageActions";
import { useProjectAccess } from "../lib/useProjectAccess";
import { ROLE_LABELS } from "../lib/roles";
import { ConsistencyCard } from "./project-home/ConsistencyCard";
import { DocumentsCard } from "./project-home/DocumentsCard";
import { DocumentsZipCard } from "./project-home/DocumentsZipCard";
import { ScheduleCard } from "./project-home/ScheduleCard";
import { ReviewReadinessCard } from "./project-home/RequirementsCard";
import { DiagramsCard } from "./project-home/DiagramsCard";
import { MembersCard } from "./project-home/MembersCard";
import { TransferCard } from "./project-home/TransferCard";
import { useDevices } from "./project-home/useDevices";
import { OverviewTab } from "./project-home/OverviewTab";
import { HomeHeader } from "./project-home/HomeHeader";
import { ProjectCommonSection } from "./project-home/ProjectCommonSection";
import { ConfigTab } from "./project-home/ConfigTab";
import { Tabs, type TabItem } from "../components/Tabs";
import { TailoringSummaryCard } from "./project-home/TailoringSummaryCard";

const HOME_TABS = ["overview", "schedule", "docs", "config", "diagrams", "settings"];

export function ProjectHomePage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { access, can } = useProjectAccess(projectId);
  const canEdit = can("EDIT");
  useHelp(useMemo(() => projectHomeHelp(canEdit), [canEdit]));
  const [params, setParams] = useSearchParams();
  const asked = params.get("tab") ?? "";
  const tab = HOME_TABS.includes(asked) ? asked : "overview";
  const goTab = (id: string) => setParams(id === "overview" ? {} : { tab: id }, { replace: true });
  // 개요의 "점검 오류 문서" 칸: 문서 탭을 점검 오류가 있는 문서만으로 연다
  const issuesOnly = tab === "docs" && params.get("issues") === "1";
  const goIssues = () => setParams({ tab: "docs", issues: "1" }, { replace: true });
  const { busy, setBusy, notice, setNotice, showError, run } = usePageActions();
  const [project, setProject] = useState<Project | null>(null);
  const [documents, setDocuments] = useState<ProjectDocument[] | null>(null);
  const [docTypes, setDocTypes] = useState<DocumentTypeTemplate[]>([]);
  const [sharedBlocks, setSharedBlocks] = useState<ContentBlock[] | null>(null);
  const [progress, setProgress] = useState<ProjectProgress | null>(null);
  // 탭 이름 옆에 보여 줄 건수(추적표·참여자는 여기서 건수만 읽는다)
  const [counts, setCounts] = useState<{ requirements: number; gaps: number; members: number } | null>(null);
  const [editingDocSelection, setEditingDocSelection] = useState(false);

  const dev = useDevices({ projectId, run, showError, reload });

  async function reload() {
    if (!projectId) return;
    const base = `/projects/${projectId}`;
    const [p, docs, blocks, devices, prog, matrix, members] = await Promise.all([
      api.get<Project>(base),
      api.get<ProjectDocument[]>(`${base}/documents`),
      api.get<ContentBlock[]>(`${base}/blocks`),
      api.get<Device[]>(`${base}/devices`),
      api.get<ProjectProgress>(`${base}/progress`),
      api.get<{ hasCoverageGap: boolean }[]>(`${base}/traceability-matrix`).catch(() => []),
      api.get<ProjectMember[]>(`${base}/members`).catch(() => []),
    ]);
    // 문서 종류·규칙은 프로젝트의 적용 규정과 절차 적용 수준에 맞춘 것을 읽는다(유연이면 SRS·SDD·통합시험 문서만 필수). 둘 다 바뀌지 않으므로 한 번만.
    const types =
      docTypes.length === 0 ? await api.get<DocumentTypeTemplate[]>(`/document-types?level=${p.controlLevel ?? "STRICT"}&manual=${encodeURIComponent(p.manualVersion)}`) : null;
    setProject(p);
    setDocuments(docs);
    setSharedBlocks(blocks);
    dev.setDevices(devices);
    setProgress(prog);
    setCounts({ requirements: matrix.length, gaps: matrix.filter((r) => r.hasCoverageGap).length, members: members.length });
    if (types) setDocTypes(types);
  }

  useEffect(() => {
    reload().catch(showError);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  function addCsciDocument(documentTypeCode: string, deviceId: string) {
    return run(async () => {
      await api.post(`/projects/${projectId}/documents/instances`, { documentTypeCode, deviceId });
      await reload();
    });
  }

  function saveDocSelection(payload: unknown) {
    return run(async () => {
      await api.put(`/projects/${projectId}/documents`, payload);
      await reload();
      setEditingDocSelection(false);
    });
  }

  function deleteCsciDocument(documentId: string) {
    if (!window.confirm("이 CSCI 전용 문서를 삭제하시겠습니까? 되돌릴 수 없습니다.")) return;
    return run(async () => {
      await api.delete(`/projects/${projectId}/documents/${documentId}`);
      await reload();
    });
  }

  const tabItems: TabItem[] = [
    { id: "overview", label: "개요", badge: progress ? `${progress.percent}%` : undefined },
    { id: "schedule", label: "일정" },
    { id: "docs", label: "문서", badge: progress ? `${progress.documentCount}개` : undefined },
    { id: "config", label: "구성·요구사항", badge: `CSCI ${dev.devices.length}개${counts ? ` · 요구사항 ${counts.requirements}건` : ""}` },
    { id: "diagrams", label: "도식" },
    { id: "settings", label: "설정", badge: counts ? `참여자 ${counts.members}명` : undefined },
  ];

  return (
    <div>
      {notice && (
        <div role="alert" className="banner banner-danger mb-4">
          {notice}
          <button className="btn btn-ghost ml-auto" onClick={() => setNotice(null)}>
            닫기
          </button>
        </div>
      )}

      <HomeHeader
        projectId={projectId ?? ""}
        project={project}
        progress={progress}
        canClone={can("CREATE_PROJECT")}
        isOwner={!!access?.isOwner}
        busy={busy}
        setBusy={setBusy}
        onError={showError}
      />

      {access && !canEdit && (
        <div role="status" className="banner banner-info mb-4">
          이 프로젝트에서 내 역할은 <strong>{ROLE_LABELS[access.role]}</strong>입니다. 작성·수정 권한이 없어 읽기 전용입니다(문서는 편집기에서 열어 볼 수 있습니다).
        </div>
      )}

      <Tabs items={tabItems} active={tab} onChange={goTab} label="프로젝트 홈 구역" idPrefix="home">
        {tab === "overview" && (
          <OverviewTab
            projectId={projectId ?? ""}
            documents={documents}
            progress={progress}
            deviceCount={dev.devices.length}
            requirementCount={counts?.requirements ?? 0}
            gapCount={counts?.gaps ?? 0}
            refreshKey={documents}
            onGoTab={goTab}
            onGoIssues={goIssues}
          >
            <ProjectCommonSection
              projectId={projectId ?? ""}
              project={project}
              sharedBlocks={sharedBlocks}
              canEdit={canEdit}
              busy={busy}
              setBusy={setBusy}
              run={run}
              onError={showError}
              reload={reload}
            />
          </OverviewTab>
        )}

        {tab === "docs" && (
          <fieldset disabled={!canEdit} className="fieldset-plain">
            <DocumentsCard
              key={issuesOnly ? "issues" : "all"}
              initialIssuesOnly={issuesOnly}
              projectId={projectId ?? ""}
              docTypes={docTypes}
              controlLevel={project?.controlLevel ?? "STRICT"}
              documents={documents}
              progress={progress}
              devices={dev.devices}
              editing={editingDocSelection}
              canEdit={canEdit}
              busy={busy}
              onEdit={() => setEditingDocSelection(true)}
              onCancel={() => setEditingDocSelection(false)}
              onSave={saveDocSelection}
              onAddCsciDocument={addCsciDocument}
              onDeleteCsciDocument={deleteCsciDocument}
            />
          </fieldset>
        )}
        {tab === "docs" && projectId && <DocumentsZipCard projectId={projectId} count={documents?.filter((d) => d.status !== "TAILORED_OUT").length ?? 0} />}
        {tab === "docs" && projectId && <ConsistencyCard projectId={projectId} />}
        {/* 테일러링 결과는 읽기 권한으로 보고 내려받는다(위 fieldset 밖). */}
        {tab === "docs" && projectId && project && (
          <TailoringSummaryCard
            projectId={projectId}
            controlLevel={project.controlLevel}
            refreshKey={documents}
            hasSdp={!!documents?.some((d) => d.documentTypeCode === "SDP" && !d.deviceId && d.status !== "TAILORED_OUT")}
          />
        )}

        {tab === "config" && projectId && (
          <ConfigTab
            projectId={projectId}
            dev={dev}
            canEdit={canEdit}
            busy={busy}
            onImported={() => Promise.all([reload(), dev.refreshUnits()]).catch(showError)}
            onError={showError}
          />
        )}

        {/* 도식 내려받기는 읽기 권한만 있어도 쓸 수 있다. */}
        {tab === "diagrams" && projectId && <DiagramsCard projectId={projectId} refreshKey={documents} />}

        {tab === "schedule" && projectId && (
          <fieldset disabled={!canEdit} className="fieldset-plain">
            <ScheduleCard projectId={projectId} canEdit={canEdit} busy={busy} setBusy={setBusy} onChanged={reload} onError={showError} />
            <ReviewReadinessCard projectId={projectId} refreshKey={documents} onError={showError} />
          </fieldset>
        )}

        {tab === "settings" && (
          <>
            {projectId && <MembersCard projectId={projectId} access={access} />}
            {projectId && <TransferCard projectId={projectId} projectName={project?.name ?? ""} isOwner={!!access?.isOwner} onMerged={() => reload().catch(showError)} />}
          </>
        )}
      </Tabs>
    </div>
  );
}
