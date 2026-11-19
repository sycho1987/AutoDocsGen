import bcrypt from "bcryptjs";
import { pool } from "./db";
import formatSections from "./seed-data/format-sections.json";
import sectionRules from "./seed-data/section-rules.json";
import sectionLocks from "./seed-data/section-locks.json";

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

// displayOrder는 별첨1-2 "5. 기술문서 목록"에 정리된 서식 번호(서식-1~24) 순서를 그대로 따른다
// (서식-2 SDP, 서식-4 SRS, 서식-6 SDD, 서식-7 IDD, 서식-8 DBDD, 서식-9 STD, 서식-14 SVD, 서식-15 SPS, 서식-16 SIP, 서식-18 SIG, 서식-19 SCS).
// defaultTarget 기본값의 출처: reference/guide/무기체계 소프트웨어 개발 및 관리 매뉴얼 개정안(본문) 제1장,
// "세부 프로세스 및 산출물" 표(매뉴얼 쪽수 7~9)의 "필수 규격화 대상" 컬럼(○ 표시 문서: SRS·SDD·IDD·DBDD·STD·SPS·SIP·SIG).
// standardizationRequired(필수 규격화 대상)는 같은 표의 ○ 표시(SRS·SDD·IDD·DBDD·STD·SPS·SIP·SIG)이며 매뉴얼 5. 테일러링 지침에 따라
// 테일러링으로 제외할 수 없다(IDD·DBDD는 SDD에, SIG는 SPS에 포함하는 경우만 별도 작성 생략 가능). SCS는 부록5 점검표에서 규격화 대상 예시로
// 나오지만 이 표에서는 ○가 아니어서 false로 두었다 — 사업관리부서 확인 필요.
// 다만 실제로는 사업/연구개발 과제 성격에 따라 작성 대상 문서가 달라지므로, 이 값은 프로젝트 생성 시
// 체크박스의 "기본 선택값"으로만 쓰고 강제하지 않는다(모든 문서 선택/해제 가능).
const DOC_TYPE_META: Record<
  string,
  { nameKr: string; nameEn: string; defaultTarget: boolean; standardizationRequired: boolean; mergeableInto: string | null; displayOrder: number }
> = {
  SDP: { nameKr: "소프트웨어개발계획서", nameEn: "Software Development Plan", defaultTarget: true, standardizationRequired: false, mergeableInto: null, displayOrder: 2 },
  SRS: { nameKr: "소프트웨어요구사항명세서", nameEn: "Software Requirement Specification", defaultTarget: true, standardizationRequired: true, mergeableInto: null, displayOrder: 4 },
  SDD: { nameKr: "소프트웨어설계기술서", nameEn: "Software Design Description", defaultTarget: true, standardizationRequired: true, mergeableInto: null, displayOrder: 6 },
  IDD: { nameKr: "인터페이스설계기술서", nameEn: "Interface Design Description", defaultTarget: true, standardizationRequired: true, mergeableInto: "SDD", displayOrder: 7 },
  DBDD: { nameKr: "데이터베이스설계기술서", nameEn: "Data Base Design Description", defaultTarget: true, standardizationRequired: true, mergeableInto: "SDD", displayOrder: 8 },
  STD: { nameKr: "소프트웨어통합시험서", nameEn: "Software Test Document", defaultTarget: true, standardizationRequired: true, mergeableInto: null, displayOrder: 9 },
  SVD: { nameKr: "소프트웨어버전기술서", nameEn: "Software Version Description", defaultTarget: false, standardizationRequired: false, mergeableInto: "SPS", displayOrder: 14 },
  SPS: { nameKr: "소프트웨어산출물명세서", nameEn: "Software Product Specification", defaultTarget: true, standardizationRequired: true, mergeableInto: null, displayOrder: 15 },
  SIP: { nameKr: "소프트웨어설치계획서", nameEn: "Software Installation Plan", defaultTarget: true, standardizationRequired: true, mergeableInto: null, displayOrder: 16 },
  SIG: { nameKr: "소프트웨어설치절차서", nameEn: "Software Installation Guide", defaultTarget: true, standardizationRequired: true, mergeableInto: "SPS", displayOrder: 18 },
  // 내장형 소프트웨어에만 해당(계약요구 자료목록 기준). 다른 문서에 병합되지 않는 독립 문서.
  SCS: { nameKr: "소프트웨어목록명세서", nameEn: "Software Catalog Specification", defaultTarget: false, standardizationRequired: false, mergeableInto: null, displayOrder: 19 },
  // 별첨1-2 "5. 기술문서 목록"에 있으나 개별 서식(별첨1-3~1-17)이 없는 문서 11종. 표준 목차(6. 기술문서 표준서식)에서 절 구조만 만들었다
  // (server/scripts/build_standard_toc.py, docs/rules/standard-toc-review.md). 필수 규격화 대상이 아니므로 기본 선택·필수는 아니며,
  // 사업에 따라 작성 대상으로 고른다. SSRS·SSDD·ICD는 체계 수준 문서, SCOM·COM·CPM은 운영·프로그래밍 매뉴얼이다.
  SSRS: { nameKr: "체계요구사항명세서", nameEn: "System/Subsystem Requirements Specification", defaultTarget: false, standardizationRequired: false, mergeableInto: null, displayOrder: 1 },
  SSDD: { nameKr: "체계설계기술서", nameEn: "System/Subsystem Design Description", defaultTarget: false, standardizationRequired: false, mergeableInto: null, displayOrder: 3 },
  ICD: { nameKr: "인터페이스통제문서", nameEn: "Interface Control Document", defaultTarget: false, standardizationRequired: false, mergeableInto: null, displayOrder: 5 },
  SUM: { nameKr: "사용자지침서", nameEn: "Software User Manual", defaultTarget: false, standardizationRequired: false, mergeableInto: null, displayOrder: 12 },
  SCOM: { nameKr: "체계운영자지침서", nameEn: "System Computer Operator Manual", defaultTarget: false, standardizationRequired: false, mergeableInto: null, displayOrder: 13 },
  STrP: { nameKr: "소프트웨어전이계획서", nameEn: "Software Transition Plan", defaultTarget: false, standardizationRequired: false, mergeableInto: null, displayOrder: 17 },
  OTESP: { nameKr: "운용시험평가지원계획서", nameEn: "Operational Test and Evaluation Support Plan", defaultTarget: false, standardizationRequired: false, mergeableInto: null, displayOrder: 20 },
  OTESR: { nameKr: "운용시험평가지원결과서", nameEn: "Operational Test and Evaluation Support Result", defaultTarget: false, standardizationRequired: false, mergeableInto: null, displayOrder: 21 },
  SIR: { nameKr: "소프트웨어설치결과서", nameEn: "Software Installation Result", defaultTarget: false, standardizationRequired: false, mergeableInto: null, displayOrder: 22 },
  // 신규개발·특수목적용 컴퓨터 또는 상업용 매뉴얼이 없을 경우에만 작성(서식 안내)
  COM: { nameKr: "컴퓨터운영매뉴얼", nameEn: "Computer Operation Manual", defaultTarget: false, standardizationRequired: false, mergeableInto: null, displayOrder: 23 },
  CPM: { nameKr: "컴퓨터프로그래밍매뉴얼", nameEn: "Computer Programming Manual", defaultTarget: false, standardizationRequired: false, mergeableInto: null, displayOrder: 24 },
};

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
  console.log("Seed user: dev@autodocsgen.local / dev1234");

  // mergeable_into는 대상 문서가 먼저 있어야 하므로, 참조 없는 것부터 두 패스로 넣는다.
  for (const [code, meta] of Object.entries(DOC_TYPE_META)) {
    await pool.query(
      `INSERT INTO document_type_templates (code, name_kr, name_en, default_target, standardization_required, mergeable_into, display_order)
       VALUES ($1,$2,$3,$4,$5,NULL,$6)
       ON CONFLICT (code) DO UPDATE SET name_kr = EXCLUDED.name_kr, name_en = EXCLUDED.name_en,
         default_target = EXCLUDED.default_target, standardization_required = EXCLUDED.standardization_required,
         display_order = EXCLUDED.display_order`,
      [code, meta.nameKr, meta.nameEn, meta.defaultTarget, meta.standardizationRequired, meta.displayOrder]
    );
  }
  for (const [code, meta] of Object.entries(DOC_TYPE_META)) {
    if (meta.mergeableInto) {
      await pool.query(`UPDATE document_type_templates SET mergeable_into = $1 WHERE code = $2`, [meta.mergeableInto, code]);
    }
  }
  console.log(`Seed document_type_templates: ${Object.keys(DOC_TYPE_META).length}종`);

  const data = formatSections as DocTypeSeed[];
  let totalSections = 0;
  for (const doc of data) {
    const idByChapter = new Map<string, string>();
    let orderIndex = 0;
    for (const section of doc.sections) {
      const parent = parentChapterNo(section.chapterNo);
      const parentId = parent ? idByChapter.get(parent) ?? null : null;
      const { rows } = await pool.query(
        `INSERT INTO section_templates
           (document_type_code, parent_section_id, chapter_no, title, order_index, is_common_boilerplate, default_block_type, guidance, sample_content)
         VALUES ($1,$2,$3,$4,$5,$6,'TEXT',$7,$8)
         ON CONFLICT (document_type_code, chapter_no)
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
        ]
      );
      idByChapter.set(section.chapterNo, rows[0].id);
      totalSections++;
    }
  }
  console.log(`Seed section_templates: ${data.length}개 문서종류, 총 ${totalSections}개 절`);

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
       WHERE document_type_code = $5 AND chapter_no = $6`,
      [r.level ?? "REQUIRED", !!r.naAllowed, !!r.contentFlexible, r.ruleNote ?? null, r.doc, r.chapterNo]
    );
    ruleCount++;
  }
  console.log(`Seed section rules: ${ruleCount}개 절`);

  // 절별 내용 제한(구분용 삽입 금지·표준 문안/고정 형식). 파일에 없는 절은 NONE(자유).
  await pool.query(`UPDATE section_templates SET content_lock = 'NONE'`);
  for (const l of sectionLocks.sections as { doc: string; chapterNo: string; lock: string }[]) {
    await pool.query(`UPDATE section_templates SET content_lock = $1 WHERE document_type_code = $2 AND chapter_no = $3`, [l.lock, l.doc, l.chapterNo]);
  }
  console.log(`Seed content locks: ${sectionLocks.sections.length}개 절`);

  console.log("Seed complete.");
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
