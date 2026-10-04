import { ASSET_ORIGIN } from "./blocks";
import { VersionData, VersionSigner } from "./data";
import { escapeHtml, fmtDate, levelClass, shortVersion } from "./format";

export interface TocEntry {
  chapterNo: string;
  title: string;
}

const SIGNER_ROLE_LABELS: Record<VersionSigner["role"], string> = {
  AUTHOR: "작성자",
  REVIEWER: "검토자",
  APPROVER: "승인자",
};

function signerLine(label: string, signer: VersionSigner | null): string {
  const org = signer?.org ?? "";
  const name = signer ? `${org ? org + " " : ""}${signer.title ?? ""} ${signer.name}`.trim() : "(미지정)";
  const signedDate = signer?.signedDate ?? null;
  return `<div class="sig-line"><span class="sig-role">${escapeHtml(label)} :</span><span class="sig-name">${escapeHtml(
    name
  )}</span><span class="sig-date">일 자 : ${signedDate ? escapeHtml(fmtDate(signedDate)) : "(미서명)"}</span></div>`;
}

// 역할별 인원수가 고정되지 않으므로, 같은 역할이 여럿이면 "검토자1"/"검토자2"처럼 번호를 붙이고
// 아무도 등록되지 않은 역할은 "(미지정)" 한 줄만 보여준다.
function buildSigBlockHtml(signers: VersionSigner[]): string {
  const roles: VersionSigner["role"][] = ["AUTHOR", "REVIEWER", "APPROVER"];
  const lines: string[] = [];
  for (const role of roles) {
    const group = signers.filter((s) => s.role === role);
    if (group.length === 0) {
      lines.push(signerLine(SIGNER_ROLE_LABELS[role], null));
    } else {
      group.forEach((signer, idx) => {
        const label = group.length > 1 ? `${SIGNER_ROLE_LABELS[role]}${idx + 1}` : SIGNER_ROLE_LABELS[role];
        lines.push(signerLine(label, signer));
      });
    }
  }
  return lines.join("\n      ");
}

// 표지의 발행일자는 문서가 최종 승인난 날짜(승인자 서명일)이다. 아직 승인 전(초안/검토중) 상태로 미리보기·내보내기할 때는
// 실제 발행일이 존재하지 않으므로 개정일자로 대체 표기한다.
function publishDateOf({ version, signers }: VersionData): unknown {
  const approved = signers.filter((s) => s.role === "APPROVER" && s.signedDate).map((s) => s.signedDate as string);
  return approved.length > 0 ? approved.sort().slice(-1)[0] : version.revisionDate;
}

export function buildCoverHtml(data: VersionData): string {
  const { version, history, conceptImageUrl } = data;
  const firstVersion = history[0];
  return `
  <section class="page fixed cover">
    <div class="cover-meta">
      문서번호 : ${escapeHtml(version.documentTypeCode)}<br/>
      제정일자 : ${firstVersion ? fmtDate(firstVersion.revisionDate) : "-"}<br/>
      개정일자 : ${fmtDate(version.revisionDate)}
    </div>
    <div class="cover-system">${escapeHtml(version.projectName)}${version.modelNo ? ` ${escapeHtml(version.modelNo)}` : ""}</div>
    <div class="cover-csci-box">${
      version.deviceName ? escapeHtml(version.deviceName) : "적용 장비명 또는 구성품명 기록(CSCI별)"
    }</div>
    <div class="cover-doc-title">${escapeHtml(version.nameKr)}</div>
    <div class="cover-doc-title-en">(${escapeHtml(version.nameEn)})</div>
    <div class="cover-version">(${escapeHtml(version.versionNo)})</div>
    <div class="cover-image-box">${conceptImageUrl ? `<img src="${ASSET_ORIGIN}${conceptImageUrl}" />` : "&lt; 장비형상 표시 &gt;"}</div>
    <div class="cover-date">${fmtDate(publishDateOf(data))}</div>
    <div class="cover-org">${version.managingOrg ? escapeHtml(version.managingOrg) : `<span class="hint">(기관명 미지정)</span>`}</div>
  </section>`;
}

export function buildWarningHtml(signers: VersionSigner[]): string {
  return `
  <section class="page fixed warning">
    <div class="warning-frame">
      <h1 class="warning-title">경 고</h1>
      <div class="warning-text">
        <p>본 책자를 취급함에 있어 다음사항을 유의하시기 바랍니다.</p>
        <ul class="warning-list">
          <li>목적 이외의 불필요한 제공을 금함</li>
          <li>발행권자의 승인 없이 복제, 복사 및 인용을 금함</li>
        </ul>
      </div>
      <div class="sig-block">
        ${buildSigBlockHtml(signers)}
      </div>
    </div>
  </section>`;
}

// 표 형태를 유지하도록 빈 행을 채워 최소 13행으로 만든다.
const MIN_HISTORY_ROWS = 13;

export function buildHistoryHtml({ history, version }: VersionData): string {
  const upToCurrent = history.slice(0, history.findIndex((v) => v.id === version.id) + 1);
  const rows = upToCurrent.map(
    (v) =>
      `<tr><td>${fmtDate(v.revisionDate)}</td><td>${escapeHtml(shortVersion(v.versionNo, "V"))}</td><td>${escapeHtml(
        v.changeSummary ?? ""
      )}</td><td>${escapeHtml(v.relatedBasis ?? "")}</td></tr>`
  );
  while (rows.length < MIN_HISTORY_ROWS) rows.push(`<tr><td></td><td></td><td></td><td></td></tr>`);
  return `
  <section class="page history">
    <h1 class="front-title">제·개정 이력서</h1>
    <table class="history-table">
      <colgroup><col style="width:22%"/><col style="width:13%"/><col style="width:37%"/><col style="width:28%"/></colgroup>
      <thead><tr><th>제·개정 일자</th><th>버전번호</th><th>개정내용</th><th>관련근거</th></tr></thead>
      <tbody>${rows.join("")}</tbody>
    </table>
  </section>`;
}

/** pages가 null이면(HTML 미리보기) 쪽번호 칸을 비워 둔다. */
export function buildTocHtml(entries: TocEntry[], pages: Map<string, number> | null): string {
  const items = entries
    .map(({ chapterNo, title }) => {
      const page = pages?.get(chapterNo);
      return `<div class="toc-item ${levelClass(chapterNo)}"><span class="toc-text">${escapeHtml(chapterNo)} ${escapeHtml(
        title
      )}</span><span class="toc-leader"></span><span class="toc-page">${page ?? ""}</span></div>`;
    })
    .join("\n");
  return `<section class="page toc"><h1 class="front-title toc-title">목 차</h1>${items}</section>`;
}
