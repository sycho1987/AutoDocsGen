import { CaptionCounters, renderBlockHtml } from "./blocks";
import { SectionRow, SnapshotRow } from "./data";
import { escapeHtml, levelClass, topLevelOf } from "./format";
import { TocEntry } from "./frontMatter";

export interface BodyChapter {
  chapterNo: string;
  title: string;
  /** 이 장에 속한 모든 절의 장절번호(목차 쪽번호 계산용). */
  sectionNos: string[];
  html: string;
}

interface SectionWithBlocks {
  chapterNo: string;
  title: string;
  blocksHtml: string[];
}

// 스냅샷 블록을 절별 HTML로 모은다. snapshot은 이미 문서 최종 순서(장절 순서 → 절 내 블록 순서)로 정렬돼 있으므로,
// 표/그림 번호를 여기서 순서대로 매긴다.
function groupSnapshotBySection(snapshot: SnapshotRow[]): Map<string, { title: string; blocksHtml: string[] }> {
  const counters: CaptionCounters = { table: 0, figure: 0 };
  const bySection = new Map<string, { title: string; blocksHtml: string[] }>();
  for (const row of snapshot) {
    if (!bySection.has(row.chapterNo)) bySection.set(row.chapterNo, { title: row.sectionTitle, blocksHtml: [] });
    bySection.get(row.chapterNo)!.blocksHtml.push(renderBlockHtml(row.payload, counters));
  }
  return bySection;
}

// 목차 구조 전체(장 제목만 있고 본문 내용은 하위 절에만 있는 "구분용" 장 포함)를 기준으로 목차/본문을 구성한다.
// 내용이 있는 절은 스냅샷 당시 제목을 그대로 쓰고(불변성 유지), 내용이 없는 절은 현재 제목을 그대로 보여준다.
export function buildBody(snapshot: SnapshotRow[], allSections: SectionRow[]): { tocEntries: TocEntry[]; chapters: BodyChapter[] } {
  const bySection = groupSnapshotBySection(snapshot);
  const titleByChapterNo = new Map(allSections.map((r) => [r.chapterNo, r.title]));
  const sections: SectionWithBlocks[] = allSections.map((r) => {
    const snapshotted = bySection.get(r.chapterNo);
    return { chapterNo: r.chapterNo, title: snapshotted?.title ?? r.title, blocksHtml: snapshotted?.blocksHtml ?? [] };
  });

  const groups: { chapterNo: string; title: string; entries: SectionWithBlocks[] }[] = [];
  for (const section of sections) {
    const top = topLevelOf(section.chapterNo);
    const last = groups[groups.length - 1];
    if (last && last.chapterNo === top) last.entries.push(section);
    else groups.push({ chapterNo: top, title: titleByChapterNo.get(top) ?? section.title, entries: [section] });
  }

  // 본문은 장 단위로 분리한다 — 1단계 항목이 바뀔 때마다 새 쪽에서 시작하고, 머리말의 장절번호·제목이 바뀐다.
  const chapters: BodyChapter[] = groups.map((group) => {
    let prevHadContent = true;
    const sectionsHtml = group.entries
      .map(({ chapterNo, title, blocksHtml }, idx) => {
        // 별첨1-2: 내용 없이 다음 항목의 제목만 이어질 때는 행을 띄우지 않고, 2단계 항목이 바뀔 때는 두 행을 띄운다.
        const cls = ["body-section", levelClass(chapterNo), idx === 0 ? "first" : "", !prevHadContent ? "no-gap" : ""]
          .filter(Boolean)
          .join(" ");
        prevHadContent = blocksHtml.length > 0;
        return `<section class="${cls}"><h2>${escapeHtml(chapterNo)} ${escapeHtml(title)}</h2>${blocksHtml.join("\n")}</section>`;
      })
      .join("\n");
    return {
      chapterNo: group.chapterNo,
      title: group.title,
      sectionNos: group.entries.map((e) => e.chapterNo),
      html: `<section class="page">${sectionsHtml}</section>`,
    };
  });

  return { tocEntries: sections.map(({ chapterNo, title }) => ({ chapterNo, title })), chapters };
}
