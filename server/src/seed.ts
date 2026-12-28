import bcrypt from "bcryptjs";
import { pool } from "./db";
import formatSections from "./seed-data/format-sections.json";
import formatSections2022 from "./seed-data/format-sections-2022.json";
import { ALL_DOC_TYPES, MANUAL_2022, MANUAL_2024 } from "./services/manualVersions";
import sectionRules from "./seed-data/section-rules.json";
import sectionLocks from "./seed-data/section-locks.json";
import { withTransaction } from "./http";
import { upgradeChangedTemplates } from "./services/templateUpgrade";
import { restoreStandardSections } from "./services/sectionStructure";
import { errField, log, setLogFormat } from "./logger";

// 사람이 읽는 명령줄 도구라 JSON이 아니라 글로 찍는다.
setLogFormat("text");

type SampleBlockSeed =
  | { type: "text"; markdown: string }
  | { type: "table"; caption?: string; columns: string[]; rows: string[][] }
  | { type: "diagram"; mermaidSource: string };

interface SectionSeed {
  chapterNo: string;
  title: string;
  guidance: string | null;
  sample?: SampleBlockSeed[];
}
interface DocTypeSeed {
  code: string;
  sections: SectionSeed[];
}

interface Seed2022Section extends SectionSeed {
  /** 원본 2024 절(규칙·내용 제한을 그대로 따른다). 없으면 2022 전용 절 */
  source?: { doc: string; chapterNo: string } | null;
  /** 2022 전용 절의 내용 제한 */
  lock?: string;
}

/** 한 규정의 절 템플릿을 넣는다(같은 규정·문서·장절번호면 고친다). 넣은 절 수를 돌려준다. */
async function seedTemplates(manualVersion: string, data: DocTypeSeed[]): Promise<number> {
  let totalSections = 0;
  for (const doc of data) {
    const idByChapter = new Map<string, string>();
    let orderIndex = 0;
    for (const section of doc.sections) {
      const parent = parentChapterNo(section.chapterNo);
      const parentId = parent ? idByChapter.get(parent) ?? null : null;
      const { rows } = await pool.query(
        `INSERT INTO section_templates
           (manual_version, document_type_code, parent_section_id, chapter_no, title, order_index, is_common_boilerplate, default_block_type, guidance, sample_content)
         VALUES ($9,$1,$2,$3,$4,$5,$6,'TEXT',$7,$8)
         ON CONFLICT (manual_version, document_type_code, chapter_no)
         DO UPDATE SET title = EXCLUDED.title, guidance = EXCLUDED.guidance, sample_content = EXCLUDED.sample_content,
                        parent_section_id = EXCLUDED.parent_section_id, order_index = EXCLUDED.order_index
         RETURNING id`,
        [
          doc.code,
          parentId,
          section.chapterNo,
          section.title,
          orderIndex++,
          section.chapterNo === "1" || section.chapterNo === "1.1" || section.chapterNo === "1.2",
          section.guidance,
          // pg는 최상위 JS 배열을 Postgres 배열 리터럴로 직렬화하므로(jsonb로 취급되지 않음) 직접 JSON 문자열로 넘긴다.
          section.sample ? JSON.stringify(section.sample) : null,
          manualVersion,
        ]
      );
      idByChapter.set(section.chapterNo, rows[0].id);
      totalSections++;
    }
  }
  return totalSections;
}

function parentChapterNo(chapterNo: string): string | null {
  const idx = chapterNo.lastIndexOf(".");
  if (idx === -1) return null;
  return chapterNo.slice(0, idx);
}

async function main() {
  const org = await pool.query(
    `INSERT INTO organizations (name, org_type) VALUES ('방위사업청 개발팀', 'DAPA')
     ON CONFLICT DO NOTHING RETURNING id`
  );
  let orgId = org.rows[0]?.id;
  if (!orgId) {
    orgId = (await pool.query(`SELECT id FROM organizations WHERE name = '방위사업청 개발팀'`)).rows[0].id;
  }

  const passwordHash = await bcrypt.hash("dev1234", 10);
  await pool.query(
    `INSERT INTO users (org_id, name, email, password_hash, role)
     VALUES ($1, '개발용 관리자', 'dev@autodocsgen.local', $2, 'ADMIN')
     ON CONFLICT (email) DO NOTHING`,
    [orgId, passwordHash]
  );
  log.info("Seed user: dev@autodocsgen.local / dev1234");

  // mergeable_into는 대상 문서가 먼저 있어야 하므로, 참조 없는 것부터 두 패스로 넣는다.
  // 문서 종류는 모든 규정의 코드를 넣는다(외래 키용). 규정별 이름·필수 규격화 여부·기본 선택은 services/manualVersions.ts가 정한다
  // (이 표의 값은 2024-6호 기준이고 2022-6호에만 있는 STP·STR은 2022 값).
  for (const meta of ALL_DOC_TYPES) {
    const code = meta.code;
    await pool.query(
      `INSERT INTO document_type_templates (code, name_kr, name_en, default_target, standardization_required, mergeable_into, display_order)
       VALUES ($1,$2,$3,$4,$5,NULL,$6)
       ON CONFLICT (code) DO UPDATE SET name_kr = EXCLUDED.name_kr, name_en = EXCLUDED.name_en,
         default_target = EXCLUDED.default_target, standardization_required = EXCLUDED.standardization_required,
         display_order = EXCLUDED.display_order`,
      [code, meta.nameKr, meta.nameEn, meta.defaultTarget, meta.standardizationRequired, meta.displayOrder]
    );
  }
  for (const meta of ALL_DOC_TYPES) {
    if (meta.mergeableInto) {
      await pool.query(`UPDATE document_type_templates SET mergeable_into = $1 WHERE code = $2`, [meta.mergeableInto, meta.code]);
    }
  }
  log.info(`Seed document_type_templates: ${ALL_DOC_TYPES.length}종`);

  const sections2024 = await seedTemplates(MANUAL_2024, formatSections as DocTypeSeed[]);
  const sections2022 = await seedTemplates(MANUAL_2022, formatSections2022 as DocTypeSeed[]);
  log.info(`Seed section_templates: 2024-6호 ${sections2024}개 절, 2022-6호 ${sections2022}개 절`);


  // 절 단위 작성 규칙(필수/조건부/생략 가능, 해당없음·첨삭 허용). 규칙 파일에 없는 절은 기본값(REQUIRED)이므로 먼저 모두 초기화한 뒤 적용한다.
  await pool.query(
    `UPDATE section_templates SET requirement_level = 'REQUIRED', na_allowed = $1, content_flexible = $1, rule_note = NULL`,
    [false]
  );
  let ruleCount = 0;
  for (const r of sectionRules.sections as {
    doc: string;
    chapterNo: string;
    level?: string;
    naAllowed?: boolean;
    contentFlexible?: boolean;
    ruleNote?: string;
  }[]) {
    await pool.query(
      `UPDATE section_templates SET requirement_level = $1, na_allowed = $2, content_flexible = $3, rule_note = $4
       WHERE manual_version = $7 AND document_type_code = $5 AND chapter_no = $6`,
      [r.level ?? "REQUIRED", !!r.naAllowed, !!r.contentFlexible, r.ruleNote ?? null, r.doc, r.chapterNo, MANUAL_2024]
    );
    ruleCount++;
  }
  log.info(`Seed section rules: ${ruleCount}개 절`);

  // 절별 내용 제한(구분용 삽입 금지·표준 문안/고정 형식). 파일에 없는 절은 NONE(자유).
  await pool.query(`UPDATE section_templates SET content_lock = 'NONE'`);
  for (const l of sectionLocks.sections as { doc: string; chapterNo: string; lock: string }[]) {
    await pool.query(`UPDATE section_templates SET content_lock = $1 WHERE manual_version = $4 AND document_type_code = $2 AND chapter_no = $3`, [l.lock, l.doc, l.chapterNo, MANUAL_2024]);
  }
  log.info(`Seed content locks: ${sectionLocks.sections.length}개 절`);

  // 2022-6호 서식: 2024 절에서 옮긴 절은 원본 절의 작성 규칙·내용 제한을 그대로 따르고, 2022 전용 절은 서식 데이터의 제한(없으면 자유)을 쓴다.
  let copied = 0;
  for (const doc of formatSections2022 as { code: string; sections: Seed2022Section[] }[]) {
    for (const section of doc.sections) {
      if (section.source) {
        await pool.query(
          `UPDATE section_templates SET (requirement_level, na_allowed, content_flexible, rule_note, content_lock) =
             (SELECT src.requirement_level, src.na_allowed, src.content_flexible, src.rule_note, src.content_lock FROM section_templates src
              WHERE src.manual_version = $1 AND src.document_type_code = $2 AND src.chapter_no = $3)
           WHERE manual_version = $4 AND document_type_code = $5 AND chapter_no = $6
             AND EXISTS (SELECT 1 FROM section_templates src WHERE src.manual_version = $1 AND src.document_type_code = $2 AND src.chapter_no = $3)`,
          [MANUAL_2024, section.source.doc, section.source.chapterNo, MANUAL_2022, doc.code, section.chapterNo]
        );
        copied++;
        // 원본과 다르게 정한 제한(2024 구분용 절이 2022에서 하위 절 없이 남은 경우 등)
        if (section.lock) await pool.query(`UPDATE section_templates SET content_lock = $1 WHERE manual_version = $2 AND document_type_code = $3 AND chapter_no = $4`, [section.lock, MANUAL_2022, doc.code, section.chapterNo]);
      } else if (section.lock) {
        await pool.query(`UPDATE section_templates SET content_lock = $1 WHERE manual_version = $2 AND document_type_code = $3 AND chapter_no = $4`, [section.lock, MANUAL_2022, doc.code, section.chapterNo]);
      }
    }
  }
  log.info(`Seed 2022-6호 규칙: ${copied}개 절(2024 절에서 옮김)`);

  // 목차를 고친 문서의 기존 절 정리(services/templateUpgrade.ts)
  const chapters = (version: string, code: string) => ((version === MANUAL_2022 ? formatSections2022 : formatSections) as DocTypeSeed[]).find((d) => d.code === code)?.sections.map((s) => s.chapterNo) ?? [];
  const upgraded = await withTransaction((client) => upgradeChangedTemplates(client, chapters));
  if (upgraded.rebuilt + upgraded.detachedDocs + upgraded.addedSections > 0) {
    log.info(`목차를 고친 문서: 새 목차로 다시 만듦 ${upgraded.rebuilt}, 내용이 있어 그대로 둠(맞지 않는 절은 직접 추가한 절로) ${upgraded.detachedDocs}, 더한 절 ${upgraded.addedSections}`);
  }

  // 표준 목차의 장절번호·제목은 고정이다: 사람이 바꿔 둔 것을 서식대로 되돌린다(services/sectionStructure.ts).
  const restored = await withTransaction((client) => restoreStandardSections(client));
  if (restored.restored + restored.skipped.length > 0) {
    log.info(`표준 목차의 번호·제목을 서식대로 되돌림 ${restored.restored}, 그대로 둠 ${restored.skipped.length}`, { skipped: restored.skipped });
  }

  log.info("Seed complete.");
  await pool.end();
}

main().catch((err) => {
  log.error("실패", errField(err));
  process.exit(1);
});
