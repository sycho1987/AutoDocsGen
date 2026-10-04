import { pool } from "../db";
import { renderMermaid } from "../services/diagramRender";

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
  signedDate: string | null;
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

/** 문서 버전 하나를 그리는 데 필요한 DB 조회 결과 전체. */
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
        console.warn(`[render] ${row.chapterNo} 다이어그램 렌더링 실패:`, err instanceof Error ? err.message : err);
      }
    }
  }
}

export async function loadVersionData(versionId: string): Promise<VersionData | null> {
  const versionResult = await pool.query(
    `SELECT dv.id, dv.project_document_id AS "projectDocumentId", dv.version_no AS "versionNo",
            dv.change_summary AS "changeSummary", dv.revision_date AS "revisionDate", dv.related_basis AS "relatedBasis",
            pd.project_id AS "projectId", pd.document_type_code AS "documentTypeCode",
            dtt.name_kr AS "nameKr", dtt.name_en AS "nameEn",
            p.name AS "projectName", p.model_no AS "modelNo", p.managing_org AS "managingOrg",
            d.name AS "deviceName"
     FROM document_versions dv
     JOIN project_documents pd ON pd.id = dv.project_document_id
     JOIN document_type_templates dtt ON dtt.code = pd.document_type_code
     JOIN projects p ON p.id = pd.project_id
     LEFT JOIN devices d ON d.id = pd.device_id
     WHERE dv.id = $1`,
    [versionId]
  );
  const version = versionResult.rows[0] as VersionMeta | undefined;
  if (!version) return null;

  const history = await pool.query(
    `SELECT id, version_no AS "versionNo", revision_date AS "revisionDate", change_summary AS "changeSummary",
            related_basis AS "relatedBasis"
     FROM document_versions WHERE project_document_id = $1 ORDER BY created_at ASC`,
    [version.projectDocumentId]
  );

  const signers = await pool.query(
    `SELECT role, org, dept, title, name, signed_date AS "signedDate"
     FROM document_version_signers WHERE document_version_id = $1
     ORDER BY role, order_index, created_at`,
    [versionId]
  );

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

  const snapshot = await pool.query(
    `SELECT ds.chapter_no AS "chapterNo", COALESCE(ds.title_override, ds.title) AS "sectionTitle", cbr.payload
     FROM document_version_snapshots dvs
     JOIN document_sections ds ON ds.id = dvs.section_id
     JOIN content_block_revisions cbr ON cbr.id = dvs.block_revision_id
     WHERE dvs.document_version_id = $1
     ORDER BY chapter_sort_key(ds.chapter_no), dvs.order_index`,
    [versionId]
  );

  const sections = await pool.query(
    `SELECT chapter_no AS "chapterNo", COALESCE(title_override, title) AS title
     FROM document_sections WHERE project_document_id = $1
     ORDER BY chapter_sort_key(chapter_no)`,
    [version.projectDocumentId]
  );

  await fillMissingDiagramSvgs(snapshot.rows);

  return {
    version,
    history: history.rows,
    signers: signers.rows,
    conceptImageUrl: conceptDiagram.rows[0]?.payload?.assetUrl as string | undefined,
    snapshot: snapshot.rows,
    sections: sections.rows,
  };
}
