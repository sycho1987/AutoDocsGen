import { AuthImage } from "../../components/AuthImage";
import { EditCard, EditFooter } from "../../components/EditCard";
import { FileUploadButton } from "../../components/FileUploadButton";
import type { ContentBlock } from "../../api/types";

// 프로젝트 홈 "프로젝트 개념도" 카드: 올린 이미지는 프로젝트 공유 블록으로 저장되어 표지와 SDP 1.2에 쓰인다.
export function ConceptCard({
  concept,
  editing,
  canEdit,
  busy,
  onEdit,
  onClose,
  onUpload,
}: {
  concept: ContentBlock | null;
  editing: boolean;
  canEdit: boolean;
  busy: boolean;
  onEdit: () => void;
  onClose: () => void;
  onUpload: (file: File) => void;
}) {
  return (
    <EditCard
      anchorId="card-concept"
      title="프로젝트 개념도"
      hint="여기에 올린 이미지는 프로젝트 공유 블록으로 저장되어, 각 문서의 표지·1장 개요에서 공통으로 가져다 쓸 수 있습니다."
      editing={editing}
      canEdit={canEdit}
      onEdit={onEdit}
    >
      {concept?.latestRevision ? (
        <div className="image-frame mb-3">
          <AuthImage assetUrl={(concept.latestRevision.payload as { assetUrl?: string }).assetUrl ?? ""} alt="프로젝트 개념도" />
        </div>
      ) : (
        <div className="empty-state">등록된 개념도가 없습니다.{editing ? "" : " 오른쪽 위 [편집]에서 이미지를 올리세요."}</div>
      )}
      {editing && (
        <>
          <FileUploadButton accept="image/*" disabled={busy} label={concept?.latestRevision ? "이미지 바꾸기" : "이미지 선택"} onFile={onUpload} />
          <span className="hint block mt-1">올리면 바로 저장됩니다. AI로 개념도를 생성하는 기능은 아직 실제 이미지 생성 서비스가 연동되어 있지 않아 제공하지 않습니다.</span>
          <EditFooter onCancel={onClose} />
        </>
      )}
    </EditCard>
  );
}
