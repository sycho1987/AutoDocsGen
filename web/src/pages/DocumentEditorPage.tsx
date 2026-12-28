import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { api } from "../api/client";
import type { BlockType, CheckResult, DiagramTypeInfo, DocumentProgress, ProjectDocumentDetail, ProjectMember } from "../api/types";
import { ProgressBar } from "../components/ProgressBar";
import { StatusBadge } from "../components/StatusBadge";
import { BackLink } from "../components/BackLink";
import { useProjectName } from "../lib/useProjectName";
import { editorHelp } from "../help/content";
import { useHelp } from "../help/useHelp";
import { HelpOpenButton } from "../help/HelpPanel";
import { Modal } from "../components/Modal";
import { usePageActions } from "../lib/usePageActions";
import { ChecksSummary } from "./document-editor/ChecksPanel";
import { BlockEditor } from "./document-editor/BlockEditor";
import { createBlockActions } from "./document-editor/blockActions";
import { ExportPanel } from "./document-editor/ExportPanel";
import { ReviewModal } from "./document-editor/ReviewModal";
import { createSectionActions } from "./document-editor/sectionActions";
import { SectionTreeRow } from "./document-editor/SectionTree";
import { AddSectionForm, RemovedSections } from "./document-editor/SectionTreeForms";
import { SectionRuleNotice } from "./document-editor/SectionRuleNotice";
import { SignerManagementPanel } from "./document-editor/SignerManagementPanel";
import { SectionAi } from "./document-editor/SectionAi";
import { useVersions } from "./document-editor/useVersions";
import { useProjectAccess } from "../lib/useProjectAccess";
import { ROLE_LABELS } from "../lib/roles";
import { useConfirmDiscard } from "../lib/unsavedChanges";
import { ProjectSearch } from "../components/ProjectSearch";
import { setFindTerm } from "../lib/findHighlight";

const ADD_BLOCK_BUTTONS: { type: BlockType; label: string }[] = [
  { type: "TEXT", label: "+ 텍스트" },
  { type: "TABLE", label: "+ 표(엑셀)" },
  { type: "IMAGE", label: "+ 이미지" },
  { type: "DIAGRAM", label: "+ 다이어그램" },
];

// 문서 편집기: 목차·블록 편집 화면과 제개정·작성자 명단·내보내기 창을 묶는다.
// 절 동작은 document-editor/sectionActions.ts, 블록 동작은 blockActions.ts, 버전·작성자 명단·내보내기 상태와 동작은 useVersions.ts.
export function DocumentEditorPage() {
  const { projectId, documentId } = useParams<{ projectId: string; documentId: string }>();
  const { busy, notice, setNotice, showError, run } = usePageActions();
  const [detail, setDetail] = useState<ProjectDocumentDetail | null>(null);
  const [activeSectionId, setActiveSectionId] = useState<string | null>(null);
  const confirmDiscard = useConfirmDiscard();
  const [managePanelOpen, setManagePanelOpen] = useState(false);
  const [signerPanelOpen, setSignerPanelOpen] = useState(false);
  const [exportPanelOpen, setExportPanelOpen] = useState(false);
  const [diagramTypes, setDiagramTypes] = useState<DiagramTypeInfo[]>([]);
  const [checks, setChecks] = useState<CheckResult | null>(null);
  const [progress, setProgress] = useState<DocumentProgress | null>(null);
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
    if (!activeSectionId && d.sections.length > 0) {
      // ?section=<절 id>로 들어오면(예: 프로젝트 홈의 도식 목록) 그 절을 먼저 연다.
      const wanted = new URLSearchParams(window.location.search).get("section");
      setActiveSectionId(d.sections.find((s) => s.id === wanted)?.id ?? d.sections[0].id);
    }
  }

  const deps = { projectId, documentId, run, setNotice, showError, reloadDetail };
  const v = useVersions(deps);
  const sections = createSectionActions({ ...deps, activeSectionId, setActiveSectionId });
  const blocks = createBlockActions(deps);

  useEffect(() => {
    api.get<DiagramTypeInfo[]>("/diagram-types").then(setDiagramTypes).catch(() => {});
  }, []);

  useEffect(() => {
    reloadDetail().catch(showError);
    v.reloadVersions().catch(showError);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentId]);

  // 제개정 관리 / 내보내기 창이 열려 있는 동안 작성 규칙 점검 결과를 최신으로 유지한다.
  // 승인 단계가 없으므로 점검은 늘 작성 중인 내용(다음에 확정할 내용) 기준이다.
  useEffect(() => {
    if (!(managePanelOpen || exportPanelOpen) || !documentId) return;
    const url = `/projects/${projectId}/documents/${documentId}/checks`;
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
  }, [managePanelOpen, exportPanelOpen, v.versions, v.signers, detail]);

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

  function goToChapter(chapterNo: string) {
    const target = detail?.sections.find((s) => s.chapterNo === chapterNo);
    if (!target) return;
    setActiveSectionId(target.id);
    setManagePanelOpen(false);
    setExportPanelOpen(false);
  }

  if (!detail) return <p>불러오는 중...</p>;

  return (
    <div>
      <div className="page-header">
        <div>
          {projectId && <BackLink to={`/projects/${projectId}`} label={`${projectName || "프로젝트"} 홈`} />}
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
          <button className="btn btn-tertiary" onClick={() => setExportPanelOpen(true)}>
            미리보기 · 내보내기
          </button>
          <button className="btn btn-tertiary" onClick={() => {
              setSignerPanelOpen(true);
              if (projectId) api.get<ProjectMember[]>(`/projects/${projectId}/members`).then(setMembers).catch(() => setMembers([]));
            }}>
            작성자 · 검토자 · 승인자 관리
          </button>
          <button className="btn btn-primary" onClick={() => setManagePanelOpen(true)}>
            제개정 관리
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
        </div>
      )}

      <div className="editor-layout">
        <nav className="card section-tree" aria-label="문서 목차">
          {projectId && documentId && (
            <div className="mb-3">
              <ProjectSearch
                projectId={projectId}
                documentId={documentId}
                label="이 문서에서 찾기"
                onPick={(hit, q) => {
                  if (hit.kind !== "document") return;
                  if (hit.sectionId !== activeSectionId && !confirmDiscard()) return;
                  setActiveSectionId(hit.sectionId);
                  setFindTerm(q); // 찾은 글자를 칠한다(lib/findHighlight.ts)
                }}
              />
            </div>
          )}
          {detail.sections.map((s) => (
            <SectionTreeRow
              key={s.id}
              section={s}
              progress={progress?.sections?.find((x) => x.sectionId === s.id)?.state}
              active={s.id === activeSectionId}
              busy={busy}
              readOnly={readOnly}
              onSelect={() => s.id !== activeSectionId && confirmDiscard() && setActiveSectionId(s.id)}
              onRename={(chapterNo, title) => sections.renameSection(s, chapterNo, title)}
              onDelete={(reason) => sections.deleteSection(s, reason)}
              onMarkNotApplicable={(reason) => sections.markNotApplicable(s, reason)}
              onClearNotApplicable={() => sections.clearNotApplicable(s)}
            />
          ))}
          {!readOnly && <AddSectionForm busy={busy} onAdd={sections.addSection} />}
          {!readOnly && <RemovedSections removed={detail.removedSections} busy={busy} onRestore={sections.restoreSection} />}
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
                <>
                  {activeSection.blocks.length === 0 && (
                    <div className="empty-state">아직 블록이 없습니다. 아래 버튼으로 추가하세요.</div>
                  )}

                  {activeSection.blocks.map((block) => (
                    <BlockEditor
                      key={block.id}
                      block={block}
                      onSaveText={(md) => blocks.saveTextRevision(block, md)}
                      onUploadTable={(f, caption) => blocks.uploadTable(block, f, caption)}
                      onUploadImage={(f, caption) => blocks.uploadImage(block, f, caption)}
                      diagramTypes={diagramTypes}
                      onSaveDiagram={(payload) => blocks.saveDiagram(block, payload)}
                      onRequestSkeleton={(type, prompt) => blocks.requestSkeleton(block, type, prompt)}
                      onGenerateDiagram={(type, prompt) => blocks.generateDiagram(block, type, prompt)}
                      onRegenerateDiagram={() => blocks.regenerateDiagram(block)}
                      onSaveCaption={(caption) => blocks.saveCaption(block, caption)}
                      onSaveTable={(columns, rows) => blocks.saveTableContent(block, columns, rows)}
                      onDeleteBlock={() => blocks.deleteBlock(activeSection, block)}
                      onRestored={blocks.afterRestore}
                      busy={busy}
                      lock={activeSection.contentLock}
                      readOnly={readOnly}
                    />
                  ))}

                  <fieldset disabled={readOnly} className="fieldset-plain row mt-3">
                    {(!activeSection.contentLock || activeSection.contentLock === "NONE") && ADD_BLOCK_BUTTONS.map(({ type, label }) => (
                      <button key={type} className="btn btn-tertiary" disabled={busy} onClick={() => blocks.addBlock(activeSection, type)}>
                        {label}
                      </button>
                    ))}
                    <button
                      className="btn btn-ghost ml-auto"
                      disabled={busy}
                      title="실수로 지운 양식 예시(문장·표·도식)를 템플릿에서 다시 가져옵니다. 이미 있는 블록은 그대로 둡니다."
                      onClick={() => blocks.restoreSamples(activeSection)}
                    >
                      양식 예시 다시 가져오기
                    </button>
                  </fieldset>
                  <SectionAi
                    key={activeSection.id}
                    sectionId={activeSection.id}
                    canAdd={!readOnly && (!activeSection.contentLock || activeSection.contentLock === "NONE")}
                    busy={busy}
                    onInsert={(markdown) => blocks.addTextBlock(activeSection, markdown)}
                  />
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {managePanelOpen && (
        <ReviewModal
          documentId={documentId ?? ""}
          versions={v.versions}
          checks={checks}
          busy={busy}
          canConfirm={can("EDIT")}
          onConfirmVersion={v.confirmVersion}
          onSelectChapter={goToChapter}
          onClose={() => setManagePanelOpen(false)}
        />
      )}

      {signerPanelOpen && (
        <Modal
          title="작성자 · 검토자 · 승인자 관리"
          onClose={() => setSignerPanelOpen(false)}
          panelStyle={{ width: "min(110rem, 96vw)", height: "auto", maxHeight: "95vh", overflowY: "auto" }}
        >
          <p className="hint">이 문서의 명단입니다(문서마다 따로 둡니다). 버전을 확정하면 그때 명단이 그 버전의 표지·경고 쪽에 고정되고, 작성 중인 내용을 내보내면 지금 명단이 들어갑니다.</p>
          <SignerManagementPanel signers={v.signers} busy={busy} onAdd={v.addSigner} onDelete={v.deleteSigner} canManage={can("EDIT")} members={members} />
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
            documentId={documentId ?? ""}
            latestVersion={v.latestVersion}
            exportJob={v.exportJob}
            busy={busy}
            onPreview={v.openPreview}
            onExport={v.exportPdf}
            onSlidesError={(message) => setNotice(`발표자료 생성 실패: ${message}`)}
          />
        </Modal>
      )}

      {v.previewHtml !== null && (
        <Modal title="HTML 미리보기" onClose={() => v.setPreviewHtml(null)} headerGap="var(--space-2)">
          {/* 문서 미리보기는 스크립트·폼·팝업을 모두 막은 샌드박스에서 보여 준다(문서 내용이 어떤 HTML이든 앱에 영향을 주지 못하게). */}
          <iframe className="preview-frame" title="문서 미리보기" srcDoc={v.previewHtml} sandbox="" />
        </Modal>
      )}
    </div>
  );
}
