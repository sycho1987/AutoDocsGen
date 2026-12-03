import { pool } from "../db";
import { loadVersionData } from "../render/data";
import { runDocumentChecks } from "./documentChecks";
import { loadMilestoneReadiness, MILESTONES, MilestoneCode } from "./milestoneReadiness";
import { loadProjectProgress } from "./progress";
import { loadAllocations } from "./requirementAllocations";
import { loadParents } from "./requirementParents";
import { subcategoryOf } from "./requirementSections";
import { buildPptx, contentSlides, SlidePlan, SlideTheme, tableSlides } from "./slides";
import { normalizeSpec } from "./testSpec";
import { methodLabels } from "./verification";
import { chapterIn, MANUAL_2022, manualVersionOf } from "./manualVersions";

// 장절 표기는 프로젝트의 적용 규정을 따른다(2022-6호는 SRS·SDD 장 번호가 하나씩 뒤이고, 시험은 STP·STD·STR로 나뉜다).
const CAPTIONS_2022: Record<string, string> = {
  "SRS 2장·3장": "SRS 3장·5장",
  "SDD 3장 구조설계": "SDD 4장 구조설계",
  "SDD 4장 상세설계": "SDD 5장 상세설계",
  "SDD 2.7·5장": "SDD 3.7·6장",
  "SDD 5장 추적성": "SDD 6장 추적성",
  "STD 4.2·7장": "STP 6.2, STD 5장, STR 6장",
  "STD 9장 추적성": "STP 8장·STD 6장 추적성",
};

// 검토회의(SRR·SFR·SSR·PDR·CDR·TRR) 발표자료 초안(.pptx).
//   표지 → 목차 → 검토 대상 산출물(상태·진도·점검) → 준비도 점검(미비·확인과 매뉴얼 근거) → 회의별 핵심 자료 표 → (선택) 문서 내용 요약 → 끝
// 자료는 지금 작성 중인 내용 기준이다(확정 버전이 아니다). 규칙 기반으로 만들고 LLM을 쓰지 않으며, PowerPoint에서 다듬는 것을 전제로 한 초안이다.
// 예전의 문서별 발표자료(문서 편집기)는 이 기능으로 옮겼고, 문서 내용 슬라이드는 slides.ts의 같은 규칙(contentSlides)을 쓴다.

type Row = Record<string, any>;
const q = async (sql: string, params: unknown[]) => (await pool.query(sql, params)).rows as Row[];
const STATUS_LABEL: Record<string, string> = { PLANNED: "계획", DRAFTING: "작성중" };
const TEST_STATUS: Record<string, string> = { NOT_STARTED: "시험 전", PASS: "양호", FAIL: "불량", BLOCKED: "보류" };
const READY_LABEL = { ready: "준비됨", warnings: "확인 필요", blocked: "미비 있음" } as const;

export interface ReviewDeckOptions {
  theme: SlideTheme;
  /** 검토 대상 문서의 내용 요약 슬라이드를 붙인다 */
  includeDocuments: boolean;
}

/** 회의별 발표자료 계획(순수 함수로 나누지 않고 조회와 함께 만든다 — 조회 결과가 곧 표다). */
export async function planReviewDeck(projectId: string, code: MilestoneCode, includeDocuments: boolean): Promise<{ plans: SlidePlan[]; projectName: string } | null> {
  const meta = MILESTONES.find((m) => m.code === code)!;
  const project = (await q(`SELECT name, model_no AS "modelNo", managing_org AS "managingOrg" FROM projects WHERE id = $1`, [projectId]))[0];
  if (!project) return null;
  // 유연 프로젝트에서 열지 않기로 한 회의는 준비도에 없다 → 발표자료도 없다(라우트가 404).
  const readiness = (await loadMilestoneReadiness(pool, projectId)).find((m) => m.code === code);
  if (!readiness) return null;
  const version = await manualVersionOf(pool, projectId);
  const cap = (c: string) => (version === MANUAL_2022 ? (CAPTIONS_2022[c] ?? c) : c);
  const srsNo = (n: string | undefined) => (n ? (chapterIn(version, "SRS", "SRS", n) ?? n) : "-");

  const devices = (await q(`SELECT id, name, id_code AS "idCode", parent_device_id AS "parentId" FROM devices WHERE project_id = $1 ORDER BY id`, [projectId])) as { id: string; name: string; idCode: string | null; parentId: string | null }[];
  const deviceName = new Map(devices.map((d) => [d.id, d.name]));
  const units = (await q(`SELECT su.id, su.device_id AS "deviceId", su.parent_unit_id AS "parentId", su.level, su.name, su.design_identifier AS "designId" FROM software_units su JOIN devices d ON d.id = su.device_id WHERE d.project_id = $1 ORDER BY su.device_id, su.order_index, su.name`, [projectId])) as { id: string; deviceId: string; parentId: string | null; level: string; name: string; designId: string | null }[];
  const unitLabel = new Map(units.map((u) => [u.id, `${u.level} ${u.name}`]));
  const reqs = await q(`SELECT * FROM requirement_items WHERE project_id = $1 ORDER BY id`, [projectId]);
  const system = reqs.filter((r) => !r.device_id);
  const software = reqs.filter((r) => r.device_id);
  const parents = await loadParents(pool, projectId);
  const allocations = await loadAllocations(pool, projectId);
  const links = await q(`SELECT tl.requirement_id AS r, tl.test_id AS t FROM traceability_links tl JOIN requirement_items ri ON ri.id = tl.requirement_id WHERE ri.project_id = $1 AND tl.test_id IS NOT NULL`, [projectId]);
  const testsOf = (id: string) => [...new Set(links.filter((l) => l.r === id).map((l) => String(l.t)))].sort();
  const childrenOf = (id: string) => software.filter((r) => (parents.get(r.id) ?? []).includes(id)).map((r) => String(r.id));
  const name = (r: Row) => String(r.title || String(r.description ?? "").split("\n")[0] || "");
  const alloc = (id: string, level?: string) => (allocations.get(id) ?? []).map((u) => unitLabel.get(u) ?? "").filter((l) => l && (!level || l.startsWith(level))).join(", ");

  // 검토 대상 산출물: 이 회의의 문서 종류(CSCI별 문서 포함)
  const progress = await loadProjectProgress(projectId);
  const docs = progress.documents.filter((d) => readiness.docs.includes(d.documentTypeCode) && d.status !== "TAILORED_OUT");
  const docRows: string[][] = [];
  for (const d of docs) {
    let check = "-";
    try {
      const r = await runDocumentChecks({ documentId: d.documentId });
      check = `오류 ${r.summary.errors} · 경고 ${r.summary.warnings}`;
    } catch {
      // 점검이 실패한 문서는 칸을 비운다
    }
    docRows.push([d.documentTypeCode, d.deviceName ?? "전체(공통)", STATUS_LABEL[d.status] ?? d.status, d.applicable && d.percent !== null ? `${d.percent}%` : "-", check]);
  }

  const date = readiness.date ? readiness.date.replace(/-/g, ".") : "일정 미정";
  const plans: SlidePlan[] = [
    { kind: "title", title: `${meta.code} ${meta.name}`, subtitle: [project.name, project.modelNo].filter(Boolean).join(" · "), meta: [date, project.managingOrg ?? "", "발표자료 초안(작성 중 자료 기준)"].filter(Boolean) },
  ];
  const sections: { title: string; slides: SlidePlan[] }[] = [];

  // 1. 검토 대상 산출물
  sections.push({
    title: "검토 대상 산출물",
    slides: docRows.length ? tableSlides("검토 대상 산출물", `${readiness.docs.join("·")} — 상태·작성 진도·작성 규칙 점검`, ["문서", "CSCI", "상태", "작성 진도", "점검"], docRows) : [{ kind: "bullets", heading: "검토 대상 산출물", bullets: [`${readiness.docs.join("·")}을(를) 작성 대상으로 고르지 않았습니다.`], cont: false }],
  });

  // 2. 준비도 점검
  const findings = readiness.findings.map((f) => [f.severity === "error" ? "미비" : "확인", f.message, f.items[0] === "-" ? "-" : `${f.count}건`, f.basis.replace(/^매뉴얼\s*/, "")]);
  sections.push({
    title: "준비도 점검",
    slides: findings.length
      ? tableSlides(`준비도 점검 — ${READY_LABEL[readiness.status]}`, "「무기체계 소프트웨어 개발 및 관리 매뉴얼」 단계별 산출물 검토 사항 가운데 자료로 판단할 수 있는 항목", ["구분", "항목", "해당", "근거(매뉴얼)"], findings)
      : [{ kind: "bullets", heading: "준비도 점검 — 준비됨", bullets: ["이 회의에서 확인하는 자료가 모두 갖추어졌습니다.", "근거: 「무기체계 소프트웨어 개발 및 관리 매뉴얼」 단계별 산출물 검토 사항"], cont: false }],
  });

  // 3. 회의별 핵심 자료
  const data: SlidePlan[] = [];
  const table = (heading: string, caption: string, columns: string[], rows: string[][], empty: string) =>
    data.push(...(rows.length ? tableSlides(heading, caption, columns, rows) : [{ kind: "bullets" as const, heading, bullets: [empty], cont: false }]));
  if (code === "SRR") {
    table("체계 요구사항", "SSRS 3장·4장", ["식별자", "제목", "SSRS 절", "검증 방법", "출처"], system.map((r) => [r.id, name(r), `${subcategoryOf(r.category, r.subcategory).ssrs} ${subcategoryOf(r.category, r.subcategory).label}`, methodLabels(r.verification_methods) || "추후결정", [r.source, r.source_ref].filter(Boolean).join(" ")]), "등록된 체계 요구사항이 없습니다.");
  }
  if (code === "SFR") {
    table("소프트웨어 형상항목(CSCI)", "체계를 구성하는 소프트웨어 항목", ["식별자", "약어", "이름", "상위 장비"], devices.map((d) => [d.id, d.idCode ?? "", d.name, d.parentId ? deviceName.get(d.parentId) ?? d.parentId : "(최상위)"]), "등록된 CSCI가 없습니다.");
    table("체계 요구사항의 소프트웨어 할당", "SSRS 5장", ["체계 요구사항", "제목", "할당된 SW 요구사항"], system.map((r) => [r.id, name(r), childrenOf(r.id).join(", ") || "미할당"]), "등록된 체계 요구사항이 없습니다.");
  }
  if (code === "SSR") {
    const counts = devices.map((d) => {
      const mine = software.filter((r) => r.device_id === d.id);
      return [d.name, String(mine.length), String(mine.filter((r) => (parents.get(r.id) ?? []).length).length), String(mine.filter((r) => r.verification_methods).length)];
    });
    table("CSCI별 SW 요구사항 현황", "요구사항 수, 상위 체계 요구사항·검증 방법을 정한 수", ["CSCI", "SW 요구사항", "상위 지정", "검증 방법 지정"], counts, "등록된 CSCI가 없습니다.");
    for (const d of devices) {
      const mine = software.filter((r) => r.device_id === d.id);
      if (!mine.length) continue;
      table(`SW 요구사항 — ${d.name}`, cap("SRS 2장·3장"), ["식별자", "제목", "SRS 절", "상위 요구사항", "검증 방법"], mine.map((r) => [r.id, name(r), `${srsNo(subcategoryOf(r.category, r.subcategory).srs)} ${subcategoryOf(r.category, r.subcategory).label}`, (parents.get(r.id) ?? []).join(", ") || "-", methodLabels(r.verification_methods) || "추후결정"]), "");
    }
  }
  if (code === "PDR" || code === "CDR") {
    const level = code === "PDR" ? "CSC" : "CSU";
    const structure = units.filter((u) => u.level === level).map((u) => [deviceName.get(u.deviceId) ?? u.deviceId, ...(level === "CSU" ? [unitLabel.get(u.parentId ?? "")?.replace(/^CSC /, "") ?? "-"] : []), u.name, u.designId ?? "-"]);
    table(`${level} 구성`, cap(level === "CSC" ? "SDD 3장 구조설계" : "SDD 4장 상세설계"), level === "CSU" ? ["CSCI", "CSC", "CSU", "설계 식별자"] : ["CSCI", "CSC", "설계 식별자"], structure, `등록된 ${level}가 없습니다.`);
    if (code === "PDR") {
      table("설계 결정사항과 할당", cap("SDD 2.7·5장"), ["요구사항", "제목", "구현 개요", "할당 CSC/CSU"], software.map((r) => [r.id, name(r), String(r.design_overview ?? "").split("\n")[0] || (String(r.design_decisions ?? "").trim() ? "(결정사항만 작성)" : "미작성"), alloc(r.id) || "미할당"]), "등록된 SW 요구사항이 없습니다.");
    } else {
      table("요구사항의 CSU 할당", cap("SDD 5장 추적성"), ["요구사항", "제목", "할당 CSU", "할당 CSC"], software.map((r) => [r.id, name(r), alloc(r.id, "CSU") || "미할당", alloc(r.id, "CSC") || "-"]), "등록된 SW 요구사항이 없습니다.");
    }
  }
  if (code === "TRR") {
    const tests = await q(`SELECT id, description, status, category, test_spec FROM test_cases WHERE project_id = $1 ORDER BY id`, [projectId]);
    const reqsOf = (t: string) => [...new Set(links.filter((l) => l.t === t).map((l) => String(l.r)))].sort();
    table("시험 항목", cap("STD 4.2·7장"), ["시험 식별자", "시험명", "확인하는 요구사항", "절차", "상태"], tests.map((t) => [t.id, t.description ?? "", reqsOf(t.id).join(", ") || "미연결", `${normalizeSpec(t.test_spec).steps.length}단계`, TEST_STATUS[t.status] ?? t.status]), "등록된 시험이 없습니다.");
    table("요구사항–시험 연결", cap("STD 9장 추적성"), ["요구사항", "제목", "검증 방법", "시험"], software.map((r) => [r.id, name(r), methodLabels(r.verification_methods) || "추후결정", testsOf(r.id).join(", ") || "없음"]), "등록된 SW 요구사항이 없습니다.");
  }
  sections.push({ title: "핵심 자료", slides: data });

  // 4. (선택) 문서 내용 요약
  if (includeDocuments) {
    for (const d of docs.filter((x) => x.applicable)) {
      const v = await loadVersionData({ documentId: d.documentId });
      if (!v) continue;
      const slides = contentSlides(v).filter((p) => p.kind !== "divider");
      if (slides.length) sections.push({ title: `${d.documentTypeCode}${d.deviceName ? ` · ${d.deviceName}` : ""} 내용 요약`, slides });
    }
  }

  plans.push({ kind: "agenda", items: sections.map((s, i) => `${i + 1}. ${s.title}`) });
  sections.forEach((s, i) => {
    plans.push({ kind: "divider", no: String(i + 1), title: s.title });
    plans.push(...s.slides);
  });
  plans.push({ kind: "end", title: "감사합니다" });
  return { plans, projectName: project.name };
}

export async function renderReviewDeck(projectId: string, code: MilestoneCode, opts: ReviewDeckOptions): Promise<{ pptx: Buffer; filename: string; slideCount: number } | null> {
  const r = await planReviewDeck(projectId, code, opts.includeDocuments);
  if (!r) return null;
  const meta = MILESTONES.find((m) => m.code === code)!;
  const pptx = await buildPptx(r.plans, opts.theme, `${r.projectName} · ${meta.code} ${meta.name} 발표자료(초안)`);
  const safe = `${r.projectName}_${code}_발표자료_초안`.replace(/[\\/:*?"<>|\s]+/g, "_");
  return { pptx, filename: `${safe}.pptx`, slideCount: r.plans.length };
}
