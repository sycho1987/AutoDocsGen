import { useState } from "react";
import { EditFooter } from "../../components/EditCard";
import type { AiDiagramDraft, ContentBlock, ContentLock, DiagramPayload, DiagramTypeInfo } from "../../api/types";
import { BlockHistoryModal } from "./BlockHistoryModal";
import { BlockView } from "./blocks/BlockView";
import { TextBlockBody } from "./blocks/TextBlockBody";
import { TableBlockBody } from "./blocks/TableBlockBody";
import { ImageBlockBody } from "./blocks/ImageBlockBody";
import { DiagramBlockBody } from "./blocks/DiagramBlockBody";

interface BlockActions {
  onSaveText: (markdown: string) => void;
  onUploadTable: (file: File, caption: string) => void;
  onUploadImage: (file: File, caption: string) => void;
  onSaveDiagram: (payload: DiagramPayload) => void;
  onRequestSkeleton: (diagramType: string, prompt: string) => Promise<string | null>;
  onGenerateDiagram: (diagramType: string, prompt: string) => Promise<AiDiagramDraft | null>;
  onRegenerateDiagram: () => void;
  onSaveCaption: (caption: string) => void;
  onSaveTable: (columns: string[], rows: string[][]) => void;
  onDeleteBlock: () => void;
  onRestored: (notice: string) => void;
}

export function BlockEditor({
  block,
  busy,
  diagramTypes,
  lock,
  readOnly = false,
  ...actions
}: { block: ContentBlock; busy: boolean; diagramTypes: DiagramTypeInfo[]; lock?: ContentLock; readOnly?: boolean } & BlockActions) {
  // 처음엔 읽기 화면, [편집]으로 편집 상태. 내용이 없는 새 블록은 바로 편집 상태로 시작하고, 저장되어 새 리비전이 생기면 읽기 화면으로 돌아간다.
  const revisionId = block.latestRevision?.id;
  // 편집을 시작한 시점의 리비전을 기억한다. 저장해서 새 리비전이 생기면 기억한 리비전과 달라져 자동으로 읽기 화면이 된다(effect로 상태를 되돌리지 않는다).
  const [editStartedAt, setEditStartedAt] = useState<{ revisionId: string | undefined } | null>(!revisionId ? { revisionId } : null);
  const fixed = lock === "FIXED"; // 표준 문안·고정 형식: 내용 수정 불가
  // 읽기 전용(편집 권한 없음)이면 편집을 시작할 수 없다. 읽기 화면의 내려받기 버튼은 쓸 수 있다.
  const editing = !fixed && !readOnly && editStartedAt !== null && editStartedAt.revisionId === revisionId;
  const setEditing = (on: boolean) => setEditStartedAt(on ? { revisionId } : null);
  const [historyOpen, setHistoryOpen] = useState(false);
  // 저장이 한 번뿐이면 이전 내용이 없다. 편집 중에는 고치던 내용을 잃지 않게 숨긴다.
  const hasHistory = !editing && (block.latestRevision?.revisionNo ?? 0) > 1;

  return (
    <div className={`block-card${editing ? " is-editing" : ""}`}>
      <div className="block-type row between">
        <span>
          {block.blockType}
          {block.scope === "SHARED" ? " · 공유" : ""}
        </span>
        <span className="row">
          {hasHistory && (
            <button type="button" className="btn btn-text" disabled={busy} aria-label={`${block.blockType} 블록 이전 내용`} onClick={() => setHistoryOpen(true)}>
              이전 내용
            </button>
          )}
          {editing ? (
            <>
              <span className="badge badge-info">편집 중</span>
              {lock !== "EDIT_ONLY" && (
                <button className="btn btn-ghost text-danger" disabled={busy} aria-label={`${block.blockType} 블록 삭제`} onClick={actions.onDeleteBlock}>
                  블록 삭제
                </button>
              )}
            </>
          ) : fixed ? (
            <span className="badge badge-neutral">고정</span>
          ) : (
            <button type="button" className="btn btn-tertiary" disabled={readOnly} aria-label={`${block.blockType} 블록 편집`} onClick={() => setEditing(true)}>
              편집
            </button>
          )}
        </span>
      </div>

      {block.scope === "SHARED" && (
        <div className="shared-warning">
          이 블록은 {block.sharedByCount ?? 1}개 섹션에서 공유됩니다. 수정하면 전체에 반영됩니다.
        </div>
      )}

      {!editing && <BlockView block={block} />}
      {historyOpen && (
        <BlockHistoryModal
          block={block}
          canRestore={!fixed && !readOnly}
          blockedReason={readOnly ? "보기 권한이라 되돌릴 수 없습니다." : "표준 문안·고정 형식 절이라 되돌릴 수 없습니다."}
          onClose={() => setHistoryOpen(false)}
          onRestored={(notice) => {
            setHistoryOpen(false);
            actions.onRestored(notice);
          }}
        />
      )}

      {editing && block.blockType === "TEXT" && <TextBlockBody block={block} busy={busy} onSave={actions.onSaveText} />}
      {editing && block.blockType === "TABLE" && (
        <TableBlockBody
          block={block}
          busy={busy}
          onSaveTable={actions.onSaveTable}
          onSaveCaption={actions.onSaveCaption}
          onUpload={actions.onUploadTable}
          onRegenerate={actions.onRegenerateDiagram}
        />
      )}
      {editing && block.blockType === "IMAGE" && (
        <ImageBlockBody block={block} busy={busy} onSaveCaption={actions.onSaveCaption} onUpload={actions.onUploadImage} />
      )}
      {editing && block.blockType === "DIAGRAM" && (
        <DiagramBlockBody
          // 저장·다시 생성 등으로 새 리비전이 생기면 입력 상태(코드·캡션)를 저장된 값으로 새로 시작한다.
          key={block.latestRevision?.id ?? "new"}
          block={block}
          busy={busy}
          diagramTypes={diagramTypes}
          onSave={actions.onSaveDiagram}
          onRequestSkeleton={actions.onRequestSkeleton}
          onGenerate={actions.onGenerateDiagram}
          onRegenerate={actions.onRegenerateDiagram}
        />
      )}
      {editing && revisionId && <EditFooter cancelLabel="편집 닫기" onCancel={() => setEditing(false)} />}
      {editing && revisionId && <span className="hint">저장하지 않고 닫으면 고친 내용이 사라집니다.</span>}
    </div>
  );
}
