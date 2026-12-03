import { Queryable } from "./generatedBlocks";
import { DesiredSection, keyOf, SyncResult, syncSections } from "./generatedSections";
import { stubMermaidFor } from "./diagram";
import { chapterIn, DEFAULT_MANUAL_VERSION, ManualVersion, MANUAL_2022, manualVersionOf } from "./manualVersions";

// SDD 양식은 CSC/CSU마다 절이 반복된다(별첨1-5 목차):
//   3.2.2 구성요소별 실행개념      → 3.2.2.i CSC → 3.2.2.i.j CSU → 3.2.2.i.j.1 OO 다이어그램
//   4.1   소프트웨어 구성요소 설계 → 4.1.i CSC(상세 Class Diagram) → 4.1.i.j CSU → 4.1.i.j.1 설계 제한사항, 4.1.i.j.2 함수설명
// 등록한 CSC/CSU를 기준으로 이 절들을 문서 목차에 자동으로 만들고(이름·순서가 바뀌면 따라가고, 지운 구성의 절은 정리한다),
// 사용자가 쓴 내용은 지우지 않는다. 자동 생성한 절은 document_sections.generated_kind가 표시되며 목차에서 직접 고칠 수 없다.
// 2022-6호 서식(별첨1-5)은 4.2.2.i CSC → 4.2.2.i.j CSU(다이어그램은 CSU 절에), 5.i CSC → 5.i.j CSU → 5.i.j.1 CSU 설명, .2 단위설계 제한사항, .3 함수설명이다.

const UNIT_KIND_LIST = ["exec-intro", "exec-units", "exec-csc", "exec-csu", "exec-diagram", "design-csc", "design-csu", "design-desc", "design-limit", "design-func"] as const;
export type GeneratedKind = (typeof UNIT_KIND_LIST)[number];
const UNIT_KINDS = new Set<string>(UNIT_KIND_LIST);
export type { SyncResult } from "./generatedSections";

interface UnitRow {
  id: string;
  level: "CSC" | "CSU";
  parentUnitId: string | null;
  name: string;
}

type Desired = DesiredSection & { kind: GeneratedKind };

const LIMIT_TABLE = {
  caption: "설계 제한사항",
  columns: ["구분", "내용"],
  rows: [
    ["입력조건", "○ 〔입력 조건〕"],
    ["오류, 예외처리", "○ 〔오류·예외 처리 방법〕"],
    ["입력에 대한 응답 및 응답시간", "○ 〔응답 내용과 응답시간〕"],
    ["메모리 사용", "〔사용 메모리〕"],
    ["데이터 전송방법", "해당사항 없음"],
    ["인터럽트 처리조건", "〔인터럽트 처리 조건〕"],
  ],
};
const FUNC_TABLE = (csu: string) => ({
  caption: `${csu} 변수·함수목록`,
  columns: ["구분", "형식(반환값)", "이름", "기능"],
  rows: [
    ["변수", "〔형식〕", "〔변수명〕", "〔기능〕"],
    ["함수", "〔반환 형식〕", "〔함수명()〕", "〔기능〕"],
  ],
});

/** 등록한 CSC/CSU(문서가 CSCI 전용이면 그 CSCI의 것, 공통 문서면 모든 CSCI의 것)에서 만들어야 할 절 목록. 순수 함수. */
export function desiredUnitSections(cscs: { csc: UnitRow; csus: UnitRow[] }[], version: ManualVersion = DEFAULT_MANUAL_VERSION): Desired[] {
  if (cscs.length === 0) return [];
  const out: Desired[] = [];
  const v2022 = version === MANUAL_2022;
  // 2024 서식 번호로 적고 규정에 맞게 바꾼다(2022: 3.2.x → 4.2.x, 4.1.x → 5.x).
  const at = (n: string) => chapterIn(version, "SDD", "SDD", n) ?? n;
  const add = (d: Omit<Desired, "key">) => out.push({ ...d, chapterNo: at(d.chapterNo), parentChapterNo: at(d.parentChapterNo), key: keyOf(d.kind, d.unitId) });
  add({ kind: "exec-intro", unitId: null, chapterNo: "3.2.1", title: "실행 개념", parentChapterNo: "3.2", blocks: [{ blockType: "DIAGRAM", payload: { diagramType: "flowchart", mermaidSource: stubMermaidFor("flowchart", "소프트웨어 구성요소 실행 개념"), caption: "소프트웨어 구성요소 실행 개념도" } }] });
  add({ kind: "exec-units", unitId: null, chapterNo: "3.2.2", title: "구성요소별 실행개념", parentChapterNo: "3.2", blocks: [] });
  cscs.forEach(({ csc, csus }, i) => {
    const e = `3.2.2.${i + 1}`;
    const d = `4.1.${i + 1}`;
    add({ kind: "exec-csc", unitId: csc.id, chapterNo: e, title: csc.name, parentChapterNo: "3.2.2", blocks: [] });
    add({ kind: "design-csc", unitId: csc.id, chapterNo: d, title: csc.name, parentChapterNo: "4.1", blocks: [{ blockType: "DIAGRAM", payload: { diagramType: "class", mermaidSource: stubMermaidFor("class", csc.name), caption: `${csc.name} 상세 Class Diagram` } }] });
    csus.forEach((csu, j) => {
      const ej = `${e}.${j + 1}`;
      const dj = `${d}.${j + 1}`;
      const oo = { blockType: "DIAGRAM" as const, payload: { diagramType: "sequence", mermaidSource: stubMermaidFor("sequence", `${csu.name} 실행 흐름`), caption: `${csu.name} OO 다이어그램` } };
      add({ kind: "exec-csu", unitId: csu.id, chapterNo: ej, title: csu.name, parentChapterNo: e, blocks: v2022 ? [oo] : [] });
      if (!v2022) add({ kind: "exec-diagram", unitId: csu.id, chapterNo: `${ej}.1`, title: "OO 다이어그램", parentChapterNo: ej, blocks: [oo] });
      add({ kind: "design-csu", unitId: csu.id, chapterNo: dj, title: csu.name, parentChapterNo: d, blocks: [] });
      const n = v2022 ? 1 : 0;
      if (v2022) add({ kind: "design-desc", unitId: csu.id, chapterNo: `${dj}.1`, title: "CSU 설명", parentChapterNo: dj, blocks: [{ blockType: "TEXT", payload: { markdown: `${csu.name}은(는) 〔기능〕을 수행한다.` } }] });
      add({ kind: "design-limit", unitId: csu.id, chapterNo: `${dj}.${1 + n}`, title: v2022 ? "단위설계 제한사항" : "설계 제한사항", parentChapterNo: dj, blocks: [{ blockType: "TABLE", payload: LIMIT_TABLE }] });
      add({ kind: "design-func", unitId: csu.id, chapterNo: `${dj}.${2 + n}`, title: "함수설명", parentChapterNo: dj, blocks: [{ blockType: "TABLE", payload: FUNC_TABLE(csu.name) }] });
    });
  });
  return out;
}

/**
 * SDD 문서의 CSC/CSU 기반 절을 구성에 맞춘다. SDD가 아니면 아무것도 하지 않는다.
 *  - 확정한 버전(스냅샷)에 들어간 절이 하나라도 있으면 "고정 번호 모드": 이미 있는 절의 번호·제목은 건드리지 않고(확정본이 달라지지 않게), 새 구성의 절은 남는 번호에 덧붙인다.
 *  - 없으면 구성 순서대로 번호를 다시 매기고 이름을 맞춘다.
 *  - 구성이 사라진 절은, 사람이 고친 내용이 없고 확정본에도 없으면 지우고, 아니면 직접 추가한 절로 남긴다(내용 보존).
 */
export async function syncUnitSections(db: Queryable, doc: { id: string; projectId: string; documentTypeCode: string; deviceId: string | null }): Promise<SyncResult> {
  if (doc.documentTypeCode !== "SDD") return { created: 0, updated: 0, removed: 0, kept: 0, placed: new Map() };

  // 1) 구성: CSCI 전용 문서는 그 CSCI의 CSC/CSU, 공통 문서는 프로젝트 전체
  const units = (
    await db.query(
      `SELECT su.id, su.level, su.parent_unit_id AS "parentUnitId", su.name
       FROM software_units su JOIN devices d ON d.id = su.device_id
       WHERE d.project_id = $1 ${doc.deviceId ? "AND d.id = $2" : ""}
       ORDER BY d.created_at, d.id, su.order_index, su.created_at, su.name`,
      doc.deviceId ? [doc.projectId, doc.deviceId] : [doc.projectId]
    )
  ).rows as UnitRow[];
  const cscs = units.filter((u) => u.level === "CSC").map((csc) => ({ csc, csus: units.filter((u) => u.level === "CSU" && u.parentUnitId === csc.id) }));

  return syncSections(db, doc.id, desiredUnitSections(cscs, await manualVersionOf(db, doc.projectId)), (kind) => UNIT_KINDS.has(kind));
}
