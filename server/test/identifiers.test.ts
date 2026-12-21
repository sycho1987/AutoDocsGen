import { beforeAll, describe, expect, it } from "vitest";
import { pool } from "../src/db";
import { DEFAULT_RULES, deviceToken, formatId, FUNCTION_CODES, normalizeRules, parseId, pickNumber, systemToken, validateRules } from "../src/services/identifiers";
import { Api, loginClient, uniq } from "./helpers";

describe("식별자 규칙 (순수 함수)", () => {
  it("형식을 만들고 다시 해석한다", () => {
    const id = formatId(DEFAULT_RULES, "requirement", "SRV", "SFR", 101);
    expect(id).toBe("R-SRV-SFR-101");
    expect(parseId(DEFAULT_RULES, id)).toEqual({ prefix: "R", token: "SRV", category: "SFR", n: 101 });
    expect(formatId(DEFAULT_RULES, "test", "SRV", "IEIR", 7)).toBe("T-SRV-IEIR-007");
    expect(parseId(DEFAULT_RULES, "R-SRV-XXX-001")).toBeNull(); // 모르는 기능구분
    expect(parseId(DEFAULT_RULES, "R-1")).toBeNull();
    const under = normalizeRules({ prefixes: { requirement: "RQ" }, separator: "_" });
    expect(formatId(under, "requirement", "SRV", "SFR", 1)).toBe("RQ_SRV_SFR_001");
    expect(parseId(under, "RQ_SRV_SFR_001")?.n).toBe(1);
  });

  it("장비명: 체계 약어는 괄호 앞, CSCI 약어는 지정값 또는 식별자의 첫 마디", () => {
    expect(systemToken("VCS(Validation C2 System)")).toBe("VCS");
    expect(systemToken(null)).toBe("SYS");
    expect(deviceToken({ id: "VAL-HW-001" })).toBe("VAL");
    expect(deviceToken({ id: "VAL-HW-001", idCode: "SRV" })).toBe("SRV");
  });

  it("일련번호: 구간(백자리)의 가장 작은 빈 번호, 가득 차면 다른 구간의 빈 번호, 모두 차면 409", () => {
    expect(pickNumber(new Set(), 0)).toBe(1);
    expect(pickNumber(new Set([201, 202]), 2)).toBe(203);
    const full = new Set(Array.from({ length: 99 }, (_, i) => 100 + 1 + i));
    expect(pickNumber(full, 1)).toBe(1); // 1xx 구간이 차서 001부터 빈 번호
    expect(() => pickNumber(new Set(Array.from({ length: 999 }, (_, i) => i + 1)), 0)).toThrow(/모두 사용 중/);
  });

  it("규칙 검증: 접두어는 영문 대문자 1~4자이고 서로 달라야 한다", () => {
    expect(() => validateRules(normalizeRules({ prefixes: { requirement: "r" } }))).toThrow();
    expect(() => validateRules(normalizeRules({ prefixes: { requirement: "D" } }))).toThrow(/서로 달라야/);
    expect(() => validateRules(DEFAULT_RULES)).not.toThrow();
  });
});

describe("식별자 규칙 API", () => {
  let api: Api;
  let pid: string;
  const suffix = Date.now().toString(36).toUpperCase().slice(-4);
  const SRV = `S${suffix}`;
  const CON = `C${suffix}`;
  const D1 = uniq("IDV-SRV");
  const D2 = uniq("IDV-CON");
  const unit = async (deviceId: string, level: "CSC" | "CSU", name: string, parentUnitId?: string) =>
    (await api.post(`/projects/${pid}/devices/${deviceId}/units`, { level, name, ...(parentUnitId ? { parentUnitId } : {}) }).expect(201)).body as { id: string; designIdentifier: string };

  beforeAll(async () => {
    api = await loginClient();
    pid = (await api.post("/projects", { name: uniq("식별자"), deviceAbbr: `T${suffix}(Test System)` }).expect(201)).body.id;
    await api.post(`/projects/${pid}/devices`, { id: D1, name: "서버", idCode: SRV }).expect(201);
    await api.post(`/projects/${pid}/devices`, { id: D2, name: "콘솔", idCode: CON }).expect(201);
  });

  it("CSCI 약어는 프로젝트 안에서 유일하고 영문 대문자·숫자만 쓴다", async () => {
    await api.post(`/projects/${pid}/devices`, { id: uniq("X"), name: "중복", idCode: SRV }).expect(409);
    await api.post(`/projects/${pid}/devices`, { id: uniq("X"), name: "소문자", idCode: "srv" }).expect(422);
    const rules = (await api.get(`/projects/${pid}/id-rules`).expect(200)).body;
    expect(rules.functionCodes.map((f: { code: string }) => f.code)).toEqual(["SFR", "IEIR", "IDR", "SSR", "ECRR", "SQR", "ETR"]);
    expect(rules.devices.find((d: { deviceId: string }) => d.deviceId === D1).effectiveCode).toBe(SRV);
    expect(rules.systemToken).toBe(`T${suffix}`);
  });

  it("화면이 쓰는 약어(code·autoCode)와 기능구분 목록을 서버가 내려 준다(규칙은 서버 하나)", async () => {
    const auto = (await api.post(`/projects/${pid}/devices`, { id: `ab-${suffix.toLowerCase()}-01`, name: "약어 없음" }).expect(201)).body;
    expect(auto).toMatchObject({ idCode: null, code: `AB`, autoCode: "AB" });
    const devices = (await api.get(`/projects/${pid}/devices`).expect(200)).body as { id: string; code: string; autoCode: string }[];
    expect(devices.find((d) => d.id === D1)).toMatchObject({ code: SRV, autoCode: deviceToken({ id: D1 }) });
    const renamed = (await api.patch(`/projects/${pid}/devices/${auto.id}`, { idCode: `N${suffix}` }).expect(200)).body;
    expect(renamed).toMatchObject({ code: `N${suffix}`, autoCode: "AB" });
    const meta = (await api.get(`/projects/${pid}/requirement-meta`).expect(200)).body;
    expect(meta.functionCodes).toEqual(FUNCTION_CODES.map(({ code, label }) => ({ code, label })));
  });

  it("CSC/CSU를 만들면 설계식별자가 백자리=CSC·일자리=CSU로 자동 부여되고 설계 항목이 생긴다", async () => {
    const csc1 = await unit(D1, "CSC", "표적 융합");
    const csu1 = await unit(D1, "CSU", "궤적 갱신", csc1.id);
    const csu2 = await unit(D1, "CSU", "표적 연관", csc1.id);
    const csc2 = await unit(D1, "CSC", "위협 평가");
    const csu3 = await unit(D1, "CSU", "위협 점수", csc2.id);
    expect([csc1, csu1, csu2, csc2, csu3].map((u) => u.designIdentifier)).toEqual([`D-${SRV}-SFR-100`, `D-${SRV}-SFR-101`, `D-${SRV}-SFR-102`, `D-${SRV}-SFR-200`, `D-${SRV}-SFR-201`]);
    const designs = (await api.get(`/projects/${pid}/design-items`).expect(200)).body as { id: string; type: string; softwareUnitId: string; deviceId: string }[];
    expect(designs.find((d) => d.id === `D-${SRV}-SFR-101`)).toMatchObject({ type: "STRUCTURE", softwareUnitId: csu1.id, deviceId: D1 });
    // 다른 CSCI는 번호를 따로 센다
    const other = await unit(D2, "CSC", "화면");
    expect(other.designIdentifier).toBe(`D-${CON}-SFR-100`);
    // 구성을 지우면 추적 연결이 없는 구조 설계 항목도 함께 지워진다
    await api.delete(`/units/${csu2.id}`).expect(204);
    expect(((await api.get(`/projects/${pid}/design-items`).expect(200)).body as { id: string }[]).some((d) => d.id === `D-${SRV}-SFR-102`)).toBe(false);
    // 지운 번호는 다시 쓴다(가장 작은 빈 번호)
    expect((await unit(D1, "CSU", "표적 연관 2", csc1.id)).designIdentifier).toBe(`D-${SRV}-SFR-102`);
  });

  it("요구사항·시험은 id를 생략하면 CSCI·CSC·기능구분에 맞는 다음 번호가 붙는다(구성 연결은 선택)", async () => {
    const units = (await api.get(`/projects/${pid}/devices/${D1}/units`).expect(200)).body as { id: string; level: string; name: string }[];
    const csc1 = units.find((u) => u.name === "표적 융합")!;
    const csc2 = units.find((u) => u.name === "위협 평가")!;
    const post = (path: string, body: object) => api.post(`/projects/${pid}/${path}`, body).expect(201).then((r) => r.body as { id: string; deviceId: string | null; softwareUnitId: string | null });
    const a = await post("requirements", { category: "SFR", softwareUnitId: csc1.id });
    const b = await post("requirements", { category: "SFR", softwareUnitId: csc1.id });
    const c = await post("requirements", { category: "SFR", softwareUnitId: csc2.id });
    const d = await post("requirements", { category: "SFR", deviceId: D1 }); // CSCI 직속 → 001
    const e = await post("requirements", { category: "IEIR", deviceId: D1 });
    const sys = await post("requirements", { category: "SFR" }); // 체계 수준
    expect([a.id, b.id, c.id, d.id, e.id]).toEqual([`R-${SRV}-SFR-101`, `R-${SRV}-SFR-102`, `R-${SRV}-SFR-201`, `R-${SRV}-SFR-001`, `R-${SRV}-IEIR-001`]);
    expect(sys.id).toBe(`R-T${suffix}-SFR-001`);
    expect(a.deviceId).toBe(D1); // CSC만 지정해도 CSCI가 따라온다
    const t = await post("test-cases", { category: "SFR", softwareUnitId: csc1.id });
    expect(t.id).toBe(`T-${SRV}-SFR-101`);
    // 추천 API는 저장하지 않고 다음 번호를 알려 준다
    const next = (await api.get(`/projects/${pid}/identifiers/next?kind=requirement&category=SFR&unitId=${csc1.id}`).expect(200)).body;
    expect(next.id).toBe(`R-${SRV}-SFR-103`);
    // 직접 입력한 식별자도 받아들인다(점검에서 위반으로 알려 준다)
    await api.post(`/projects/${pid}/requirements`, { id: uniq("R-FREE"), category: "SQR" }).expect(201);
  });

  it("다른 프로젝트의 CSCI·CSC/CSU를 담당으로 지정할 수 없다", async () => {
    const other = (await api.post("/projects", { name: uniq("다른") }).expect(201)).body.id;
    const od = uniq("OTH");
    await api.post(`/projects/${other}/devices`, { id: od, name: "다른 장비" }).expect(201);
    await api.post(`/projects/${pid}/requirements`, { category: "SFR", deviceId: od }).expect(422);
    // CSC가 선택한 CSCI에 속하지 않으면 거절
    const csc = (await api.get(`/projects/${pid}/devices/${D2}/units`).expect(200)).body[0] as { id: string };
    await api.post(`/projects/${pid}/requirements`, { category: "SFR", deviceId: D1, softwareUnitId: csc.id }).expect(422);
  });

  it("규칙 점검: 형식·장비명·기능구분 위반을 알려 준다", async () => {
    const res = (await api.get(`/projects/${pid}/identifiers/check`).expect(200)).body as { total: number; violations: { id: string; reason: string }[] };
    expect(res.violations.some((v) => v.id.startsWith("R-FREE") && /형식/.test(v.reason))).toBe(true);
    expect(res.violations.some((v) => v.id.startsWith("R-S") && /SFR/.test(v.id))).toBe(false); // 규칙대로 부여한 것은 위반이 아니다
    // 기능구분을 바꾸면 식별자의 기능구분과 어긋난다
    const first = (await api.get(`/projects/${pid}/requirements`).expect(200)).body.find((r: { id: string }) => r.id === `R-${SRV}-SFR-001`);
    await api.patch(`/projects/${pid}/requirements/${first.id}`, { category: "IDR" }).expect(200);
    const again = (await api.get(`/projects/${pid}/identifiers/check`).expect(200)).body as { violations: { id: string; reason: string }[] };
    expect(again.violations.find((v) => v.id === first.id)?.reason).toMatch(/IDR/);
  });

  it("규칙을 바꾸면 SRS·SDD·STD의 식별자 형식 표가 갱신된다", async () => {
    await api.put(`/projects/${pid}/documents`, [{ documentTypeCode: "SRS", status: "PLANNED" }, { documentTypeCode: "SDD", status: "PLANNED" }, { documentTypeCode: "STD", status: "PLANNED" }]).expect(200);
    const docs = (await api.get(`/projects/${pid}/documents`).expect(200)).body as { id: string; documentTypeCode: string }[];
    const tableOf = async (code: string, chapter: string) => {
      const d = docs.find((x) => x.documentTypeCode === code)!;
      const detail = (await api.get(`/projects/${pid}/documents/${d.id}`).expect(200)).body as { sections: { chapterNo: string; blocks: { latestRevision: { payload: { rows?: string[][]; generator?: unknown } } }[] }[] };
      return detail.sections.find((s) => s.chapterNo === chapter)!.blocks.map((b) => b.latestRevision.payload);
    };
    const before = JSON.stringify(await tableOf("SRS", "1.2.3.1"));
    expect(before).toContain(SRV);
    expect(before).toContain("R-");
    expect(JSON.stringify(await tableOf("STD", "1.2.3.1"))).toContain("T-");
    const fn = JSON.stringify(await tableOf("SDD", "1.2.3.1.1"));
    expect(fn).toContain("SFR");
    expect(fn).toContain("ETR");
    await api.put(`/projects/${pid}/id-rules`, { prefixes: { requirement: "RQ", design: "D", test: "T" }, separator: "-" }).expect(200);
    const after = JSON.stringify(await tableOf("SRS", "1.2.3.1"));
    expect(after).toContain("RQ-");
    await api.put(`/projects/${pid}/id-rules`, { prefixes: { requirement: "R", design: "R", test: "T" }, separator: "-" }).expect(422);
    await api.put(`/projects/${pid}/id-rules`, { prefixes: { requirement: "R", design: "D", test: "T" }, separator: "-" }).expect(200); // 되돌린다
  });

  it("일괄 재부여: 계획을 보여 주고, 실행하면 모든 식별자가 규칙에 맞고 연결이 따라간다", async () => {
    // 규칙과 맞지 않는 식별자와 연결을 만든다
    const reqId = uniq("OLD-R");
    const designId = uniq("OLD-D");
    const testId = uniq("OLD-T");
    await api.post(`/projects/${pid}/requirements`, { id: reqId, category: "SSR", description: "옛 식별자", deviceId: D2 }).expect(201);
    await api.post(`/projects/${pid}/design-items`, { id: designId, type: "INTERFACE", category: "SSR", deviceId: D2 }).expect(201);
    await api.post(`/projects/${pid}/test-cases`, { id: testId, deviceId: D2 }).expect(201);
    const child = uniq("OLD-RC");
    await api.post(`/projects/${pid}/requirements`, { id: child, category: "SSR", parentRequirementId: reqId }).expect(201);
    const link = (await api.post("/traceability-links", { requirementId: reqId, designId, testId }).expect(201)).body as { id: string };

    const preview = (await api.post(`/projects/${pid}/identifiers/renumber`, {}).expect(200)).body as { applied: boolean; changes: { kind: string; oldId: string; newId: string }[] };
    expect(preview.applied).toBe(false);
    expect(preview.changes.find((c) => c.oldId === reqId)?.newId).toBe(`R-${CON}-SSR-001`);
    expect(preview.changes.find((c) => c.oldId === designId)?.newId).toBe(`D-${CON}-SSR-001`);
    expect(((await api.get(`/projects/${pid}/requirements`).expect(200)).body as { id: string }[]).some((r) => r.id === reqId)).toBe(true); // 미리보기는 저장하지 않는다

    const applied = (await api.post(`/projects/${pid}/identifiers/renumber`, { apply: true }).expect(200)).body as { applied: boolean };
    expect(applied.applied).toBe(true);
    const check = (await api.get(`/projects/${pid}/identifiers/check`).expect(200)).body as { violations: unknown[] };
    expect(JSON.stringify(check.violations)).toBe("[]");
    const reqs = (await api.get(`/projects/${pid}/requirements`).expect(200)).body as { id: string; parentRequirementId: string | null }[];
    expect(reqs.some((r) => r.id === reqId || r.id === child)).toBe(false);
    const newChild = reqs.find((r) => r.parentRequirementId === `R-${CON}-SSR-001`);
    expect(newChild).toBeTruthy(); // 하위 요구사항의 상위 참조가 따라갔다
    const links = (await api.get(`/projects/${pid}/traceability-links`).expect(200)).body as { id: string; requirementId: string; designId: string; testId: string }[];
    expect(links.find((l) => l.id === link.id)).toMatchObject({ requirementId: `R-${CON}-SSR-001`, designId: `D-${CON}-SSR-001`, testId: `T-${CON}-SSR-001` });
    // 다시 실행하면 바꿀 것이 없다(멱등)
    const again = (await api.post(`/projects/${pid}/identifiers/renumber`, { apply: true }).expect(200)).body as { applied: boolean; changes: unknown[] };
    expect(again).toMatchObject({ applied: false, changes: [] });
    // 구성 단위의 설계식별자도 규칙대로다
    const units = (await pool.query(`SELECT design_identifier AS d FROM software_units su JOIN devices dv ON dv.id = su.device_id WHERE dv.project_id = $1`, [pid])).rows as { d: string }[];
    expect(units.every((u) => /^D-[A-Z0-9]+-SFR-\d{3}$/.test(u.d))).toBe(true);
  });

  it("CSCI별 현황은 체계 수준과 CSCI의 요구사항·설계·시험 수를 보여 준다", async () => {
    const rows = (await api.get(`/projects/${pid}/traceability-summary`).expect(200)).body as { deviceId: string | null; requirements: number; designs: number; tests: number; gaps: number }[];
    expect(rows[0].deviceId).toBeNull();
    const srv = rows.find((r) => r.deviceId === D1)!;
    expect(srv.requirements).toBeGreaterThanOrEqual(5);
    expect(srv.designs).toBeGreaterThanOrEqual(4);
    expect(srv.gaps).toBeLessThanOrEqual(srv.requirements);
  });
});
