import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "../api/client";
import type {
  ContentBlock,
  Device,
  DocumentTypeTemplate,
  ProjectMember,
  ProjectProgress,
  Project,
  ProjectDocument,
  ScheduleItem,
} from "../api/types";
import { Breadcrumb } from "../components/Breadcrumb";
import { EditCard, OpenLink } from "../components/EditCard";
import { ProgressRing } from "../components/ProgressRing";
import { projectHomeHelp } from "../help/content";
import { useHelp } from "../help/useHelp";
import { usePageActions } from "../lib/usePageActions";
import { HelpOpenButton } from "../help/HelpPanel";
import { useProjectAccess } from "../lib/useProjectAccess";
import { ROLE_LABELS } from "../lib/roles";
import { ConceptCard } from "./project-home/ConceptCard";
import { DocumentsCard } from "./project-home/DocumentsCard";
import { ScheduleCard } from "./project-home/ScheduleCard";
import { DiagramsCard } from "./project-home/DiagramsCard";
import { MembersCard } from "./project-home/MembersCard";
import { TransferCard } from "./project-home/TransferCard";
import { HwpImportCard } from "./project-home/HwpImportCard";
import { useDevices } from "./project-home/useDevices";
import { DeviceManager } from "./project-home/DeviceManager";
import { GlossaryEditor } from "./project-home/GlossaryEditor";
import { ProjectInfoCard, type ProjectFields } from "./project-home/ProjectInfoCard";
import { HomeNav, type HomeNavItem } from "./project-home/HomeNav";

export function ProjectHomePage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { access, can } = useProjectAccess(projectId);
  const canEdit = can("EDIT");
  useHelp(useMemo(() => projectHomeHelp(canEdit), [canEdit]));
  const navigate = useNavigate();
  const { busy, setBusy, notice, setNotice, showError, run } = usePageActions();
  const [project, setProject] = useState<Project | null>(null);
  const [documents, setDocuments] = useState<ProjectDocument[] | null>(null);
  const [docTypes, setDocTypes] = useState<DocumentTypeTemplate[]>([]);
  const [sharedBlocks, setSharedBlocks] = useState<ContentBlock[] | null>(null);
  const [progress, setProgress] = useState<ProjectProgress | null>(null);
  // 왼쪽 목록에 한 줄로 보여 줄 요약(추적표·참여자는 여기서 건수만 읽는다)
  const [counts, setCounts] = useState<{ requirements: number; gaps: number; members: number } | null>(null);
  const [scheduleItems, setScheduleItems] = useState<ScheduleItem[] | null>(null);
  const [diagramCount, setDiagramCount] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [editingDocSelection, setEditingDocSelection] = useState(false);
  const [editingConcept, setEditingConcept] = useState(false);
  const [editingGlossary, setEditingGlossary] = useState(false);
  const [editingDevices, setEditingDevices] = useState(false);
  const [cloning, setCloning] = useState(false);
  const [cloneName, setCloneName] = useState("");

  const dev = useDevices({ projectId, run, showError, reload });

  async function reload() {
    if (!projectId) return;
    const p = await api.get<Project>(`/projects/${projectId}`);
    setProject(p);
    setDocuments(await api.get<ProjectDocument[]>(`/projects/${projectId}/documents`));
    setSharedBlocks(await api.get<ContentBlock[]>(`/projects/${projectId}/blocks`));
    dev.setDevices(await api.get<Device[]>(`/projects/${projectId}/devices`));
    setProgress(await api.get<ProjectProgress>(`/projects/${projectId}/progress`));
    const matrix = await api.get<{ hasCoverageGap: boolean }[]>(`/projects/${projectId}/traceability-matrix`).catch(() => []);
    const members = await api.get<ProjectMember[]>(`/projects/${projectId}/members`).catch(() => []);
    setCounts({ requirements: matrix.length, gaps: matrix.filter((r) => r.hasCoverageGap).length, members: members.length });
    if (docTypes.length === 0) setDocTypes(await api.get<DocumentTypeTemplate[]>(`/document-types`));
  }

  const conceptDiagram = sharedBlocks?.find((b) => b.blockType === "IMAGE") ?? null;
  const glossaryBlock = sharedBlocks?.find((b) => b.blockType === "TABLE") ?? null;

  async function ensureGlossaryBlock(): Promise<string> {
    if (glossaryBlock) return glossaryBlock.id;
    const created = await api.post<ContentBlock>(`/projects/${projectId}/blocks`, { blockType: "TABLE" });
    return created.id;
  }

  function uploadConceptDiagram(file: File) {
    return run(async () => {
      let blockId = conceptDiagram?.id;
      if (!blockId) {
        const created = await api.post<ContentBlock>(`/projects/${projectId}/blocks`, { blockType: "IMAGE" });
        blockId = created.id;
      }
      const form = new FormData();
      form.append("file", file);
      await api.postForm(`/blocks/${blockId}/revisions/image`, form);
      await reload();
    });
  }

  useEffect(() => {
    reload().catch(showError);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  function saveEdit(fields: ProjectFields) {
    return run(async () => {
      await api.patch(`/projects/${projectId}`, {
        name: fields.name,
        modelNo: fields.modelNo || undefined,
        managingOrg: fields.managingOrg || undefined,
        deviceAbbr: fields.deviceAbbr || undefined,
        systemVersion: fields.systemVersion || undefined,
      });
      setEditing(false);
      await reload();
    });
  }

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

  async function cloneProject() {
    if (!cloneName) return;
    setBusy(true);
    try {
      const cloned = await api.post<Project>(`/projects/${projectId}/clone`, { name: cloneName });
      navigate(`/projects/${cloned.id}`);
    } catch (err) {
      showError(err);
      setBusy(false);
    }
  }

  async function deleteProject() {
    if (!window.confirm(`"${project?.name}" 프로젝트를 삭제하시겠습니까?\n산출물·버전·추적성·형상관리 데이터가 모두 함께 삭제되며 되돌릴 수 없습니다.`)) {
      return;
    }
    setBusy(true);
    try {
      await api.delete(`/projects/${projectId}`);
      navigate("/");
    } catch (err) {
      showError(err);
      setBusy(false);
    }
  }

  const glossaryCount = (glossaryBlock?.latestRevision?.payload as { rows?: unknown[] } | undefined)?.rows?.length ?? 0;
  const navItems: HomeNavItem[] = [
    { id: "card-info", title: "프로젝트 정보", summary: project?.modelNo ? `모델번호 ${project.modelNo}` : "모델번호 미입력" },
    { id: "card-concept", title: "프로젝트 개념도", summary: conceptDiagram?.latestRevision ? "등록됨" : "미등록" },
    { id: "card-glossary", title: "용어 및 약어", summary: `${glossaryCount}개` },
    { id: "card-devices", title: "CSCI/장비 목록", summary: `${dev.devices.length}개` },
    { id: "card-docs", title: "산출물 현황", summary: progress ? `${progress.documentCount}개 · 평균 ${progress.percent}%` : "…" },
    { id: "card-diagrams", title: "도식", summary: diagramCount === null ? "…" : `${diagramCount}개` },
    { id: "card-schedule", title: "프로젝트 일정", summary: scheduleItems ? `작업 ${scheduleItems.filter((i) => i.kind === "TASK").length}건 · 마일스톤 ${scheduleItems.filter((i) => i.kind === "MILESTONE").length}건` : "…" },
    { id: "card-trace", title: "요구사항 추적표", summary: counts ? `요구사항 ${counts.requirements}건 · 갭 ${counts.gaps}` : "…" },
    { id: "card-hwp-import", title: "한글 문서에서 가져오기", summary: "구성 · 식별자 · 추적표" },
    { id: "card-members", title: "프로젝트 참여자", summary: counts ? `${counts.members}명` : "…" },
    { id: "card-transfer", title: "프로젝트 이전", summary: "내보내기 · 합치기" },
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

      <Breadcrumb items={[{ label: project?.name ?? "프로젝트" }]} />
      <div className="page-header">
        <div className="row gap-4">
          {progress && <ProgressRing percent={progress.percent} label="프로젝트 산출문서 작성 진도" size={84} />}
          <div>
            <h1>{project?.name ?? "불러오는 중..."}</h1>
            {project?.modelNo && <p>모델번호 {project.modelNo}</p>}
            {progress && (
              <p>
                작성 진도 {progress.percent}% · 작성 대상 문서 {progress.documentCount}개 평균 · 승인 {progress.approvedCount}/{progress.documentCount}개
              </p>
            )}
          </div>
        </div>
        <div className="row">
          <button
            className="btn btn-tertiary"
            disabled={!can("CREATE_PROJECT")}
            title={can("CREATE_PROJECT") ? undefined : "프로젝트를 만들 수 있는 역할(작성자·관리자)만 복제할 수 있습니다"}
            onClick={() => {
              setCloneName(`${project?.name ?? ""} (복제)`);
              setCloning(true);
            }}
          >
            복제
          </button>
          <button className="btn btn-danger" disabled={busy || !access?.isOwner} title={access?.isOwner ? undefined : "프로젝트 소유자 또는 관리자만 삭제할 수 있습니다"} onClick={deleteProject}>
            프로젝트 삭제
          </button>
        </div>
      </div>

      {cloning && (
        <div className="card row mb-5">
          <div className="field flex-1">
            <label htmlFor="clone-name">새 프로젝트명</label>
            <input id="clone-name" className="input" value={cloneName} onChange={(e) => setCloneName(e.target.value)} />
          </div>
          <span className="hint flex-full">
            기본정보·산출물 선택·개념도·용어집이 복제됩니다. 버전·CR·추적성·베이스라인·CSCI별 문서는 새로 시작합니다.
          </span>
          <button className="btn btn-primary" disabled={busy || !cloneName} onClick={cloneProject}>
            복제 생성
          </button>
          <button className="btn btn-ghost" onClick={() => setCloning(false)}>
            취소
          </button>
        </div>
      )}

      {access && !canEdit && (
        <div role="status" className="banner banner-info mb-4">
          이 프로젝트에서 내 역할은 <strong>{ROLE_LABELS[access.role]}</strong>입니다. 작성·수정 권한이 없어 읽기 전용입니다(문서는 편집기에서 열어 볼 수 있습니다).
        </div>
      )}

      <div className="home-layout">
        <HomeNav items={navItems} />
        <div className="home-main">
      <fieldset disabled={!canEdit} className="fieldset-plain">
        <ProjectInfoCard
          project={project}
          busy={busy}
          canEdit={canEdit}
          editing={editing}
          onEdit={() => setEditing(true)}
          onSave={saveEdit}
          onCancel={() => setEditing(false)}
        />

        <ConceptCard
          concept={conceptDiagram}
          editing={editingConcept}
          canEdit={canEdit}
          busy={busy}
          onEdit={() => setEditingConcept(true)}
          onClose={() => setEditingConcept(false)}
          onUpload={uploadConceptDiagram}
        />

        <EditCard
          anchorId="card-glossary"
          title="용어 및 약어"
          hint='프로젝트 공유 블록으로 관리되어, 각 문서의 "참고사항 > 용어/약어 설명" 절에서 공통으로 가져다 쓸 수 있습니다.'
          editing={editingGlossary}
          canEdit={canEdit}
          onEdit={() => setEditingGlossary(true)}
        >
          <GlossaryEditor
            block={glossaryBlock}
            busy={busy}
            setBusy={setBusy}
            ensureBlock={ensureGlossaryBlock}
            onSaved={reload}
            onError={showError}
            editing={editingGlossary}
            onClose={() => setEditingGlossary(false)}
          />
        </EditCard>

        <EditCard
          anchorId="card-devices"
          title="CSCI/장비 목록"
          hint='CSCI가 여러 개인 사업에서, SDD·SRS 같은 문서를 CSCI별로 따로 작성해야 할 때 여기에 등록한 뒤 아래 "산출물 현황"에서 CSCI별 문서를 추가하세요.'
          editing={editingDevices}
          canEdit={canEdit}
          onEdit={() => setEditingDevices(true)}
          headerExtra={<HelpOpenButton label="CSCI/CSC/CSU 등록 방법 도움말 열기" />}
        >
          <DeviceManager
            devices={dev.devices}
            busy={busy}
            expandedDeviceId={dev.expandedDeviceId}
            unitsByDevice={dev.unitsByDevice}
            onAdd={dev.addDevice}
            onSetParent={dev.setDeviceParent}
            onDelete={dev.deleteDevice}
            onUpdate={dev.updateDevice}
            onToggleExpand={dev.toggleDeviceExpand}
            onAddUnit={dev.addUnit}
            onDeleteUnit={dev.deleteUnit}
            onUpdateUnit={dev.updateUnit}
            editing={editingDevices}
            onClose={() => setEditingDevices(false)}
          />
        </EditCard>

        <DocumentsCard
          projectId={projectId ?? ""}
          docTypes={docTypes}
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

      {/* 도식 내려받기는 읽기 권한만 있어도 쓸 수 있으므로 편집 권한으로 막는 fieldset 밖에 둔다. */}
      {projectId && <DiagramsCard projectId={projectId} refreshKey={documents} onCount={setDiagramCount} />}

      <fieldset disabled={!canEdit} className="fieldset-plain">

        {projectId && <ScheduleCard projectId={projectId} canEdit={canEdit} busy={busy} setBusy={setBusy} onChanged={reload} onError={showError} onItems={setScheduleItems} />}

        <EditCard
          anchorId="card-trace"
          title="요구사항 추적표"
          hint="요구사항 ↔ 설계 ↔ 시험을 등록하고 연결하면, 각 SW기술문서의 추적표는 여기서 자동으로 파생됩니다."
          editing={false}
          headerExtra={<OpenLink to={`/projects/${projectId}/traceability`}>추적표 열기</OpenLink>}
        >
          <span className="hint">등록과 연결은 추적표 화면에서 합니다.</span>
        </EditCard>
      </fieldset>

      {projectId && <HwpImportCard projectId={projectId} devices={dev.devices} canEdit={canEdit} onImported={() => { reload().then(dev.refreshUnits).catch(showError); }} />}
      {projectId && <MembersCard projectId={projectId} access={access} />}
      {projectId && <TransferCard projectId={projectId} projectName={project?.name ?? ""} isOwner={!!access?.isOwner} onMerged={() => reload().catch(showError)} />}
        </div>
      </div>
    </div>
  );
}
