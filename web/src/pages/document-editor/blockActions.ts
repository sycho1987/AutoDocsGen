import { api } from "../../api/client";
import type { AiDiagramDraft, BlockType, ContentBlock, DiagramPayload, DocumentSection } from "../../api/types";
import { aiPost } from "../../lib/useAi";
import type { EditorDeps } from "./editorDeps";

const BLOCK_LABEL: Record<BlockType, string> = { TEXT: "텍스트", TABLE: "표", IMAGE: "이미지", DIAGRAM: "다이어그램" };

// 문서 편집기의 블록 동작: 추가·삭제·텍스트/표/이미지/도식 저장, 양식 예시 복원, AI 도식 초안.
export function createBlockActions(d: EditorDeps) {
  const base = `/projects/${d.projectId}/documents/${d.documentId}`;
  /** 새 리비전으로 저장하고 상세를 다시 읽는다. 알림 문구가 있으면 띄운다. */
  const saveRevision = (block: ContentBlock, payload: unknown, notice?: string) =>
    d.run(async () => {
      await api.post(`/blocks/${block.id}/revisions`, { payload });
      await d.reloadDetail();
      if (notice) d.setNotice(notice);
    });
  const upload = (block: ContentBlock, kind: "table-import" | "image", file: File, caption: string) =>
    d.run(async () => {
      const form = new FormData();
      form.append("file", file);
      form.append("caption", caption);
      await api.postForm(`/blocks/${block.id}/revisions/${kind}`, form);
      await d.reloadDetail();
    });

  return {
    // 블록을 절에서 뺀다. 확정 버전에 들어간 내용은 그 버전에 그대로 남는다.
    deleteBlock(section: DocumentSection, block: ContentBlock) {
      const auto = Boolean((block.latestRevision?.payload as { generator?: unknown } | undefined)?.generator);
      const lines = [`이 ${BLOCK_LABEL[block.blockType]} 블록을 삭제할까요?`];
      if (block.scope === "SHARED") lines.push(`프로젝트 공유 블록이라 다른 문서의 같은 블록은 그대로 남고, 이 절에서만 빠집니다.`);
      if (auto) lines.push("자동 생성된 블록이라 원천 데이터(구성·장비 계층·원천 표)가 바뀌면 다시 만들어질 수 있습니다.");
      lines.push("이미 확정한 버전의 내용은 바뀌지 않습니다.");
      if (!window.confirm(lines.join("\n"))) return;
      return d.run(async () => {
        await api.delete(`/sections/${section.id}/blocks/${block.id}`);
        await d.reloadDetail();
        d.setNotice("블록을 삭제했습니다.");
      });
    },

    // 실수로 지운 양식 예시를 템플릿에서 다시 가져온다(이미 있는 블록은 그대로, 빠진 것만 추가).
    restoreSamples(section: DocumentSection) {
      return d.run(async () => {
        const { added } = await api.post<{ added: number }>(`${base}/sections/${section.id}/restore-samples`);
        await d.reloadDetail();
        d.setNotice(added > 0 ? `양식 예시 ${added}개를 다시 가져왔습니다.` : "빠진 양식 예시가 없습니다(이미 모두 있습니다).");
      });
    },

    addBlock(section: DocumentSection, blockType: BlockType) {
      return d.run(async () => {
        await api.post(`/sections/${section.id}/blocks`, { blockType, scope: "LOCAL", orderIndex: section.blocks.length });
        await d.reloadDetail();
      });
    },

    /** 글이 든 텍스트 블록을 절 끝에 더한다(AI 초안 넣기). 성공하면 true */
    async addTextBlock(section: DocumentSection, markdown: string): Promise<boolean> {
      let ok = false;
      await d.run(async () => {
        const block = await api.post<{ id: string }>(`/sections/${section.id}/blocks`, { blockType: "TEXT", scope: "LOCAL", orderIndex: section.blocks.length });
        await api.post(`/blocks/${block.id}/revisions`, { payload: { markdown } });
        ok = true;
        await d.reloadDetail();
        d.setNotice("초안을 새 텍스트 블록으로 넣었습니다. 〔 〕로 비운 값을 채우세요.");
      });
      return ok;
    },

    saveTextRevision: (block: ContentBlock, markdown: string) => saveRevision(block, { markdown }, "저장했습니다."),
    uploadTable: (block: ContentBlock, file: File, caption: string) => upload(block, "table-import", file, caption),
    uploadImage: (block: ContentBlock, file: File, caption: string) => upload(block, "image", file, caption),
    saveCaption: (block: ContentBlock, caption: string) => saveRevision(block, { ...(block.latestRevision?.payload ?? {}), caption }),

    saveTableContent(block: ContentBlock, columns: string[], rows: string[][]) {
      // 표를 직접 고치면 자동 생성 표시를 없앤다(그 뒤로는 구성이 바뀌어도 자동으로 덮어쓰지 않는다).
      const { generator: _generator, ...rest } = (block.latestRevision?.payload ?? {}) as Record<string, unknown>;
      return saveRevision(block, { ...rest, columns, rows });
    },

    // 시작 코드(뼈대)를 서버에서 받아 온다. 실패하면 notice에 오류를 띄우고 null을 돌려준다.
    async requestSkeleton(block: ContentBlock, diagramType: string, prompt: string): Promise<string | null> {
      try {
        const r = await api.post<{ mermaidSource: string }>(`/blocks/${block.id}/diagram-preview`, { diagramType, prompt });
        return r.mermaidSource;
      } catch (err) {
        d.showError(err);
        return null;
      }
    },

    // 설명 → LLM 도식 초안. 저장은 하지 않는다(사람이 확인한 뒤 일반 저장).
    async generateDiagram(block: ContentBlock, diagramType: string, prompt: string): Promise<AiDiagramDraft | null> {
      try {
        return await aiPost<AiDiagramDraft>(`/blocks/${block.id}/diagram-generate`, { diagramType, prompt });
      } catch (err) {
        d.showError(err);
        return null;
      }
    },

    // 자동 생성된 적이 있는 구조도를 CSCI/CSC/CSU 구성에서 다시 만든다(서버가 새 리비전으로 저장).
    regenerateDiagram(block: ContentBlock) {
      return d.run(async () => {
        await api.post(`/blocks/${block.id}/regenerate`);
        await d.reloadDetail();
        d.setNotice("원천 데이터에서 다시 생성했습니다.");
      });
    },

    /** 이전 내용 창에서 되돌린 뒤: 상세를 다시 읽고 알린다. */
    afterRestore: (notice: string) =>
      d.run(async () => {
        await d.reloadDetail();
        d.setNotice(notice);
      }),

    // 저장하면 서버가 코드를 검증하고 SVG로 렌더링해 함께 저장한다. 문법 오류는 422로 돌아와 notice에 표시된다.
    saveDiagram: (block: ContentBlock, payload: DiagramPayload) => saveRevision(block, payload, "도식을 저장했습니다."),
  };
}
