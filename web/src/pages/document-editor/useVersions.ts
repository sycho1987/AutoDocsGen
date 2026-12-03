import { useState } from "react";
import { api } from "../../api/client";
import type { DocumentVersion, DocumentVersionSigner, ExportJob, SignerRole } from "../../api/types";
import type { EditorDeps } from "./editorDeps";
import type { SignerDraft } from "./SignerManagementPanel";

// 문서 편집기의 버전 상태와 동작: 버전 확정, 작성자·검토자·승인자 명단(문서마다, 확정하면 그 버전에 고정), 미리보기·PDF 내보내기.
// 승인·서명 절차는 없다.
export function useVersions(d: EditorDeps) {
  const [versions, setVersions] = useState<DocumentVersion[] | null>(null);
  const [signers, setSigners] = useState<DocumentVersionSigner[]>([]);
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [exportJob, setExportJob] = useState<ExportJob | null>(null);
  const latestVersion = versions?.[0] ?? null;

  async function reloadVersions() {
    if (!d.documentId) return;
    const [vs, ss] = await Promise.all([
      api.get<DocumentVersion[]>(`/documents/${d.documentId}/versions`),
      api.get<DocumentVersionSigner[]>(`/documents/${d.documentId}/signers`),
    ]);
    setVersions(vs);
    setSigners(ss);
  }

  return {
    versions,
    signers,
    latestVersion,
    previewHtml,
    setPreviewHtml,
    exportJob,
    reloadVersions,

    confirmVersion(changeSummary: string) {
      if (!d.documentId) return;
      return d.run(async () => {
        await api.post(`/documents/${d.documentId}/versions`, { changeSummary });
        await reloadVersions();
        await d.reloadDetail();
        d.setNotice("새 버전을 확정했습니다.");
      });
    },

    addSigner(role: SignerRole, draft: SignerDraft) {
      if (!d.documentId) return;
      return d.run(async () => {
        await api.post(`/documents/${d.documentId}/signers`, {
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
        await api.delete(`/document-signers/${signerId}`);
        await reloadVersions();
      });
    },

    // base: 확정 버전이면 `/document-versions/:id`, 작성 중인 내용이면 `/documents/:id`(확정 없이 쓸 수 있다)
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
