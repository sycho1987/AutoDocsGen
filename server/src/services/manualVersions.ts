import { QueryableClient } from "../db";
import map2022 from "../seed-data/manual-2022-map.json";

// 적용 규정: 「무기체계 소프트웨어 개발 및 관리 매뉴얼」의 판(projects.manual_version). 프로젝트를 만들 때 정하고 바꾸지 않는다.
//  - 2024-6호(2024.12.26.): 기본. 서식 데이터 seed-data/format-sections.json
//  - 2022-6호(2022.12.2.): 시험 문서가 계획서(STP)·절차서(STD)·결과서(STR) 3종, SDP가 필수 규격화 대상, 모든 문서에 1.2 체계개요·2장 관련문서.
//    서식 데이터 seed-data/format-sections-2022.json(scripts/build_manual_2022.py가 2024 서식에서 변환 규칙으로 만든다)
// 자동 생성(표·도식·절)은 2024 서식의 (문서 종류, 장절번호)로 규칙을 적어 두고, 2022 프로젝트에서는 chapterIn()으로 2022 서식의 장절번호로 바꾼다.

type Queryable = Pick<QueryableClient, "query">;

export const MANUAL_2024 = "2024-12-26";
export const MANUAL_2022 = "2022-12-02";
export const MANUAL_VERSION_CODES = [MANUAL_2024, MANUAL_2022] as const;
export type ManualVersion = (typeof MANUAL_VERSION_CODES)[number];
export const DEFAULT_MANUAL_VERSION: ManualVersion = MANUAL_2024;

export const MANUAL_VERSIONS: { code: ManualVersion; name: string; description: string }[] = [
  { code: MANUAL_2024, name: "2024-6호(2024.12.26.)", description: "소프트웨어통합시험서(STD) 1종, SDP는 필수 규격화 대상 아님" },
  { code: MANUAL_2022, name: "2022-6호(2022.12.2.)", description: "시험계획서(STP)·시험절차서(STD)·시험결과서(STR) 3종, SDP도 필수 규격화 대상" },
];

export const isManualVersion = (v: unknown): v is ManualVersion => MANUAL_VERSION_CODES.includes(v as ManualVersion);
/** 저장된 값이 알 수 없는 값이면 기본(2024)으로 본다. */
export const asManualVersion = (v: unknown): ManualVersion => (isManualVersion(v) ? v : DEFAULT_MANUAL_VERSION);

export interface DocTypeMeta {
  code: string;
  nameKr: string;
  nameEn: string;
  /** 프로젝트를 만들 때 기본으로 고르는 문서(강제 아님) */
  defaultTarget: boolean;
  /** 매뉴얼 1장 "세부 프로세스 및 산출물" 표의 필수 규격화 대상(○) — 규정상 표시이고 작성 여부는 사용자가 정한다(빼거나 포함할 때 사유) */
  standardizationRequired: boolean;
  mergeableInto: string | null;
  /** 별첨1-2 "5. 기술문서 목록"의 서식 번호 순서 */
  displayOrder: number;
}

const meta = (code: string, nameKr: string, nameEn: string, defaultTarget: boolean, standardizationRequired: boolean, mergeableInto: string | null, displayOrder: number): DocTypeMeta => ({
  code, nameKr, nameEn, defaultTarget, standardizationRequired, mergeableInto, displayOrder,
});

// 2024-6호. displayOrder는 별첨1-2 "5. 기술문서 목록"의 서식 번호(서식-1~24, 서식-10·11은 <삭제>).
// standardizationRequired는 개정안(본문) 제1장 "세부 프로세스 및 산출물" 표의 ○ 표시: SRS·SDD·IDD·DBDD·STD·SVD·SPS·SIG·SCS(SIP는 ○ 아님).
// 규정상 표시이고 작성 여부는 사용자가 정한다(2026-12-03 사용자 결정): 빼거나 다른 문서에 포함할 때 사유를 남긴다(services/tailoring.ts).
// IDD·DBDD는 SDD에, SVD·SIG는 SPS에 포함할 수 있다. defaultTarget은 프로젝트를 만들 때의 기본 선택값이다.
// 별첨1-2 목록에 있으나 개별 서식이 없는 11종(SSRS 등)은 표준 목차에서 절을 만들었고(scripts/build_standard_toc.py) 기본 선택이 아니다.
const DOC_TYPES_2024: DocTypeMeta[] = [
  meta("SSRS", "체계요구사항명세서", "System/Subsystem Requirements Specification", false, false, null, 1),
  meta("SDP", "소프트웨어개발계획서", "Software Development Plan", true, false, null, 2),
  meta("SSDD", "체계설계기술서", "System/Subsystem Design Description", false, false, null, 3),
  meta("SRS", "소프트웨어요구사항명세서", "Software Requirement Specification", true, true, null, 4),
  meta("ICD", "인터페이스통제문서", "Interface Control Document", false, false, null, 5),
  meta("SDD", "소프트웨어설계기술서", "Software Design Description", true, true, null, 6),
  meta("IDD", "인터페이스설계기술서", "Interface Design Description", true, true, "SDD", 7),
  meta("DBDD", "데이터베이스설계기술서", "Data Base Design Description", true, true, "SDD", 8),
  meta("STD", "소프트웨어통합시험서", "Software Test Document", true, true, null, 9),
  meta("SUM", "사용자지침서", "Software User Manual", false, false, null, 12),
  meta("SCOM", "체계운영자지침서", "System Computer Operator Manual", false, false, null, 13),
  meta("SVD", "소프트웨어버전기술서", "Software Version Description", true, true, "SPS", 14),
  meta("SPS", "소프트웨어산출물명세서", "Software Product Specification", true, true, null, 15),
  meta("SIP", "소프트웨어설치계획서", "Software Installation Plan", true, false, null, 16),
  meta("STrP", "소프트웨어전이계획서", "Software Transition Plan", false, false, null, 17),
  meta("SIG", "소프트웨어설치절차서", "Software Installation Guide", true, true, "SPS", 18),
  // 내장형 소프트웨어에만 해당(계약요구 자료목록 기준). 다른 문서에 병합되지 않는 독립 문서.
  meta("SCS", "소프트웨어목록명세서", "Software Catalog Specification", true, true, null, 19),
  meta("OTESP", "운용시험평가지원계획서", "Operational Test and Evaluation Support Plan", false, false, null, 20),
  meta("OTESR", "운용시험평가지원결과서", "Operational Test and Evaluation Support Result", false, false, null, 21),
  meta("SIR", "소프트웨어설치결과서", "Software Installation Result", false, false, null, 22),
  // 신규개발·특수목적용 컴퓨터 또는 상업용 매뉴얼이 없을 경우에만 작성(서식 안내)
  meta("COM", "컴퓨터운영매뉴얼", "Computer Operation Manual", false, false, null, 23),
  meta("CPM", "컴퓨터프로그래밍매뉴얼", "Computer Programming Manual", false, false, null, 24),
];

// 2022-6호. 별첨1-2 "5. 기술문서 목록"의 서식-9 STP, 서식-10 STD(절차서), 서식-11 STR이 모두 있다.
// 필수 규격화 대상은 원안(본문) 제1장 "세부 프로세스 및 산출물" 표(매뉴얼 쪽 7~8)의 ○ 표시:
// SDP·SRS·SDD·IDD·DBDD·STP·STD·STR·SVD·SPS·SIG·SCS(그 밖에 소스코드/실행 프로그램 코드). SIP는 ○가 아니다.
const REQUIRED_2022 = new Set(["SDP", "SRS", "SDD", "IDD", "DBDD", "STP", "STD", "STR", "SVD", "SPS", "SIG", "SCS"]);
const DOC_TYPES_2022: DocTypeMeta[] = [
  ...DOC_TYPES_2024.filter((d) => d.code !== "STD").map((d) => ({
    ...d,
    standardizationRequired: REQUIRED_2022.has(d.code),
    defaultTarget: d.defaultTarget || REQUIRED_2022.has(d.code),
  })),
  meta("STP", "소프트웨어통합시험계획서", "Software Test Plan", true, true, null, 9),
  meta("STD", "소프트웨어통합시험절차서", "Software Test Description", true, true, null, 10),
  meta("STR", "소프트웨어통합시험결과서", "Software Test Report", true, true, null, 11),
].sort((a, b) => a.displayOrder - b.displayOrder);

const DOC_TYPES: Record<ManualVersion, DocTypeMeta[]> = { [MANUAL_2024]: DOC_TYPES_2024, [MANUAL_2022]: DOC_TYPES_2022 };

/** 이 규정의 문서 종류(서식 번호 순) */
export const docTypesOf = (version: ManualVersion): DocTypeMeta[] => DOC_TYPES[version];
export const docTypeMeta = (version: ManualVersion, code: string): DocTypeMeta | undefined => DOC_TYPES[version].find((d) => d.code === code);
/** 모든 규정의 문서 종류 코드(document_type_templates에 넣는 목록) */
export const ALL_DOC_TYPES: DocTypeMeta[] = [...DOC_TYPES_2024, ...DOC_TYPES_2022.filter((d) => !DOC_TYPES_2024.some((x) => x.code === d.code))];
/** 유연 프로젝트의 필수 문서(사용자 결정, 빼려면 사유): SRS·SDD와 통합시험 문서(2022는 STP·STD·STR) */
export const flexibleRequiredDocs = (version: ManualVersion): string[] => (version === MANUAL_2022 ? ["SRS", "SDD", "STP", "STD", "STR"] : ["SRS", "SDD", "STD"]);
/** 문서 이름(모르는 코드면 코드) */
export const docName = (version: ManualVersion, code: string) => docTypeMeta(version, code)?.nameKr ?? code;

// ───────────── 장절번호 변환(2024 서식 → 이 규정의 서식) ─────────────

interface DocMap {
  source: string;
  default: "same" | "drop";
  rules: [string, string | null][];
}
const MAP_2022 = (map2022 as unknown as { docs: Record<string, DocMap> }).docs;

/** 규칙(가장 긴 접두, 점 단위)으로 장절번호를 바꾼다. build_manual_2022.py의 match()와 같다. */
export function applyRules(m: DocMap, chapter: string): string | null {
  let best: [string, string | null] | null = null;
  for (const rule of m.rules) {
    const [from] = rule;
    if ((chapter === from || chapter.startsWith(`${from}.`)) && (!best || from.length > best[0].length)) best = rule;
  }
  if (!best) return m.default === "same" ? chapter : null;
  const [from, to] = best;
  return to === null ? null : to + chapter.slice(from.length);
}

/** 이 규정의 문서(docCode)가 2024 서식의 어느 문서에서 왔는가(2022 STP·STD·STR → STD). */
export function canonicalDocOf(version: ManualVersion, docCode: string): string {
  return version === MANUAL_2022 ? (MAP_2022[docCode]?.source ?? docCode) : docCode;
}

/** 2024 서식 문서(canonicalDoc)를 이 규정에서 나눠 쓰는 문서들(2022 STD → STP·STD·STR). */
export function docsFor(version: ManualVersion, canonicalDoc: string): string[] {
  if (version !== MANUAL_2022) return [canonicalDoc];
  return Object.entries(MAP_2022).filter(([, m]) => m.source === canonicalDoc).map(([code]) => code);
}

/**
 * 2024 서식의 (canonicalDoc, canonicalChapter)가 이 규정의 문서 docCode에서 몇 절인가. 그 문서에 없으면 null.
 * 2024 규정은 같은 문서면 번호 그대로다.
 */
export function chapterIn(version: ManualVersion, docCode: string, canonicalDoc: string, canonicalChapter: string): string | null {
  if (version !== MANUAL_2022) return docCode === canonicalDoc ? canonicalChapter : null;
  const m = MAP_2022[docCode];
  if (!m || m.source !== canonicalDoc) return null;
  return applyRules(m, canonicalChapter);
}

/**
 * 이 규정의 문서 docCode의 장절번호를 2024 서식 기준 번호로 되돌린다(chapterIn의 역). 대응하는 2024 절이 없으면 null.
 * 가장 긴 대상 접두의 규칙을 고르고, 되돌린 번호를 다시 바꿔 같은 번호가 나올 때만 인정한다.
 */
export function canonicalChapterOf(version: ManualVersion, docCode: string, chapter: string): string | null {
  if (version !== MANUAL_2022) return chapter;
  const m = MAP_2022[docCode];
  if (!m) return chapter;
  const candidates: string[] = [];
  for (const [from, to] of [...m.rules].sort((a, b) => (b[1]?.length ?? 0) - (a[1]?.length ?? 0))) {
    if (to !== null && (chapter === to || chapter.startsWith(`${to}.`))) candidates.push(from + chapter.slice(to.length));
  }
  if (m.default === "same") candidates.push(chapter);
  return candidates.find((c) => applyRules(m, c) === chapter) ?? null;
}

/** 2024 서식 문서 목록을 모든 규정에서 그 내용을 나눠 쓰는 문서까지 넓힌다(예: STD → STD·STP·STR). 문서를 고르는 SQL에 쓴다. */
export function allDocsFor(canonicalDocs: string[]): string[] {
  return [...new Set(canonicalDocs.flatMap((d) => MANUAL_VERSION_CODES.flatMap((v) => docsFor(v, d))))];
}

/** 프로젝트의 적용 규정 */
export async function manualVersionOf(db: Queryable, projectId: string): Promise<ManualVersion> {
  const row = (await db.query(`SELECT manual_version AS v FROM projects WHERE id = $1`, [projectId])).rows[0];
  return asManualVersion(row?.v);
}
