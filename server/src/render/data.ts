import { asManualVersion, docTypeMeta } from "../services/manualVersions";
import { pool } from "../db";
import { renderMermaid } from "../services/diagramRender";
import { log, errField } from "../logger";

export interface VersionMeta {
  id: string;
  projectDocumentId: string;
  versionNo: string;
  changeSummary: string | null;
  revisionDate: unknown;
  relatedBasis: string | null;
  projectId: string;
  documentTypeCode: string;
  nameKr: string;
  nameEn: string;
  /** 프로젝트의 적용 규정(services/manualVersions.ts) */
  manualVersion: string;
  projectName: string;
  modelNo: string | null;
  managingOrg: string | null;
  deviceName: string | null;
}

export interface VersionHistoryRow {
  id: string;
  versionNo: string;
  revisionDate: unknown;
  changeSummary: string | null;
  relatedBasis: string | null;
}

export interface VersionSigner {
  role: "AUTHOR" | "REVIEWER" | "APPROVER";
  org: string | null;
  dept: string | null;
  title: string | null;
  name: string;
}

export interface SnapshotRow {
  chapterNo: string;
  sectionTitle: string;
  payload: Record<string, unknown>;
}

export interface SectionRow {
  chapterNo: string;
  title: string;
}

/**
 * 그릴 대상: 확정 버전의 id, 또는 문서(`{ documentId }`)의 **작성 중인 현재 내용**(확정 없이 미리보기·내보내기).
 * 작성 중인 내용은 버전 번호를 "다음 확정 번호"로 표시하고 이력서 끝에 "작성 중(미확정)" 행을 붙인다.
 */
export type DocRef = string | { documentId: string };

/** 문서 버전 하나(또는 작성 중인 문서)를 그리는 데 필요한 DB 조회 결과 전체. */
export interface VersionData {
  version: VersionMeta;
  /** 이 문서의 모든 버전(오래된 순). */
  history: VersionHistoryRow[];
  signers: VersionSigner[];
  conceptImageUrl: string | undefined;
  /** 이 버전 스냅샷의 블록들 — 문서 최종 순서(장절 순서 → 절 내 블록 순서). */
  snapshot: SnapshotRow[];
  /** 문서의 현재 절 목록(장절 순서). 스냅샷된 절은 삭제가 막혀 있으므로(409) 항상 스냅샷 절의 상위집합이다. */
  sections: SectionRow[];
}

/**
 * 저장 당시 svg가 없는 다이어그램(예시 블록, 자동 생성 블록, 렌더러 도입 전 리비전)은 내보낼 때 서버가 렌더링해 채운다.
 * 렌더링에 실패하면 svg를 비워 두고 코드 원문이 표시되게 한다(내보내기 자체는 막지 않는다).
 */
async function fillMissingDiagramSvgs(rows: SnapshotRow[]): Promise<void> {
  for (const row of rows) {
    const p = row.payload;
    if (typeof p.mermaidSource === "string" && p.mermaidSource.trim() && typeof p.svg !== "string") {
      try {
        row.payload = { ...p, ...(await renderMermaid(p.mermaidSource)) };
      } catch (err) {
        log.warn(`[render] ${row.chapterNo} 다이어그램 렌더링 실패`, errField(err));
      }
    }
  }
}

const META_FROM = `JOIN document_type_templates dtt ON dtt.code = pd.document_type_code
     JOIN projects p ON p.id = pd.project_id
     LEFT JOIN devices d ON d.id = pd.device_id`;
const META_COLS = `pd.id AS "projectDocumentId", pd.project_id AS "projectId", pd.document_type_code AS "documentTypeCode",
            dtt.name_kr AS "nameKr", dtt.name_en AS "nameEn", p.manual_version AS "manualVersion",
            p.name AS "projectName", p.model_no AS "modelNo", p.managing_org AS "managingOrg", d.name AS "deviceName"`;

/** 문서 이름은 프로젝트의 적용 규정을 따른다(2022-6호 STD는 소프트웨어통합시험절차서, services/manualVersions.ts). */
function withManualNames<T extends { documentTypeCode: string; nameKr: string; nameEn: string; manualVersion?: string }>(row: T): T {
  const m = docTypeMeta(asManualVersion(row.manualVersion), row.documentTypeCode);
  return m ? { ...row, nameKr: m.nameKr, nameEn: m.nameEn } : row;
}

async function loadMeta(ref: DocRef): Promise<VersionMeta | null> {
  if (typeof ref === "string") {
    const { rows } = await pool.query(
      `SELECT dv.id, dv.version_no AS "versionNo", dv.change_summary AS "changeSummary", dv.revision_date AS "revisionDate", dv.related_basis AS "relatedBasis",
              ${META_COLS}
       FROM document_versions dv JOIN project_documents pd ON pd.id = dv.project_document_id ${META_FROM}
       WHERE dv.id = $1`,
      [ref]
    );
    return rows[0] ? withManualNames(rows[0] as VersionMeta) : null;
  }
  const { rows } = await pool.query(`SELECT ${META_COLS} FROM project_documents pd ${META_FROM} WHERE pd.id = $1`, [ref.documentId]);
  if (!rows[0]) return null;
  const n = (await pool.query(`SELECT count(*) AS n FROM document_versions WHERE project_document_id = $1`, [ref.documentId])).rows[0].n;
  return { ...withManualNames(rows[0] as VersionMeta), id: ref.documentId, versionNo: `Ver 1.${Number(n)}`, changeSummary: DRAFT_SUMMARY, revisionDate: new Date().toISOString().slice(0, 10), relatedBasis: null } as VersionMeta;
}

export const DRAFT_SUMMARY = "작성 중(미확정)";

/** diagrams를 끄면 저장된 그림이 없는 도식을 그리지 않는다(글만 살필 때). */
export async function loadVersionData(ref: DocRef, opts: { diagrams?: boolean } = {}): Promise<VersionData | null> {
  const version = await loadMeta(ref);
  if (!version) return null;
  const draft = typeof ref !== "string";

  const history = (
    await pool.query(
      `SELECT id, version_no AS "versionNo", revision_date AS "revisionDate", change_summary AS "changeSummary", related_basis AS "relatedBasis"
       FROM document_versions WHERE project_document_id = $1 ORDER BY created_at ASC`,
      [version.projectDocumentId]
    )
  ).rows as VersionHistoryRow[];
  if (draft) history.push({ id: version.id, versionNo: version.versionNo, revisionDate: version.revisionDate, changeSummary: DRAFT_SUMMARY, relatedBasis: null });

  // 작성자·검토자·승인자: 확정 버전은 확정할 때 고정한 명단, 작성 중인 문서는 문서의 지금 명단(routes/signers.ts)
  const signers = (
    draft
      ? await pool.query(`SELECT role, org, dept, title, name FROM document_signers WHERE project_document_id = $1 ORDER BY role, order_index, created_at`, [version.projectDocumentId])
      : await pool.query(`SELECT role, org, dept, title, name FROM document_version_signers WHERE document_version_id = $1 ORDER BY role, order_index, created_at`, [version.id])
  ).rows;

  const conceptDiagram = await pool.query(
    `SELECT cbr.payload
     FROM content_blocks cb
     JOIN content_block_revisions cbr ON cbr.id = (
       SELECT id FROM content_block_revisions WHERE block_id = cb.id ORDER BY revision_no DESC LIMIT 1
     )
     WHERE cb.owner_project_id = $1 AND cb.scope = 'SHARED' AND cb.block_type = 'IMAGE'
     LIMIT 1`,
    [version.projectId]
  );

  // 블록: 확정 버전은 스냅샷, 작성 중인 문서는 지금 연결된 블록의 최신 리비전(리비전이 없는 블록은 제외 — 확정과 같은 규칙)
  const snapshot = draft
    ? await pool.query(
        `SELECT ds.chapter_no AS "chapterNo", COALESCE(ds.title_override, ds.title) AS "sectionTitle", cbr.payload
         FROM section_block_bindings sbb
         JOIN document_sections ds ON ds.id = sbb.section_id
         JOIN content_block_revisions cbr ON cbr.id = (SELECT id FROM content_block_revisions WHERE block_id = sbb.block_id ORDER BY revision_no DESC LIMIT 1)
         WHERE ds.project_document_id = $1
         ORDER BY chapter_sort_key(ds.chapter_no), sbb.order_index`,
        [version.projectDocumentId]
      )
    : await pool.query(
        `SELECT ds.chapter_no AS "chapterNo", COALESCE(ds.title_override, ds.title) AS "sectionTitle", cbr.payload
         FROM document_version_snapshots dvs
         JOIN document_sections ds ON ds.id = dvs.section_id
         JOIN content_block_revisions cbr ON cbr.id = dvs.block_revision_id
         WHERE dvs.document_version_id = $1
         ORDER BY chapter_sort_key(ds.chapter_no), dvs.order_index`,
        [version.id]
      );

  const sections = await pool.query(
    `SELECT chapter_no AS "chapterNo", COALESCE(title_override, title) AS title
     FROM document_sections WHERE project_document_id = $1
     ORDER BY chapter_sort_key(chapter_no)`,
    [version.projectDocumentId]
  );

  if (opts.diagrams ?? true) await fillMissingDiagramSvgs(snapshot.rows);

  return {
    version,
    history,
    signers,
    conceptImageUrl: conceptDiagram.rows[0]?.payload?.assetUrl as string | undefined,
    snapshot: snapshot.rows,
    sections: sections.rows,
  };
}
