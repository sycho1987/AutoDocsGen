import fs from "fs";
import path from "path";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { Api, createProjectWithDoc, loginClient, uniq } from "./helpers";
import { makeReportForm } from "./reportForm";
import { testServer } from "./server";

// 일반보고서 경로는 서식이 있어야 응답한다. 실제 서식은 저장소에 없으므로 시험용 서식을 쓴다.
const formDir = makeReportForm();
process.env.REPORT_FORM_DIR = formDir;
afterAll(() => fs.rmSync(formDir, { recursive: true }));

// api/openapi.yaml의 응답 스키마가 실제 응답과 맞는지 본다. 화면의 API 타입(web/src/api/schema.gen.ts)이 이 스키마에서 만들어지므로,
// 서버가 칸 이름·형식을 바꾸고 명세를 고치지 않으면 여기서 실패한다.
// 응답 스키마(application/json)가 있는 GET 경로를 모두 부른다. 경로 변수는 아래에서 만든 자료로 채우고, 채울 수 없는 경로는 건너뛴다.

type Schema = Record<string, any>;
const spec = parse(fs.readFileSync(path.resolve(__dirname, "../../api/openapi.yaml"), "utf8"));
const schemas: Record<string, Schema> = spec.components.schemas;

/** 이 저장소의 명세가 쓰는 범위만 검사한다: type·enum·nullable·$ref·allOf·oneOf·items·properties·required·additionalProperties */
function check(s: Schema | undefined, v: unknown, at: string, errs: string[]): void {
  if (!s || errs.length > 20) return;
  if (s.$ref) return check(schemas[s.$ref.split("/").at(-1)!], v, at, errs);
  if (v === null) {
    if (!s.nullable && !(s.allOf ?? []).some((x: Schema) => x.nullable)) errs.push(`${at}: null`);
    return;
  }
  if (s.allOf) for (const x of s.allOf) check(x, v, at, errs);
  if (s.oneOf) {
    const ok = s.oneOf.some((x: Schema) => {
      const e: string[] = [];
      check(x, v, at, e);
      return e.length === 0;
    });
    if (!ok) errs.push(`${at}: oneOf의 어느 것과도 맞지 않음`);
  }
  if (s.enum && !s.enum.includes(v)) errs.push(`${at}: ${JSON.stringify(v)}는 ${s.enum.join("|")}가 아님`);
  const t = s.type ?? (s.properties || s.additionalProperties ? "object" : undefined);
  if (t === "string" && typeof v !== "string") errs.push(`${at}: 글자가 아님(${typeof v})`);
  if ((t === "number" || t === "integer") && typeof v !== "number") errs.push(`${at}: 숫자가 아님(${typeof v} ${JSON.stringify(v)})`);
  if (t === "boolean" && typeof v !== "boolean") errs.push(`${at}: 참/거짓이 아님`);
  if (t === "array") {
    if (!Array.isArray(v)) errs.push(`${at}: 배열이 아님`);
    else v.slice(0, 30).forEach((x, i) => check(s.items, x, `${at}[${i}]`, errs));
  }
  if (t === "object") {
    if (typeof v !== "object" || Array.isArray(v)) return void errs.push(`${at}: 객체가 아님`);
    const o = v as Record<string, unknown>;
    for (const r of s.required ?? []) if (!(r in o)) errs.push(`${at}.${r}: 없음`);
    for (const [k, x] of Object.entries(o)) {
      if (s.properties?.[k]) check(s.properties[k], x, `${at}.${k}`, errs);
      else if (s.additionalProperties && s.additionalProperties !== true) check(s.additionalProperties, x, `${at}.${k}`, errs);
    }
  }
}

describe("API 응답이 명세의 스키마와 맞는다", () => {
  let api: Api;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    api = await loginClient();
    const { project, doc } = await createProjectWithDoc(api, "SRS", { name: uniq("스키마대조") });
    ids.projectId = project.id;
    ids.documentId = doc.id;
    const dev = uniq("SCH-HW");
    ids.deviceId = (await api.post(`/projects/${project.id}/devices`, { id: dev, name: "대조 CSCI" }).expect(201)).body.id;
    const unit = (await api.post(`/projects/${project.id}/devices/${dev}/units`, { level: "CSC", name: "대조 CSC" }).expect(201)).body;
    ids.unitId = unit.id;
    const req = (await api.post(`/projects/${project.id}/requirements`, { category: "SFR", deviceId: dev, title: "대조 요구사항", description: "본문" }).expect(201)).body;
    const design = (await api.post(`/projects/${project.id}/design-items`, { type: "STRUCTURE", deviceId: dev, description: "대조 설계" }).expect(201)).body;
    await api.post(`/projects/${project.id}/test-cases`, { category: "SFR", deviceId: dev, description: "대조 시험", spec: { steps: [{ procedure: "실행", expected: "표시" }] } }).expect(201);
    await api.post(`/traceability-links`, { projectId: project.id, requirementId: req.id, designId: design.id }).expect(201);
    ids.baselineId = (await api.post(`/projects/${project.id}/requirement-baselines`, { milestone: "SRR" }).expect(201)).body.id;
    ids.versionId = (await api.post(`/documents/${doc.id}/versions`, { changeSummary: "신규 제정" }).expect(201)).body.id;
    const detail = (await api.get(`/projects/${project.id}/documents/${doc.id}`).expect(200)).body;
    const section = detail.sections.find((s: { blocks: unknown[] }) => s.blocks.length) ?? detail.sections[0];
    ids.sectionId = section.id;
    if (section.blocks[0]) ids.blockId = section.blocks[0].id;
    ids.userId = (await api.get("/auth/me").expect(200)).body.id;
  }, 120_000);

  it("응답 스키마가 있는 GET 경로마다 실제 응답이 맞다", async () => {
    const failures: string[] = [];
    const checked: string[] = [];
    for (const [p, item] of Object.entries<Schema>(spec.paths)) {
      const schema = item.get?.responses?.["200"]?.content?.["application/json"]?.schema;
      if (!schema) continue;
      const params = [...p.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
      if (params.some((x) => !ids[x])) continue;
      const url = p.replace(/\{(\w+)\}/g, (_, x: string) => encodeURIComponent(ids[x]));
      const res = await request(testServer).get(`/api/v1${url}`).set("Authorization", `Bearer ${api.token}`);
      if (res.status !== 200) {
        failures.push(`GET ${p}: ${res.status}`);
        continue;
      }
      const errs: string[] = [];
      check(schema, res.body, "응답", errs);
      if (errs.length) failures.push(`GET ${p}\n  ${errs.slice(0, 8).join("\n  ")}`);
      checked.push(p);
    }
    expect(failures).toEqual([]);
    expect(checked.length).toBeGreaterThan(20);
  }, 300_000);
});
