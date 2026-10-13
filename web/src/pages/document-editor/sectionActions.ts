import { api } from "../../api/client";
import type { DocumentSection } from "../../api/types";
import type { EditorDeps } from "./editorDeps";

// 문서 편집기의 절 동작: 추가·이름 변경·삭제·해당없음·복원. 규칙(필수/조건부/생략 가능)의 판단은 서버가 한다.
export function createSectionActions(d: EditorDeps & { activeSectionId: string | null; setActiveSectionId: (id: string | null) => void }) {
  const base = `/projects/${d.projectId}/documents/${d.documentId}`;
  const sectionUrl = (section: DocumentSection) => `${base}/sections/${section.id}`;

  return {
    addSection(chapterNo: string, title: string, parentSectionId?: string) {
      return d.run(async () => {
        const created = await api.post<DocumentSection>(`${base}/sections`, { chapterNo, title, parentSectionId });
        await d.reloadDetail();
        d.setActiveSectionId(created.id);
      });
    },

    renameSection(section: DocumentSection, chapterNo: string, title: string) {
      return d.run(async () => {
        await api.patch(sectionUrl(section), { chapterNo, title });
        await d.reloadDetail();
      });
    },

    // 표준 목차의 절은 규칙(필수/조건부/생략 가능)에 따라 서버가 허용 여부를 판단하고, 조건부 절은 사유를 함께 보낸다.
    deleteSection(section: DocumentSection, reason?: string) {
      return d.run(async () => {
        await api.delete(`${sectionUrl(section)}${reason ? `?reason=${encodeURIComponent(reason)}` : ""}`);
        if (d.activeSectionId === section.id) d.setActiveSectionId(null);
        await d.reloadDetail();
      });
    },

    markNotApplicable(section: DocumentSection, reason?: string) {
      return d.run(async () => {
        await api.post(`${sectionUrl(section)}/not-applicable`, { reason });
        await d.reloadDetail();
      });
    },

    clearNotApplicable(section: DocumentSection) {
      return d.run(async () => {
        await api.delete(`${sectionUrl(section)}/not-applicable`);
        await d.reloadDetail();
      });
    },

    restoreSection(chapterNo: string) {
      return d.run(async () => {
        await api.post(`${base}/sections/restore`, { chapterNo });
        await d.reloadDetail();
        d.setNotice(`${chapterNo} 절을 복원했습니다.`);
      });
    },
  };
}
