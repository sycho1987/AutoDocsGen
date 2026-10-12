import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { api } from "../api/client";
import type {
  BlockType,
  DiagramPayload,
  DiagramTypeInfo,
  AiDiagramDraft,
  ProjectMember,
  CheckResult,
  ContentBlock,
  DocumentProgress,
  DocumentSection,
  DocumentVersion,
  DocumentVersionSigner,
  ExportJob,
  ProjectDocumentDetail,
  ReviewWorkflowState,
  SignerRole,
} from "../api/types";
import { ProgressBar } from "../components/ProgressBar";
import { StatusBadge } from "../components/StatusBadge";
import { Breadcrumb, useProjectName } from "../components/Breadcrumb";
import { editorHelp } from "../help/content";
import { useHelp } from "../help/useHelp";
import { HelpOpenButton } from "../help/HelpPanel";
import { Modal } from "../components/Modal";
import { useAuth } from "../auth/useAuth";
import { usePageActions } from "../lib/usePageActions";
import { ChecksPanel, ChecksSummary } from "./document-editor/ChecksPanel";
import { BlockEditor } from "./document-editor/BlockEditor";
import { ExportPanel } from "./document-editor/ExportPanel";
import { AddSectionForm, RemovedSections, SectionTreeRow } from "./document-editor/SectionTree";
import { SectionRuleNotice } from "./document-editor/SectionRuleNotice";
import { SignerManagementPanel, type SignerDraft } from "./document-editor/SignerManagementPanel";
import { VersionPanel } from "./document-editor/VersionPanel";
import { useProjectAccess } from "../lib/useProjectAccess";
import { ROLE_LABELS } from "../lib/roles";

// 프로토타입 단계라 다단계 검토(검토의뢰/관련기관검토/검토회의/결과반영)는 아직 두지 않고 "작성 -> 승인"만 다룬다.
const REVIEW_SEQUENCE = ["DRAFTING", "APPROVED"] as const;

const ADD_BLOCK_BUTTONS: { type: BlockType; label: string }[] = [
  { type: "TEXT", label: "+ 텍스트" },
  { type: "TABLE", label: "+ 표(엑셀)" },
  { type: "IMAGE", label: "+ 이미지" },
  { type: "DIAGRAM", label: "+ 다이어그램" },
];

export function DocumentEditorPage() {
  const { projectId, documentId } = useParams<{ projectId: string; documentId: string }>();
  const { busy, notice, setNotice, showError, run } = usePageActions();
  const [detail, setDetail] = useState<ProjectDocumentDetail | null>(null);
  const [activeSectionId, setActiveSectionId] = useState<string | null>(null);
  const [versions, setVersions] = useState<DocumentVersion[] | null>(null);
  const [workflow, setWorkflow] = useState<ReviewWorkflowState | null>(null);
  const [signers, setSigners] = useState<DocumentVersionSigner[]>([]);
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [exportJob, setExportJob] = useState<ExportJob | null>(null);
  const [managePanelOpen, setManagePanelOpen] = useState(false);
  const [signerPanelOpen, setSignerPanelOpen] = useState(false);
  const [exportPanelOpen, setExportPanelOpen] = useState(false);
  const [diagramTypes, setDiagramTypes] = useState<DiagramTypeInfo[]>([]);
  const [checks, setChecks] = useState<CheckResult | null>(null);
  const [progress, setProgress] = useState<DocumentProgress | null>(null);
  const [overrideReason, setOverrideReason] = useState("");
  const isAdmin = useAuth().user?.role === "ADMIN";
  const { access, can } = useProjectAccess(projectId);
  const projectName = useProjectName(projectId);
  const [members, setMembers] = useState<ProjectMember[]>([]);
  const readOnly = !can("EDIT");

  async function reloadDetail() {
    if (!documentId) return;
    const d = await api.get<ProjectDocumentDetail>(`/projects/${projectId}/documents/${documentId}`);
    setDetail(d);
    // 작성 진도(절별 표시와 머리의 진도 막대). 실패해도 편집은 계속할 수 있다.
    api.get<DocumentProgress>(`/projects/${projectId}/documents/${documentId}/progress`).then(setProgress).catch(() => {});
    if (!activeSectionId && d.sections.length > 0) setActiveSectionId(d.sections[0].id);
  }

  async function reloadVersions() {
    if (!documentId) return;
    const vs = await api.get<DocumentVersion[]>(`/documents/${documentId}/versions`);
    setVersions(vs);
    const latest = vs[0];
    if (latest) {
      const wf = await api.get<ReviewWorkflowState>(`/document-versions/${latest.id}/workflow`);
      setWorkflow(wf);
      const sigs = await api.get<DocumentVersionSigner[]>(`/document-versions/${latest.id}/signers`);
      setSigners(sigs);
    } else {
      setWorkflow(null);
      setSigners([]);
    }
  }

  useEffect(() => {
    api.get<DiagramTypeInfo[]>("/diagram-types").then(setDiagramTypes).catch(() => {});
  }, []);

  useEffect(() => {
    reloadDetail().catch(showError);
    reloadVersions().catch(showError);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentId]);

  // 제개정·검토 관리 / 내보내기 창이 열려 있는 동안 작성 규칙 점검 결과를 최신으로 유지한다
  // (확정 버전이 있으면 그 버전 기준, 없으면 작성 중인 내용 기준).
  useEffect(() => {
    if (!(managePanelOpen || exportPanelOpen) || !documentId) return;
    const latest = versions?.[0];
    const url = latest ? `/document-versions/${latest.id}/checks` : `/projects/${projectId}/documents/${documentId}/checks`;
    let cancelled = false;
    api
      .get<CheckResult>(url)
      .then((r) => {
        if (!cancelled) setChecks(r);
      })
      .catch(showError);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [managePanelOpen, exportPanelOpen, versions, workflow?.state, signers, detail]);

  const activeSection = detail?.sections.find((s) => s.id === activeSectionId) ?? null;
  // 도움 패널: 지금 보고 있는 절의 작성 가이드를 맨 앞에 보여 준다.
  const sectionChapter = activeSection?.chapterNo;
  const sectionTitle = activeSection?.title;
  const sectionGuidance = activeSection?.guidance ?? null;
  useHelp(
    useMemo(
      () => editorHelp(projectId, sectionChapter && sectionTitle ? { chapterNo: sectionChapter, title: sectionTitle, guidance: sectionGuidance } : null, readOnly),
      [projectId, sectionChapter, sectionTitle, sectionGuidance, readOnly]
    )
  );
  const latestVersion = versions?.[0] ?? null;

  function addSection(chapterNo: string, title: string, parentSectionId?: string) {
    return run(async () => {
      const created = await api.post<DocumentSection>(`/projects/${projectId}/documents/${documentId}/sections`, {
        chapterNo,
        title,
        parentSectionId,
      });
      await reloadDetail();
      setActiveSectionId(created.id);
    });
  }

  function renameSection(section: DocumentSection, chapterNo: string, title: string) {
    return run(async () => {
      await api.patch(`/projects/${projectId}/documents/${documentId}/sections/${section.id}`, { chapterNo, title });
      await reloadDetail();
    });
  }

  function sectionUrl(section: DocumentSection) {
    return `/projects/${projectId}/documents/${documentId}/sections/${section.id}`;
  }

  // 표준 목차의 절은 규칙(필수/조건부/생략 가능)에 따라 서버가 허용 여부를 판단하고, 조건부 절은 사유를 함께 보낸다.
  function deleteSection(section: DocumentSection, reason?: string) {
    return run(async () => {
      await api.delete(`${sectionUrl(section)}${reason ? `?reason=${encodeURIComponent(reason)}` : ""}`);
      if (activeSectionId === section.id) setActiveSectionId(null);
      await reloadDetail();
    });
  }

  function markNotApplicable(section: DocumentSection, reason?: string) {
    return run(async () => {
      await api.post(`${sectionUrl(section)}/not-applicable`, { reason });
      await reloadDetail();
    });
  }

  function clearNotApplicable(section: DocumentSection) {
    return run(async () => {
      await api.delete(`${sectionUrl(section)}/not-applicable`);
      await reloadDetail();
    });
  }

  function restoreSection(chapterNo: string) {
    return run(async () => {
      await api.post(`/projects/${projectId}/documents/${documentId}/sections/restore`, { chapterNo });
      await reloadDetail();
      setNotice(`${chapterNo} 절을 복원했습니다.`);
    });
  }

  // 블록을 절에서 뺀다. 확정 버전에 들어간 내용은 그 버전에 그대로 남는다.
  function deleteBlock(section: DocumentSection, block: ContentBlock) {
    const auto = Boolean((block.latestRevision?.payload as { generator?: unknown } | undefined)?.generator);
    const lines = [`이 ${block.blockType === "TEXT" ? "텍스트" : block.blockType === "TABLE" ? "표" : block.blockType === "IMAGE" ? "이미지" : "다이어그램"} 블록을 삭제할까요?`];
    if (block.scope === "SHARED") lines.push(`프로젝트 공유 블록이라 다른 문서의 같은 블록은 그대로 남고, 이 절에서만 빠집니다.`);
    if (auto) lines.push("자동 생성된 블록이라 원천 데이터(구성·장비 계층·원천 표)가 바뀌면 다시 만들어질 수 있습니다.");
    lines.push("이미 확정한 버전의 내용은 바뀌지 않습니다.");
    if (!window.confirm(lines.join("\n"))) return;
    return run(async () => {
      await api.delete(`/sections/${section.id}/blocks/${block.id}`);
      await reloadDetail();
      setNotice("블록을 삭제했습니다.");
    });
  }

  // 실수로 지운 양식 예시를 템플릿에서 다시 가져온다(이미 있는 블록은 그대로, 빠진 것만 추가).
  function restoreSamples(section: DocumentSection) {
    return run(async () => {
      const { added } = await api.post<{ added: number }>(`/projects/${projectId}/documents/${documentId}/sections/${section.id}/restore-samples`);
      await reloadDetail();
      setNotice(added > 0 ? `양식 예시 ${added}개를 다시 가져왔습니다.` : "빠진 양식 예시가 없습니다(이미 모두 있습니다).");
    });
  }

  function addBlock(section: DocumentSection, blockType: BlockType) {
    return run(async () => {
      await api.post(`/sections/${section.id}/blocks`, {
        blockType,
        scope: "LOCAL",
        orderIndex: section.blocks.length,
      });
      await reloadDetail();
    });
  }

  function saveTextRevision(block: ContentBlock, markdown: string) {
    return run(async () => {
      await api.post(`/blocks/${block.id}/revisions`, { payload: { markdown } });
      await reloadDetail();
      setNotice("저장했습니다.");
    });
  }

  function uploadTable(block: ContentBlock, file: File, caption: string) {
    return run(async () => {
      const form = new FormData();
      form.append("file", file);
      form.append("caption", caption);
      await api.postForm(`/blocks/${block.id}/revisions/table-import`, form);
      await reloadDetail();
    });
  }

  function uploadImage(block: ContentBlock, file: File, caption: string) {
    return run(async () => {
      const form = new FormData();
      form.append("file", file);
      form.append("caption", caption);
      await api.postForm(`/blocks/${block.id}/revisions/image`, form);
      await reloadDetail();
    });
  }

  function saveCaption(block: ContentBlock, caption: string) {
    return run(async () => {
      await api.post(`/blocks/${block.id}/revisions`, { payload: { ...(block.latestRevision?.payload ?? {}), caption } });
      await reloadDetail();
    });
  }

  function saveTableContent(block: ContentBlock, columns: string[], rows: string[][]) {
    return run(async () => {
      // 표를 직접 고치면 자동 생성 표시를 없앤다(그 뒤로는 구성이 바뀌어도 자동으로 덮어쓰지 않는다).
      const { generator: _generator, ...rest } = (block.latestRevision?.payload ?? {}) as Record<string, unknown>;
      await api.post(`/blocks/${block.id}/revisions`, { payload: { ...rest, columns, rows } });
      await reloadDetail();
    });
  }

  // 시작 코드(뼈대)를 서버에서 받아 온다. 실패하면 notice에 오류를 띄우고 null을 돌려준다.
  async function requestSkeleton(block: ContentBlock, diagramType: string, prompt: string): Promise<string | null> {
    try {
      const r = await api.post<{ mermaidSource: string }>(`/blocks/${block.id}/diagram-preview`, { diagramType, prompt });
      return r.mermaidSource;
    } catch (err) {
      showError(err);
      return null;
    }
  }

  // 설명 → 로컬 LLM 도식 초안. 저장은 하지 않는다(사람이 확인한 뒤 일반 저장).
  async function generateDiagram(block: ContentBlock, diagramType: string, prompt: string): Promise<AiDiagramDraft | null> {
    try {
      return await api.post<AiDiagramDraft>(`/blocks/${block.id}/diagram-generate`, { diagramType, prompt });
    } catch (err) {
      showError(err);
      return null;
    }
  }

  // 자동 생성된 적이 있는 구조도를 CSCI/CSC/CSU 구성에서 다시 만든다(서버가 새 리비전으로 저장).
  function regenerateDiagram(block: ContentBlock) {
    return run(async () => {
      await api.post(`/blocks/${block.id}/regenerate`);
      await reloadDetail();
      setNotice("원천 데이터에서 다시 생성했습니다.");
    });
  }

  // 저장하면 서버가 코드를 검증하고 SVG로 렌더링해 함께 저장한다. 문법 오류는 422로 돌아와 notice에 표시된다.
  function saveDiagram(block: ContentBlock, payload: DiagramPayload) {
    return run(async () => {
      await api.post(`/blocks/${block.id}/revisions`, { payload });
      await reloadDetail();
      setNotice("도식을 저장했습니다.");
    });
  }

  function confirmVersion(changeSummary: string) {
    if (!documentId) return;
    return run(async () => {
      await api.post(`/documents/${documentId}/versions`, { changeSummary });
      await reloadVersions();
      await reloadDetail();
      setNotice("새 버전을 확정했습니다.");
    });
  }

  // 점검 오류가 있으면 서버가 승인을 막는다. 관리자는 overrideReason(예외 승인 사유)을 함께 보내 승인할 수 있다.
  function advanceWorkflow(toState: string, reason?: string) {
    if (!latestVersion) return;
    return run(async () => {
      await api.post(`/document-versions/${latestVersion.id}/workflow`, { toState, overrideReason: reason });
      setOverrideReason("");
      await reloadVersions();
      await reloadDetail();
    });
  }

  function goToChapter(chapterNo: string) {
    const target = detail?.sections.find((s) => s.chapterNo === chapterNo);
    if (!target) return;
    setActiveSectionId(target.id);
    setManagePanelOpen(false);
    setExportPanelOpen(false);
  }

  function addSigner(role: SignerRole, draft: SignerDraft) {
    if (!latestVersion) return;
    return run(async () => {
      await api.post(`/document-versions/${latestVersion.id}/signers`, {
        role,
        org: draft.org || undefined,
        dept: draft.dept || undefined,
        title: draft.title || undefined,
        name: draft.name,
      });
      await reloadVersions();
    });
  }

  function deleteSigner(signerId: string) {
    return run(async () => {
      await api.delete(`/signers/${signerId}`);
      await reloadVersions();
    });
  }

  function signSigner(signerId: string) {
    return run(async () => {
      await api.post(`/signers/${signerId}/sign`);
      await reloadVersions();
    });
  }

  function openPreview(versionId: string) {
    return run(async () => {
      const html = await api.getText(`/document-versions/${versionId}/preview`);
      setPreviewHtml(html);
    });
  }

  function exportPdf(versionId: string) {
    setExportJob(null);
    return run(async () => {
      let job = await api.post<ExportJob>(`/document-versions/${versionId}/exports`);
      setExportJob(job);
      // 큰 문서나 느린 환경에서도 끝까지 기다리도록 최대 2분간 확인한다.
      for (let i = 0; i < 240 && job.status !== "DONE" && job.status !== "FAILED"; i++) {
        await new Promise((r) => setTimeout(r, 500));
        job = await api.get<ExportJob>(`/exports/${job.id}`);
        setExportJob(job);
      }
    });
  }

  if (!detail) return <p>불러오는 중...</p>;

  if (!detail) return <p>불러오는 중...</p>;

  const currentIndex = workflow ? REVIEW_SEQUENCE.indexOf(workflow.state as (typeof REVIEW_SEQUENCE)[number]) : -1;
  const blockedByChecks = checks?.mode === "VERSION" && (checks?.summary.errors ?? 0) > 0;
  const nextState = currentIndex >= 0 && currentIndex < REVIEW_SEQUENCE.length - 1 ? REVIEW_SEQUENCE[currentIndex + 1] : null;

  return (
    <div>
      {projectId && <Breadcrumb items={[{ label: projectName, to: `/projects/${projectId}` }, { label: `${detail.documentTypeCode} 문서 편집기` }]} />}
      <div className="page-header">
        <div>
          <h1>
            {detail.documentTypeCode} 문서 편집기
            {detail.deviceName && <span className="hint"> ({detail.deviceName})</span>}
          </h1>
          <div className="row">
            <StatusBadge status={detail.status} />
            {progress && progress.percent !== null && (
              <ProgressBar
                percent={progress.percent}
                label="이 문서의 작성 진도"
                detail={`작성됨 ${progress.counts.done}절 · 작성 중 ${progress.counts.inProgress}절 · 미작성 ${progress.counts.notStarted}절 · 제외 ${progress.counts.excluded}절`}
              />
            )}
          </div>
        </div>
        <div className="row">
          <button className="btn btn-secondary" onClick={() => setExportPanelOpen(true)}>
            미리보기 · 내보내기
          </button>
          <button className="btn btn-secondary" onClick={() => {
              setSignerPanelOpen(true);
              if (projectId) api.get<ProjectMember[]>(`/projects/${projectId}/members`).then(setMembers).catch(() => setMembers([]));
            }}>
            작성자 · 검토자 · 승인자 관리
          </button>
          <button className="btn btn-primary" onClick={() => setManagePanelOpen(true)}>
            제개정 · 검토 관리
          </button>
        </div>
      </div>

      {notice && (
        <div role="status" className="banner banner-info mb-4">
          {notice}
          <button className="btn btn-ghost ml-auto" onClick={() => setNotice(null)}>
            닫기
          </button>
        </div>
      )}

      {access && readOnly && (
        <div role="status" className="banner banner-info mb-4">
          이 프로젝트에서 내 역할은 <strong>{ROLE_LABELS[access.role]}</strong>입니다. 작성·수정 권한이 없어 읽기 전용입니다.
          {can("SIGN") ? " 서명은 할 수 있습니다." : ""}
        </div>
      )}

      <div className="editor-layout">
        <nav className="card section-tree" aria-label="문서 목차">
          {detail.sections.map((s) => (
            <SectionTreeRow
              key={s.id}
              section={s}
              progress={progress?.sections?.find((x) => x.sectionId === s.id)?.state}
              active={s.id === activeSectionId}
              busy={busy}
              readOnly={readOnly}
              onSelect={() => setActiveSectionId(s.id)}
              onRename={(chapterNo, title) => renameSection(s, chapterNo, title)}
              onDelete={(reason) => deleteSection(s, reason)}
              onMarkNotApplicable={(reason) => markNotApplicable(s, reason)}
              onClearNotApplicable={() => clearNotApplicable(s)}
            />
          ))}
          {!readOnly && <AddSectionForm busy={busy} onAdd={addSection} />}
          {!readOnly && <RemovedSections removed={detail.removedSections} busy={busy} onRestore={restoreSection} />}
        </nav>

        <div className="stack">
          {activeSection && (
            <div className="card">
              <div className="row between" style={{ alignItems: "flex-start", marginBottom: activeSection.guidance ? undefined : "var(--space-2)" }}>
                <h2 style={{ marginBottom: activeSection.guidance ? 0 : undefined }}>
                  {activeSection.chapterNo} {activeSection.title}
                </h2>
                {activeSection.guidance && (
                  <HelpOpenButton label="이 절의 작성 가이드 도움말 열기" />
                )}
              </div>

              <SectionRuleNotice section={activeSection} />

              {activeSection.locked ? (
                <div className="hint">
                  🔒 이 절은 하위 절을 묶는 표준 목차 구분용 절이라 내용을 추가하지 않습니다. 실제 내용은 아래 하위
                  절에 작성하세요.
                </div>
              ) : (
                <fieldset disabled={readOnly} className="fieldset-plain">
                  {activeSection.blocks.length === 0 && (
                    <div className="empty-state">아직 블록이 없습니다. 아래 버튼으로 추가하세요.</div>
                  )}

                  {activeSection.blocks.map((block) => (
                    <BlockEditor
                      key={block.id}
                      block={block}
                      onSaveText={(md) => saveTextRevision(block, md)}
                      onUploadTable={(f, caption) => uploadTable(block, f, caption)}
                      onUploadImage={(f, caption) => uploadImage(block, f, caption)}
                      diagramTypes={diagramTypes}
                      onSaveDiagram={(payload) => saveDiagram(block, payload)}
                      onRequestSkeleton={(type, prompt) => requestSkeleton(block, type, prompt)}
                      onGenerateDiagram={(type, prompt) => generateDiagram(block, type, prompt)}
                      onRegenerateDiagram={() => regenerateDiagram(block)}
                      onSaveCaption={(caption) => saveCaption(block, caption)}
                      onSaveTable={(columns, rows) => saveTableContent(block, columns, rows)}
                      onDeleteBlock={() => deleteBlock(activeSection, block)}
                      busy={busy}
                    />
                  ))}

                  <div className="row mt-3">
                    {ADD_BLOCK_BUTTONS.map(({ type, label }) => (
                      <button key={type} className="btn btn-secondary" disabled={busy} onClick={() => addBlock(activeSection, type)}>
                        {label}
                      </button>
                    ))}
                    <button
                      className="btn btn-ghost ml-auto"
                      disabled={busy}
                      title="실수로 지운 양식 예시(문장·표·도식)를 템플릿에서 다시 가져옵니다. 이미 있는 블록은 그대로 둡니다."
                      onClick={() => restoreSamples(activeSection)}
                    >
                      양식 예시 다시 가져오기
                    </button>
                  </div>
                </fieldset>
              )}
            </div>
          )}
        </div>
      </div>

      {managePanelOpen && (
        <Modal
          title="제개정 · 검토 관리"
          onClose={() => setManagePanelOpen(false)}
          panelStyle={{ width: "min(60rem, 100%)", height: "auto", maxHeight: "90vh", overflowY: "auto" }}
        >
          <div className="stack">
            <VersionPanel versions={versions} onConfirm={confirmVersion} busy={busy} canConfirm={can("VERSION_CONFIRM")} />

            <div className="card">
              <h2>작성 규칙 점검</h2>
              <ChecksPanel result={checks} onSelectChapter={goToChapter} />
            </div>

            {workflow && latestVersion && (
              <div className="card">
                <h2>검토·승인</h2>

                <div className="stepper mb-3">
                  {REVIEW_SEQUENCE.map((s, i) => (
                    <span key={s} className={`step ${i < currentIndex ? "done" : i === currentIndex ? "current" : ""}`}>
                      {s}
                    </span>
                  ))}
                </div>
                {nextState && !blockedByChecks && (
                  <div className="row">
                    <button className="btn btn-primary" disabled={busy || !can("APPROVE")} title={can("APPROVE") ? undefined : "승인은 승인자·관리자만 할 수 있습니다"} onClick={() => advanceWorkflow(nextState)}>
                      승인
                    </button>
                  </div>
                )}
                {nextState && blockedByChecks && (
                  <div className="stack gap-1">
                    <span className="hint text-danger">
                      점검 오류 {checks?.summary.errors}건이 있어 승인할 수 없습니다. 오류를 해결하세요.
                      {isAdmin ? " 사업관리부서와 협의된 경우에 한해 관리자는 사유를 남기고 예외 승인할 수 있습니다." : ""}
                    </span>
                    {isAdmin && (
                      <div className="row gap-1">
                        <input
                          className="input flex-1"
                          aria-label="예외 승인 사유 (필수)" placeholder="예외 승인 사유 (필수)"
                          value={overrideReason}
                          onChange={(e) => setOverrideReason(e.target.value)}
                        />
                        <button
                          className="btn btn-danger"
                          disabled={busy || !overrideReason.trim()}
                          onClick={() => advanceWorkflow(nextState, overrideReason.trim())}
                        >
                          예외 승인
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </Modal>
      )}

      {signerPanelOpen && (
        <Modal
          title="작성자 · 검토자 · 승인자 관리"
          onClose={() => setSignerPanelOpen(false)}
          panelStyle={{ width: "min(110rem, 96vw)", height: "auto", maxHeight: "95vh", overflowY: "auto" }}
        >
          {latestVersion ? (
            <SignerManagementPanel signers={signers} busy={busy} onAdd={addSigner} onDelete={deleteSigner} onSign={signSigner} canManage={can("SIGNERS_MANAGE")} canSign={can("SIGN")} members={members} />
          ) : (
            <div className="empty-state">확정된 버전이 있어야 작성자·검토자·승인자를 관리할 수 있습니다.</div>
          )}
        </Modal>
      )}

      {exportPanelOpen && (
        <Modal
          title="미리보기 · 내보내기"
          onClose={() => setExportPanelOpen(false)}
          panelStyle={{ width: "min(50rem, 100%)", height: "auto", maxHeight: "90vh", overflowY: "auto" }}
        >
          {checks && (
            <div className="row between mb-3">
              <span className="row gap-1">
                작성 규칙 점검 <ChecksSummary result={checks} />
              </span>
              <button
                className="btn btn-ghost"
                onClick={() => {
                  setExportPanelOpen(false);
                  setManagePanelOpen(true);
                }}
              >
                점검 결과 보기
              </button>
            </div>
          )}
          <ExportPanel
            latestVersion={latestVersion}
            exportJob={exportJob}
            busy={busy}
            onPreview={openPreview}
            onExport={exportPdf}
            onSlidesError={(message) => setNotice(`발표자료 생성 실패: ${message}`)}
          />
        </Modal>
      )}

      {previewHtml !== null && (
        <Modal title="HTML 미리보기" onClose={() => setPreviewHtml(null)} headerGap="var(--space-2)">
          {/* 문서 미리보기는 스크립트·폼·팝업을 모두 막은 샌드박스에서 보여 준다(문서 내용이 어떤 HTML이든 앱에 영향을 주지 못하게). */}
          <iframe className="preview-frame" title="문서 미리보기" srcDoc={previewHtml} sandbox="" />
        </Modal>
      )}
    </div>
  );
}
