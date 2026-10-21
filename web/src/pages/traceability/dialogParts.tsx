import type { ReactNode } from "react";
import type { Device } from "../../api/types";
import { Modal } from "../../components/Modal";

// 요구사항·설계·시험 식별자와 추적 연결을 한 창에서 목록으로 보며 추가·수정·삭제한다.
// 창의 공통 모양: 위쪽 추가 줄 → 목록(행마다 수정/삭제, 수정은 그 행이 입력 칸으로 바뀌고 저장/취소). 창은 오른쪽 위 [닫기]·Esc로 닫는다.
// 이 파일은 네 창이 함께 쓰는 부품(공통 속성·삭제 확인·창 틀·행 버튼)이다.

export interface Common {
  projectId: string;
  /** 담당 CSCI 선택지(식별자 약어 포함) */
  devices: Device[];
  busy: boolean;
  /** 요청을 실행하고 끝나면 목록·표를 다시 불러온다(TraceabilityPage) */
  run: (action: () => Promise<void>) => Promise<void>;
  onClose: () => void;
}

const dialogStyle = { width: "min(96rem, 100%)", height: "auto", maxHeight: "90vh", overflowY: "auto" } as const;

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <Modal title={title} onClose={onClose} panelStyle={dialogStyle}>
      <div className="stack">{children}</div>
    </Modal>
  );
}

export function RowActions({ busy, label, onEdit, onDelete }: { busy: boolean; label: string; onEdit: () => void; onDelete: () => void }) {
  return (
    <div className="row gap-1">
      <button className="btn btn-ghost" disabled={busy} aria-label={`${label} 수정`} onClick={onEdit}>
        수정
      </button>
      <button className="btn btn-ghost text-danger" disabled={busy} aria-label={`${label} 삭제`} onClick={onDelete}>
        삭제
      </button>
    </div>
  );
}

export function SaveCancel({ busy, disabled, label, onSave, onCancel }: { busy: boolean; disabled?: boolean; label: string; onSave: () => void; onCancel: () => void }) {
  return (
    <div className="row gap-1">
      <button className="btn btn-primary" disabled={busy || disabled} aria-label={`${label} 저장`} onClick={onSave}>
        저장
      </button>
      <button className="btn btn-ghost" onClick={onCancel}>
        취소
      </button>
    </div>
  );
}
