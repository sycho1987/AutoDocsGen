import { useState } from "react";
import { api } from "../../api/client";
import type { DocumentVersion, DocumentVersionSigner, ExportJob, ReviewWorkflowState, SignerRole } from "../../api/types";
import type { EditorDeps } from "./editorDeps";
import type { SignerDraft } from "./SignerManagementPanel";

// 문서 편집기의 버전 상태와 동작: 버전 확정·승인 단계·서명자·미리보기·PDF 내보내기.
export function useVersions(d: EditorDeps) {
  const [versions, setVersions] = useState<DocumentVersion[] | null>(null);
  const [workflow, setWorkflow] = useState<ReviewWorkflowState | null>(null);
  const [signers, setSigners] = useState<DocumentVersionSigner[]>([]);
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [exportJob, setExportJob] = useState<ExportJob | null>(null);
  const [overrideReason, setOverrideReason] = useState("");
  const latestVersion = versions?.[0] ?? null;

  async function reloadVersions() {
    if (!d.documentId) return;
    const vs = await api.get<DocumentVersion[]>(`/documents/${d.documentId}/versions`);
    setVersions(vs);
    const latest = vs[0];
    if (latest) {
      setWorkflow(await api.get<ReviewWorkflowState>(`/document-versions/${latest.id}/workflow`));
      setSigners(await api.get<DocumentVersionSigner[]>(`/document-versions/${latest.id}/signers`));
    } else {
      setWorkflow(null);
      setSigners([]);
    }
  }

  return {
    versions,
    workflow,
    signers,
    latestVersion,
    previewHtml,
    setPreviewHtml,
    exportJob,
    overrideReason,
    setOverrideReason,
    reloadVersions,

    confirmVersion(changeSummary: string, changeRequestNos: string[] = []) {
      if (!d.documentId) return;
      return d.run(async () => {
        await api.post(`/documents/${d.documentId}/versions`, { changeSummary, changeRequestNos: changeRequestNos.length ? changeRequestNos : undefined });
        await reloadVersions();
        await d.reloadDetail();
        d.setNotice("새 버전을 확정했습니다.");
      });
    },

    // 점검 오류가 있으면 서버가 승인을 막는다. 엄격 프로젝트는 관리자가 overrideReason(예외 승인 사유)을 함께 보내 승인하고,
    // 유연 프로젝트는 오류를 확인했다는 표시(acknowledgeChecks)를 보내면 승인 권한자가 승인한다.
    advanceWorkflow(toState: string, reason?: string, acknowledgeChecks?: boolean) {
      if (!latestVersion) return;
      return d.run(async () => {
        await api.post(`/document-versions/${latestVersion.id}/workflow`, { toState, overrideReason: reason, acknowledgeChecks });
        setOverrideReason("");
        await reloadVersions();
        await d.reloadDetail();
      });
    },

    addSigner(role: SignerRole, draft: SignerDraft) {
      if (!latestVersion) return;
      return d.run(async () => {
        await api.post(`/document-versions/${latestVersion.id}/signers`, {
          role,
          org: draft.org || undefined,
          dept: draft.dept || undefined,
          title: draft.title || undefined,
          name: draft.name,
        });
        await reloadVersions();
      });
    },

    deleteSigner(signerId: string) {
      return d.run(async () => {
        await api.delete(`/signers/${signerId}`);
        await reloadVersions();
      });
    },

    signSigner(signerId: string) {
      return d.run(async () => {
        await api.post(`/signers/${signerId}/sign`);
        await reloadVersions();
      });
    },

    // base: 확정 버전이면 `/document-versions/:id`, 작성 중인 내용이면 `/documents/:id`(확정·검토·승인 없이 쓸 수 있다)
    openPreview(base: string) {
      return d.run(async () => {
        setPreviewHtml(await api.getText(`${base}/preview`));
      });
    },

    exportPdf(base: string) {
      setExportJob(null);
      return d.run(async () => {
        let job = await api.post<ExportJob>(`${base}/exports`);
        setExportJob(job);
        // 큰 문서나 느린 환경에서도 끝까지 기다리도록 최대 2분간 확인한다.
        for (let i = 0; i < 240 && job.status !== "DONE" && job.status !== "FAILED"; i++) {
          await new Promise((r) => setTimeout(r, 500));
          job = await api.get<ExportJob>(`/exports/${job.id}`);
          setExportJob(job);
        }
      });
    },
  };
}
