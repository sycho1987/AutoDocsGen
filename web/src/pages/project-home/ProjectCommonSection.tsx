import { useState } from "react";
import { api } from "../../api/client";
import type { ContentBlock, Project } from "../../api/types";
import { EditCard } from "../../components/EditCard";
import { ConceptCard } from "./ConceptCard";
import { GlossaryEditor } from "./GlossaryEditor";
import { ProjectInfoCard, type ProjectFields } from "./ProjectInfoCard";

// 개요 탭의 "프로젝트 개요": 모든 문서 1장(표지·적용범위·체계개요·용어)에 공통으로 들어가는 정보.
// 개념도는 공유 블록의 첫 IMAGE, 용어집은 첫 TABLE이다(없으면 처음 저장할 때 만든다).
export function ProjectCommonSection({
  projectId,
  project,
  sharedBlocks,
  canEdit,
  busy,
  setBusy,
  run,
  onError,
  reload,
}: {
  projectId: string;
  project: Project | null;
  sharedBlocks: ContentBlock[] | null;
  canEdit: boolean;
  busy: boolean;
  setBusy: (b: boolean) => void;
  run: (action: () => Promise<void>) => Promise<void>;
  onError: (err: unknown) => void;
  reload: () => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [editingConcept, setEditingConcept] = useState(false);
  const [editingGlossary, setEditingGlossary] = useState(false);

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

  return (
    <fieldset disabled={!canEdit} className="fieldset-plain stack">
      <div className="overview-columns">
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
      </div>
      <EditCard
        anchorId="card-glossary"
        title="용어 및 약어"
        hint='프로젝트 공유 블록으로 관리되어, 각 문서의 "참고사항 > 용어/약어 설명" 절에서 공통으로 가져다 쓸 수 있습니다.'
        editing={editingGlossary}
        canEdit={canEdit}
        onEdit={() => setEditingGlossary(true)}
      >
        <GlossaryEditor
          projectId={projectId}
          block={glossaryBlock}
          busy={busy}
          setBusy={setBusy}
          ensureBlock={ensureGlossaryBlock}
          onSaved={reload}
          onError={onError}
          editing={editingGlossary}
          onClose={() => setEditingGlossary(false)}
        />
      </EditCard>
    </fieldset>
  );
}
