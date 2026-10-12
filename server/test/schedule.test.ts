import { beforeAll, describe, expect, it } from "vitest";
import { buildProjectGantt, buildScheduleTable, ScheduleItem } from "../src/services/scheduleDiagrams";
import { Api, createProjectWithDoc, loginClient } from "./helpers";

const task = (id: string, groupName: string, name: string, startDate: string, endDate: string): ScheduleItem => ({ id, kind: "TASK", groupName, name, startDate, endDate, sortOrder: 0 });
const ms = (id: string, name: string, startDate: string): ScheduleItem => ({ id, kind: "MILESTONE", groupName: null, name, startDate, endDate: null, sortOrder: 0 });

describe("프로젝트 일정 → 간트·표 (순수 함수)", () => {
  const items = [task("t1", "빌드1", "요구사항 분석", "2026-03-02", "2026-04-30"), task("t2", "빌드2", "구현", "2026-05-01", "2026-08-31"), ms("m1", "설계검토회", "2026-04-15"), ms("m2", "최종 보고회", "2026-12-01")];

  it("일정이 없으면 만들지 않는다", () => {
    expect(buildProjectGantt([], "x")).toBeNull();
    expect(buildScheduleTable([])).toBeNull();
  });

  it("작업은 구분별 섹션, 마일스톤은 milestone으로 그린다", () => {
    const g = buildProjectGantt(items, "체계 일정")!;
    expect(g.source).toContain("section 빌드1");
    expect(g.source).toContain("요구사항 분석 :t1, 2026-03-02, 2026-04-30");
    expect(g.source).toContain("section 주요 마일스톤");
    expect(g.source).toMatch(/설계검토회 :milestone, m\d+, 2026-04-15, 0d/);
    expect(g.nodeCount).toBe(4);
  });

  it("문법을 깨는 문자는 뺀다", () => {
    expect(buildProjectGantt([ms("m", "a:b, c;d", "2026-01-01")], "t")!.source).toContain("a b c d :milestone");
  });

  it("표: 기간 안의 마일스톤은 이정표 칸에, 밖의 것은 별도 행에 쓴다", () => {
    const t = buildScheduleTable(items)!;
    expect(t.columns).toEqual(["빌드", "주요 활동", "시작일", "종료일", "이정표"]);
    expect(t.rows[0]).toEqual(["빌드1", "요구사항 분석", "2026.03.02", "2026.04.30", "설계검토회(2026.04.15)"]);
    expect(t.rows[1][4]).toBe("");
    expect(t.rows[2]).toEqual(["주요 마일스톤", "최종 보고회", "2026.12.01", "2026.12.01", "최종 보고회"]);
  });
});

describe("프로젝트 일정 API → SDP 6장", () => {
  let api: Api;
  let pid: string;
  let docId: string;
  type Sec = { chapterNo: string; blocks: { latestRevision: { payload: Record<string, unknown> } | null }[] };
  const ch6 = async () => ((await api.get(`/projects/${pid}/documents/${docId}`).expect(200)).body as { sections: Sec[] }).sections.find((s) => s.chapterNo === "6")!;

  beforeAll(async () => {
    api = await loginClient();
    const c = await createProjectWithDoc(api, "SDP", { name: "일정체계" });
    pid = c.project.id;
    docId = c.doc.id;
  });

  it("일정이 비어 있으면 양식 예시가 그대로 있다", async () => {
    expect(await api.get(`/projects/${pid}/schedule`).expect(200).then((r) => r.body.items)).toEqual([]);
    const payloads = (await ch6()).blocks.map((b) => b.latestRevision?.payload ?? {});
    expect(payloads.some((p) => JSON.stringify(p).includes("YYYY.MM.DD"))).toBe(true);
  });

  it("작업·마일스톤을 추가하면 6장에 간트와 일정 표가 들어간다", async () => {
    await api.post(`/projects/${pid}/schedule`, { kind: "TASK", groupName: "빌드1", name: "요구사항 분석", startDate: "2026-03-02", endDate: "2026-04-30" }).expect(201);
    await api.post(`/projects/${pid}/schedule`, { kind: "MILESTONE", name: "설계검토회", startDate: "2026-04-15" }).expect(201);
    const payloads = (await ch6()).blocks.map((b) => b.latestRevision?.payload ?? {});
    const gantt = payloads.find((p) => p.diagramType === "gantt");
    expect(String(gantt?.mermaidSource)).toContain("설계검토회 :milestone");
    const table = payloads.find((p) => Array.isArray(p.rows) && (p.rows as string[][])[0]?.[1] === "요구사항 분석");
    expect(table).toBeTruthy();
    expect(payloads.some((p) => JSON.stringify(p).includes("YYYY.MM.DD"))).toBe(false);
  });

  it("수정·삭제도 6장에 반영된다", async () => {
    const items = (await api.get(`/projects/${pid}/schedule`).expect(200)).body.items as { id: string; kind: string }[];
    const t = items.find((i) => i.kind === "TASK")!;
    await api.patch(`/projects/${pid}/schedule/${t.id}`, { name: "요구사항 분석·설계" }).expect(200);
    expect(JSON.stringify(await ch6())).toContain("요구사항 분석·설계");
    await api.delete(`/projects/${pid}/schedule/${items.find((i) => i.kind === "MILESTONE")!.id}`).expect(204);
    expect(JSON.stringify(await ch6())).not.toContain(":milestone");
  });

  it("잘못된 입력은 거절한다", async () => {
    await api.post(`/projects/${pid}/schedule`, { kind: "TASK", name: "x", startDate: "2026-05-01", endDate: "2026-04-01" }).expect(422);
    await api.post(`/projects/${pid}/schedule`, { kind: "MILESTONE", name: "x", startDate: "2026-02-30" }).expect(422);
    await api.post(`/projects/${pid}/schedule`, { kind: "MILESTONE", name: " ", startDate: "2026-02-01" }).expect(422);
    await api.patch(`/projects/${pid}/schedule/00000000-0000-4000-8000-000000000000`, { name: "x" }).expect(404);
  });
});
