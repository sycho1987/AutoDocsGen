import { QueryableClient } from "../db";
import { loadParents } from "./requirementParents";
import { DECISION_SECTIONS } from "./requirementSections";
import { loadProjectControl } from "./programType";
import { normalizeSpec } from "./testSpec";
import { parseMethods } from "./verification";
import { MANUAL_2022, manualVersionOf } from "./manualVersions";

// 마일스톤(검토회의)별 준비도 점검: 요구사항·설계·시험 자료가 그 회의에서 확인하는 것을 갖추었는가.
// 회의와 항목은 「무기체계 소프트웨어 개발 및 관리 매뉴얼」(개정안) 2장의 단계별 "산출물 검토시 고려할 사항" 가운데
// 자료로 판단할 수 있는 것만 골랐다. 항목마다 근거(basis)를 함께 돌려준다. 문서의 서식·문장 품질은 작성 규칙 점검(documentChecks.ts)의 몫이다.
//   SRR 체계요구사항검토회의 → SSRS   SFR 체계기능검토회의 → SSDD   SSR 소프트웨어요구사항검토회의 → SRS
//   PDR 기본설계검토회의 → (개략) SDD   CDR 상세설계검토회의 → (상세) SDD   TRR 시험준비검토회의 → STD
// 회의 날짜는 프로젝트 일정의 마일스톤 가운데 이름에 회의 약어(SRR 등)가 들어 있는 것에서 읽는다.
// 유연 프로젝트(services/programType.ts)는 오류를 경고로 낮추고, 열지 않는 회의(skipped_milestones)는 빼고 돌려준다.
// 2022-6호 프로젝트(services/manualVersions.ts)도 항목 번호는 같다(원안 본문과 대조). TRR 문서는 시험계획서(STP)·시험절차서(STD)이고,
// SSR 6)은 2022-6호에서 판단 방법(데모·시험·분석·검사) 식별까지 요구한다.

type Db = Pick<QueryableClient, "query">;

export const MILESTONES = [
  { code: "SRR", name: "체계요구사항검토회의", docs: ["SSRS"] },
  { code: "SFR", name: "체계기능검토회의", docs: ["SSDD"] },
  { code: "SSR", name: "소프트웨어요구사항검토회의", docs: ["SRS"] },
  { code: "PDR", name: "기본설계검토회의", docs: ["SDD"] },
  { code: "CDR", name: "상세설계검토회의", docs: ["SDD"] },
  { code: "TRR", name: "시험준비검토회의", docs: ["STD"] },
] as const;
export type MilestoneCode = (typeof MILESTONES)[number]["code"];

export type Severity = "error" | "warning";
export interface ReadinessFinding {
  code: string;
  severity: Severity;
  message: string;
  /** 매뉴얼의 근거 조항 */
  basis: string;
  /** 해당하는 요구사항·시험 식별자 또는 CSCI·CSC 이름(앞의 50개) */
  items: string[];
  count: number;
}
export interface MilestoneReadiness {
  code: MilestoneCode;
  name: string;
  docs: readonly string[];
  /** 일정에 등록된 회의 날짜(없으면 null) */
  date: string | null;
  /** 오류가 없으면 ready, 경고만 있으면 warnings, 오류가 있으면 blocked */
  status: "ready" | "warnings" | "blocked";
  findings: ReadinessFinding[];
}

const MAX_ITEMS = 50;
const BASIS = {
  SRR_13: "매뉴얼 Ⅳ.체계 요구사항분석 6.가.13) 각 요구사항에 대한 만족여부 판단 방법 식별(시험가능성)",
  SRR_14: "매뉴얼 Ⅳ.체계 요구사항분석 6.가.14) 사용자 요구사항으로부터 체계 요구사항으로의 추적성",
  SRR_DOC: "매뉴얼 Ⅳ.체계 요구사항분석: 체계 요구사항은 SRR을 통해 검토 후 확정",
  SFR_1: "매뉴얼 Ⅴ.체계 구조설계 2.다.1) 체계를 구성하는 소프트웨어 항목 식별",
  SFR_2: "매뉴얼 Ⅴ.체계 구조설계 2.다.2) 요구되는 체계기능이 모두 식별되어 반영",
  SSR_3: "매뉴얼 Ⅵ.SW 요구사항분석 6.가.3) 체계설계의 모든 소프트웨어 분야 요구사항이 SRS에 분석",
  SSR_6: "매뉴얼 Ⅵ.SW 요구사항분석 6.가.6) 소프트웨어 요구사항이 시험 가능한 수준으로 분석",
  SSR_7: "매뉴얼 Ⅵ.SW 요구사항분석 6.가.7) CSCI 기능 요구사항 식별",
  SSR_22: "매뉴얼 Ⅵ.SW 요구사항분석 6.가.22) 소프트웨어 요구사항과 체계 요구사항 간의 추적성",
  PDR_3: "매뉴얼 Ⅶ.SW 구조설계 6.가.3) CSCI의 설계 결정사항 식별",
  PDR_4: "매뉴얼 Ⅶ.SW 구조설계 6.가.4) CSCI의 구성품(CSC) 식별",
  PDR_8: "매뉴얼 Ⅶ.SW 구조설계 6.가.8) 구조설계와 CSCI 요구사항 간 일관성 및 추적성",
  CDR_7: "매뉴얼 Ⅷ.SW 상세설계 6.가.7) 단위 소프트웨어(CSU) 식별 및 식별자 부여",
  CDR_TRACE: "매뉴얼 Ⅸ.SW 구현 6.가.6) SRS에서 SDD로의 추적성으로 단위 소프트웨어에 요구사항이 구현되었는지 확인(상세설계에서 미리 확인)",
  STD_34: "매뉴얼 Ⅹ.SW 통합 및 시험 6.가.3)·4) 요구사항과의 추적성 및 일치성",
  STD_5: "매뉴얼 Ⅹ.SW 통합 및 시험 6.가.5) 소프트웨어 신뢰성 및 보안성 시험",
  DTE_3: "매뉴얼 Ⅺ.체계 통합 및 시험 6.다.3) 시험항목별 요구사항·선행조건·시험입력자료·예상결과·결과 평가기준·시험 절차",
  DTE_4: "매뉴얼 Ⅺ.체계 통합 및 시험 6.다.4) 모든 체계 요구사항에 대해 시험절차 작성",
} as const;

interface Req {
  id: string;
  category: string;
  deviceId: string | null;
  title: string | null;
  description: string | null;
  source: string | null;
  sourceRef: string | null;
  verificationMethods: string | null;
  designOverview: string | null;
  designDecisions: string | null;
}

const filled = (v: string | null | undefined) => Boolean(v && v.trim());

/** 프로젝트의 마일스톤별 준비도. */
export async function loadMilestoneReadiness(db: Db, projectId: string): Promise<MilestoneReadiness[]> {
  const control = await loadProjectControl(db, projectId);
  const flexible = control.controlLevel === "FLEXIBLE";
  const v2022 = (await manualVersionOf(db, projectId)) === MANUAL_2022;
  const docsOf = (m: (typeof MILESTONES)[number]): readonly string[] => (v2022 && m.code === "TRR" ? ["STP", "STD"] : m.docs);
  const ssr6 = v2022 ? `${BASIS.SSR_6}과 개발시험평가 시 만족여부 판단 방법(데모·시험·분석·검사) 식별(2022-6호)` : BASIS.SSR_6;
  const reqs = (
    await db.query(
      `SELECT id, category, device_id AS "deviceId", title, description, source, source_ref AS "sourceRef", verification_methods AS "verificationMethods",
              design_overview AS "designOverview", design_decisions AS "designDecisions"
         FROM requirement_items WHERE project_id = $1 ORDER BY id`,
      [projectId]
    )
  ).rows as Req[];
  const devices = (await db.query(`SELECT id, name FROM devices WHERE project_id = $1 ORDER BY id`, [projectId])).rows as { id: string; name: string }[];
  const units = (
    await db.query(`SELECT su.id, su.device_id AS "deviceId", su.parent_unit_id AS "parentId", su.level, su.name FROM software_units su JOIN devices d ON d.id = su.device_id WHERE d.project_id = $1`, [projectId])
  ).rows as { id: string; deviceId: string; parentId: string | null; level: "CSC" | "CSU"; name: string }[];
  const links = (
    await db.query(
      `SELECT tl.requirement_id AS r, tl.test_id AS t, di.software_unit_id AS u
         FROM traceability_links tl JOIN requirement_items ri ON ri.id = tl.requirement_id
         LEFT JOIN design_items di ON di.id = tl.design_id AND di.type = 'STRUCTURE'
        WHERE ri.project_id = $1`,
      [projectId]
    )
  ).rows as { r: string; t: string | null; u: string | null }[];
  const tests = (await db.query(`SELECT id, category, test_spec FROM test_cases WHERE project_id = $1 ORDER BY id`, [projectId])).rows as { id: string; category: string | null; test_spec: unknown }[];
  const schedule = (await db.query(`SELECT name, start_date AS "date" FROM project_schedule_items WHERE project_id = $1 AND kind = 'MILESTONE' ORDER BY start_date`, [projectId])).rows as { name: string; date: string }[];
  const parents = await loadParents(db, projectId);

  const system = reqs.filter((r) => !r.deviceId);
  const software = reqs.filter((r) => r.deviceId);
  const unitLevel = new Map(units.map((u) => [u.id, u.level]));
  const allocated = new Map<string, Set<string>>(); // 요구사항 → 할당된 CSC/CSU
  const testsOf = new Map<string, Set<string>>(); // 요구사항 → 시험
  const reqsOfTest = new Map<string, Set<string>>();
  const add = (m: Map<string, Set<string>>, k: string, v: string) => (m.get(k) ?? m.set(k, new Set()).get(k)!).add(v);
  for (const l of links) {
    if (l.u) add(allocated, l.r, l.u);
    if (l.t) {
      add(testsOf, l.r, l.t);
      add(reqsOfTest, l.t, l.r);
    }
  }
  const children = new Map<string, string[]>();
  for (const [child, list] of parents) for (const p of list) (children.get(p) ?? children.set(p, []).get(p)!).push(child);
  const methods = (r: Req) => parseMethods(r.verificationMethods);

  const out: MilestoneReadiness[] = [];
  for (const m of MILESTONES) {
    if (control.skippedMilestones.includes(m.code)) continue;
    const findings: ReadinessFinding[] = [];
    const push = (code: string, severity: Severity, message: string, basis: string, items: string[], always = false) => {
      if (items.length === 0 && !always) return;
      findings.push({ code, severity: flexible ? "warning" : severity, message, basis, items: items.slice(0, MAX_ITEMS), count: items.length });
    };
    if (m.code === "SRR") {
      push("SYSTEM_REQUIREMENT_NONE", "error", "체계 요구사항(담당 CSCI 없는 요구사항)이 하나도 없습니다.", BASIS.SRR_DOC, system.length ? [] : ["-"]);
      push("VERIFICATION_MISSING", "error", "만족여부 판단 방법(검증 방법)을 정하지 않은 체계 요구사항", BASIS.SRR_13, system.filter((r) => methods(r).length === 0).map((r) => r.id));
      push("SOURCE_MISSING", "warning", "출처(사용자 요구 근거)를 적지 않은 체계 요구사항", BASIS.SRR_14, system.filter((r) => !filled(r.source) && !filled(r.sourceRef)).map((r) => r.id));
    }
    if (m.code === "SFR") {
      push("CSCI_NONE", "error", "소프트웨어 형상항목(CSCI)을 하나도 등록하지 않았습니다.", BASIS.SFR_1, devices.length ? [] : ["-"]);
      push("SYSTEM_UNALLOCATED", "warning", "어느 SW 요구사항에도 할당되지 않은 체계 요구사항(하드웨어만 해당하면 무시)", BASIS.SFR_2, system.filter((r) => !children.get(r.id)?.length).map((r) => r.id));
    }
    if (m.code === "SSR") {
      push("CSCI_WITHOUT_REQUIREMENT", "error", "SW 요구사항이 없는 CSCI", BASIS.SSR_7, devices.filter((d) => !software.some((r) => r.deviceId === d.id)).map((d) => d.name));
      if (system.length) push("PARENT_MISSING", "error", "상위 체계 요구사항을 정하지 않은 SW 요구사항", BASIS.SSR_22, software.filter((r) => !parents.get(r.id)?.length).map((r) => r.id));
      // 판단 방법(데모·시험·분석·검사) 식별은 2022-6호에만 명시되어 있다. 2024-6호는 시험 가능한 수준만 요구하므로 경고로 알린다.
      push("VERIFICATION_MISSING", v2022 ? "error" : "warning", "검증 방법을 정하지 않은 SW 요구사항(시험 가능한 수준인지 판단할 수 없음)", ssr6, software.filter((r) => methods(r).length === 0).map((r) => r.id));
      push("TEXT_MISSING", "warning", "본문을 적지 않은 SW 요구사항", BASIS.SSR_7, software.filter((r) => !filled(r.description)).map((r) => r.id));
      push("SYSTEM_UNALLOCATED", "warning", "SW 요구사항으로 분석되지 않은 체계 요구사항(하드웨어만 해당하면 무시)", BASIS.SSR_3, system.filter((r) => !children.get(r.id)?.length).map((r) => r.id));
    }
    if (m.code === "PDR") {
      push("CSC_NONE", "error", "CSC를 등록하지 않은 CSCI", BASIS.PDR_4, devices.filter((d) => !units.some((u) => u.deviceId === d.id && u.level === "CSC")).map((d) => d.name));
      push("DECISION_MISSING", "error", "설계 결정사항(구현 개요·결정사항)을 적지 않은 SW 요구사항", BASIS.PDR_3, software.filter((r) => (DECISION_SECTIONS as Record<string, string | undefined>)[r.category] && !filled(r.designOverview) && !filled(r.designDecisions)).map((r) => r.id));
      push("ALLOCATION_MISSING", "error", "CSC/CSU에 할당하지 않은 SW 요구사항", BASIS.PDR_8, software.filter((r) => !allocated.get(r.id)?.size).map((r) => r.id));
    }
    if (m.code === "CDR") {
      push("CSU_NONE", "error", "CSU를 등록하지 않은 CSC", BASIS.CDR_7, units.filter((u) => u.level === "CSC" && !units.some((c) => c.parentId === u.id)).map((u) => u.name));
      push("CSU_ALLOCATION_MISSING", "warning", "CSU까지 할당하지 않은 SW 요구사항(CSC에만 할당)", BASIS.CDR_TRACE, software.filter((r) => allocated.get(r.id)?.size && ![...allocated.get(r.id)!].some((u) => unitLevel.get(u) === "CSU")).map((r) => r.id));
    }
    if (m.code === "TRR") {
      const needsTest = (r: Req) => methods(r).includes("TEST");
      push("TEST_MISSING", "error", "검증 방법이 '시험'인데 시험 케이스가 연결되지 않은 SW 요구사항", BASIS.STD_34, software.filter((r) => needsTest(r) && !testsOf.get(r.id)?.size).map((r) => r.id));
      push("VERIFICATION_UNSET_UNTESTED", "warning", "검증 방법을 정하지 않았고 시험도 연결되지 않은 SW 요구사항", BASIS.STD_34, software.filter((r) => methods(r).length === 0 && !testsOf.get(r.id)?.size).map((r) => r.id));
      push("TEST_UNLINKED", "error", "요구사항에 연결되지 않은 시험", BASIS.DTE_3, tests.filter((t) => !reqsOfTest.get(t.id)?.size).map((t) => t.id));
      const spec = (t: (typeof tests)[number]) => normalizeSpec(t.test_spec);
      push("TEST_PROCEDURE_MISSING", "error", "시험 절차를 적지 않은 시험", BASIS.DTE_3, tests.filter((t) => t.category !== "SQR" && !spec(t).steps.some((s) => filled(s.procedure))).map((t) => t.id));
      push("TEST_CRITERIA_MISSING", "warning", "예상 결과·평가 기준을 적지 않은 시험", BASIS.DTE_3, tests.filter((t) => t.category !== "SQR" && !spec(t).expected.some(filled) && !spec(t).criteria.some(filled)).map((t) => t.id));
      // 체계 요구사항(검증 방법에 시험)이 하위 SW 요구사항을 거쳐서라도 시험으로 이어지는가
      push("SYSTEM_UNTESTED", "warning", "검증 방법이 '시험'인데 하위 SW 요구사항까지 시험이 이어지지 않은 체계 요구사항", BASIS.DTE_4,
        system.filter((r) => needsTest(r) && !testsOf.get(r.id)?.size && !(children.get(r.id) ?? []).some((c) => testsOf.get(c)?.size)).map((r) => r.id));
      push("RELIABILITY_TEST_NONE", "warning", "신뢰성 시험(기능구분 SQR)이 하나도 없습니다.", BASIS.STD_5, tests.length && !tests.some((t) => t.category === "SQR") ? ["-"] : []);
    }
    const date = schedule.find((s) => new RegExp(`(^|[^A-Za-z])${m.code}([^A-Za-z]|$)`, "i").test(s.name))?.date ?? null;
    const status = findings.some((f) => f.severity === "error") ? "blocked" : findings.length ? "warnings" : "ready";
    out.push({ code: m.code, name: m.name, docs: docsOf(m), date, status, findings });
  }
  return out;
}
