import { pool } from "../db";
import { GeneratedDoc, GeneratorDef, Queryable, upsertGeneratedBlock, versionOfDoc } from "./generatedBlocks";
import { allDocsFor, canonicalDocOf, chapterIn } from "./manualVersions";
import { hardwareGenerators } from "./hardwareDiagrams";
import { idRuleGenerators } from "./idRuleTables";
import { installedSoftwareGenerators } from "./installedSoftware";
import { scheduleGenerators } from "./scheduleDiagrams";
import { structureGenerators } from "./structureDiagrams";
import { tableGenerators } from "./tableDiagrams";
import { syncUnitSections } from "./unitSections";
import { regenerateRequirementBlock } from "./requirementDocs";

// 등록된 모든 자동 생성 규칙과 그것을 실행하는 진입점.
//  - 문서를 만들 때: 그 문서 종류의 규칙 전부
//  - 장비/CSC/CSU가 바뀔 때: trigger=structure 규칙
//  - 원천 표를 저장할 때: 그 표를 근거로 하는 trigger=table 규칙
//  - 사용자가 "다시 생성"을 누를 때: 그 블록의 kind 규칙(force)
export const GENERATORS: GeneratorDef[] = [...structureGenerators, ...hardwareGenerators, ...tableGenerators, ...scheduleGenerators, ...idRuleGenerators, ...installedSoftwareGenerators];

/** 문서에 규칙을 실행한다. 규칙 하나가 실패해도 다른 규칙과 호출한 요청은 계속한다(개별 실패는 로그만 남김). */
export async function runGenerators(
  db: Queryable,
  doc: GeneratedDoc,
  opts: { trigger?: GeneratorDef["trigger"]; kinds?: string[]; sourceChapterNo?: string; force?: boolean; blockId?: string } = {}
): Promise<number> {
  let written = 0;
  const version = await versionOfDoc(db, doc);
  const canonical = canonicalDocOf(version, doc.documentTypeCode);
  for (const def of GENERATORS) {
    if (def.docType !== canonical) continue;
    if (opts.trigger && def.trigger !== opts.trigger) continue;
    if (opts.kinds && !opts.kinds.includes(def.kind)) continue;
    // 원천 표의 절은 이 문서의 번호로 비교한다(2022-6호 서식은 번호가 다르다).
    if (opts.sourceChapterNo && (!def.sourceChapterNo || chapterIn(version, doc.documentTypeCode, def.docType, def.sourceChapterNo) !== opts.sourceChapterNo)) continue;
    try {
      if (await upsertGeneratedBlock(db, doc, def, { force: opts.force, blockId: opts.blockId })) written += 1;
    } catch (err) {
      console.warn(`[generated] ${doc.documentTypeCode} ${def.chapterNo} (${def.kind}) 실패:`, err instanceof Error ? err.message : err);
      if (opts.force) throw err;
    }
  }
  return written;
}

const DOC_COLUMNS = `pd.id, pd.project_id AS "projectId", pd.document_type_code AS "documentTypeCode", pd.device_id AS "deviceId"`;

/** 장비/CSC/CSU 구성이 바뀌었을 때 프로젝트 문서의 구성 기반 자동 생성물을 갱신한다. 실패해도 호출한 요청은 막지 않는다. */
export async function refreshStructureBlocks(projectId: string): Promise<void> {
  try {
    const docTypes = allDocsFor([...new Set(GENERATORS.filter((g) => g.trigger === "structure").map((g) => g.docType))]);
    const docs = (
      await pool.query(
        `SELECT ${DOC_COLUMNS} FROM project_documents pd
         WHERE pd.project_id = $1 AND pd.status <> 'TAILORED_OUT' AND pd.document_type_code IN (${docTypes.map((_, i) => `$${i + 2}`).join(",")})`,
        [projectId, ...docTypes]
      )
    ).rows as GeneratedDoc[];
    for (const doc of docs) {
      // SDD는 CSC/CSU마다 반복되는 절(3.2.2.x, 4.1.x)을 먼저 구성에 맞춘다.
      await syncUnitSections(pool, doc).catch((err) => console.warn("[unitSections] 절 동기화 실패:", err instanceof Error ? err.message : err));
      await runGenerators(pool, doc, { trigger: "structure" });
    }
    await refreshIdRuleBlocks(projectId); // CSCI 목록·약어가 식별자 형식 표에 들어간다
    await refreshSoftwareBlocks(projectId); // 디바이스 이름·식별자와 삭제가 탑재 SW 표(SPS 2.x·SCS 4장)에 들어간다
  } catch (err) {
    console.warn("[generated] 구성 기반 자동 생성물 갱신 실패:", err instanceof Error ? err.message : err);
  }
}

/** 식별자 규칙·CSCI 약어가 바뀌었을 때 SRS·SDD·STD의 식별자 형식 표를 갱신한다. 실패해도 호출한 요청은 막지 않는다. */
export async function refreshIdRuleBlocks(projectId: string): Promise<void> {
  try {
    const docs = (
      await pool.query(`SELECT ${DOC_COLUMNS} FROM project_documents pd WHERE pd.project_id = $1 AND pd.status <> 'TAILORED_OUT' AND pd.document_type_code IN ('SRS','SDD','STD','STP','STR')`, [projectId])
    ).rows as GeneratedDoc[];
    for (const doc of docs) await runGenerators(pool, doc, { trigger: "idrules" });
  } catch (err) {
    console.warn("[generated] 식별자 규칙 표 갱신 실패:", err instanceof Error ? err.message : err);
  }
}

/** 외부 라이브러리·파일 목록이 바뀌었을 때 SPS·SCS의 탑재 SW 표를 갱신한다. 실패해도 호출한 요청은 막지 않는다. */
export async function refreshSoftwareBlocks(projectId: string): Promise<void> {
  try {
    const docs = (
      await pool.query(`SELECT ${DOC_COLUMNS} FROM project_documents pd WHERE pd.project_id = $1 AND pd.status <> 'TAILORED_OUT' AND pd.document_type_code IN ('SPS','SCS')`, [projectId])
    ).rows as GeneratedDoc[];
    for (const doc of docs) await runGenerators(pool, doc, { trigger: "software" });
  } catch (err) {
    console.warn("[generated] 탑재 SW 표 갱신 실패:", err instanceof Error ? err.message : err);
  }
}

/** 프로젝트 일정이 바뀌었을 때 SDP의 일정 도식·표를 갱신한다. 실패해도 호출한 요청은 막지 않는다. */
export async function refreshScheduleBlocks(projectId: string): Promise<void> {
  try {
    const docs = (
      await pool.query(`SELECT ${DOC_COLUMNS} FROM project_documents pd WHERE pd.project_id = $1 AND pd.status <> 'TAILORED_OUT' AND pd.document_type_code = 'SDP'`, [projectId])
    ).rows as GeneratedDoc[];
    for (const doc of docs) await runGenerators(pool, doc, { trigger: "schedule" });
  } catch (err) {
    console.warn("[generated] 일정 기반 자동 생성물 갱신 실패:", err instanceof Error ? err.message : err);
  }
}

/** 표 블록이 저장되었을 때, 그 표를 원천으로 하는 도식이 있으면 갱신한다. 실패해도 저장은 막지 않는다. */
export async function refreshFromTable(blockId: string): Promise<void> {
  try {
    const row = (
      await pool.query(
        `SELECT ${DOC_COLUMNS}, ds.chapter_no AS "chapterNo"
         FROM section_block_bindings sbb
         JOIN document_sections ds ON ds.id = sbb.section_id
         JOIN project_documents pd ON pd.id = ds.project_document_id
         WHERE sbb.block_id = $1 AND pd.status <> 'TAILORED_OUT' LIMIT 1`,
        [blockId]
      )
    ).rows[0] as (GeneratedDoc & { chapterNo: string }) | undefined;
    if (!row) return;
    const version = await versionOfDoc(pool, row);
    const canonical = canonicalDocOf(version, row.documentTypeCode);
    if (!GENERATORS.some((g) => g.docType === canonical && g.sourceChapterNo && chapterIn(version, row.documentTypeCode, g.docType, g.sourceChapterNo) === row.chapterNo)) return;
    await runGenerators(pool, row, { trigger: "table", sourceChapterNo: row.chapterNo });
  } catch (err) {
    console.warn("[generated] 표 기반 자동 생성물 갱신 실패:", err instanceof Error ? err.message : err);
  }
}

/** 이 블록이 (어느 리비전에서든) 자동 생성된 적이 있으면 그 kind와 문서 정보를 돌려준다. */
export async function findGeneratedContext(blockId: string): Promise<{ doc: GeneratedDoc; kind: string } | null> {
  const revs = (await pool.query(`SELECT payload FROM content_block_revisions WHERE block_id = $1 ORDER BY revision_no DESC`, [blockId])).rows;
  const kind = revs.map((r) => r.payload?.generator?.kind as string | undefined).find(Boolean);
  if (!kind) return null;
  const doc = (
    await pool.query(
      `SELECT ${DOC_COLUMNS} FROM section_block_bindings sbb
       JOIN document_sections ds ON ds.id = sbb.section_id
       JOIN project_documents pd ON pd.id = ds.project_document_id
       WHERE sbb.block_id = $1 LIMIT 1`,
      [blockId]
    )
  ).rows[0] as GeneratedDoc | undefined;
  return doc ? { doc, kind } : null;
}

/** 사용자가 "다시 생성"을 누른 블록을 원천 데이터에서 다시 만든다. 만들 수 있었으면 true. */
export async function regenerateBlock(blockId: string): Promise<boolean | "not-generated"> {
  const ctx = await findGeneratedContext(blockId);
  if (!ctx) return "not-generated";
  const fromRequirements = await regenerateRequirementBlock(pool, ctx.doc, ctx.kind, blockId); // 요구사항 자료에서 만든 표(services/requirementDocs.ts)
  if (fromRequirements !== null) return fromRequirements;
  return (await runGenerators(pool, ctx.doc, { kinds: [ctx.kind], force: true, blockId })) > 0;
}
