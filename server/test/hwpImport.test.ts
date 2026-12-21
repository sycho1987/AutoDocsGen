import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { extractFromTables, normalizeId } from "../src/services/hwpImport";
import { rhwpAvailable, sniffHwp, type RhwpTable } from "../src/services/rhwp";
import { Api, createProjectWithDoc, loginClient, uniq } from "./helpers";
import { testServer } from "./server";

// 기존 한글 문서(.hwp/.hwpx)에서 CSC/CSU 구성과 요구사항 식별자를 가져온다(rhwp 도구, docs/design/rhwp.md).
// 표 해석(extractFromTables)은 항상, 실제 도구를 쓰는 시험은 도구가 설치된 때만 돈다.

const table = (rows: string[][]): RhwpTable => ({ cells: rows.flatMap((r, row) => r.map((text, col) => ({ row, col, rowSpan: 1, colSpan: 1, text }))) });

describe("한글 표 해석", () => {
  it("식별자를 정리한다(긴 장비명·다른 대시·공백)", () => {
    expect(normalizeId("R–VCS(Validation C2 System)-SFR-001")).toBe("R-VCS-SFR-001");
    expect(normalizeId(" r - srv - sfr - 101 ")).toBe("R-SRV-SFR-101");
  });

  it("구분·명칭·설계식별자 표에서 CSC/CSU와 상위 관계를 읽고, 예시 행은 건너뛴다", () => {
    const r = extractFromTables([
      table([
        ["구분", "명칭", "설계식별자"],
        ["CSC", "데이터 관리 CSC", "D-SRV-SFR-300"],
        ["CSU", "└ 이력 저장 CSU", "D-SRV-SFR-302"],
        ["CSU", "└ 표적 DB 관리 CSU", "D-SRV-SFR-301"],
        ["CSC", "위협 평가 CSC", "D-SRV-SFR-200"],
        ["CSU", "CSU 예시", "D-XXX-001"],
      ]),
    ]);
    expect(r.units.map((u) => [u.level, u.name, u.parentName])).toEqual([
      ["CSC", "데이터 관리 CSC", null],
      ["CSU", "이력 저장 CSU", "데이터 관리 CSC"],
      ["CSU", "표적 DB 관리 CSU", "데이터 관리 CSC"],
      ["CSC", "위협 평가 CSC", null],
    ]);
  });

  it("식별자·요구사항 표에서 요구사항을 읽고, 형식이 다르거나 예시인 식별자는 건너뛴다", () => {
    const r = extractFromTables([
      table([
        ["식별자", "요구사항", "출처"],
        ["R-VCS(Validation C2 System)-SFR-001", "표적을 융합한다", "SDP"],
        ["R–SRV–IEIR-102", "레이다와 연동한다", ""],
        ["R-AAA-SFR-00x", "예시", ""],
        ["REQ-1", "다른 형식", ""],
        ["R-VCS-SFR-001", "중복", ""],
      ]),
      table([
        ["요구사항 식별자", "설계결정사항"],
        ["R-VCS-SFR-009", "무시되는 표"],
      ]),
    ]);
    expect(r.requirements.map((x) => [x.id, x.category])).toEqual([["R-VCS-SFR-001", "SFR"], ["R-SRV-IEIR-102", "IEIR"]]);
    expect(r.warnings.join(" ")).toContain("맞지 않아 건너뛴 요구사항 1건");
  });

  it("읽을 표가 없으면 안내한다", () => {
    expect(extractFromTables([table([["a", "b"], ["1", "2"]])]).warnings.join(" ")).toContain("찾지 못했습니다");
  });

  it("한글 파일 서명을 구분한다", () => {
    expect(sniffHwp(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0]))).toBe("hwp");
    expect(sniffHwp(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0]))).toBe("hwpx");
    expect(sniffHwp(Buffer.from("hello world"))).toBeNull();
  });
});

describe.skipIf(!rhwpAvailable())("한글 문서 가져오기(rhwp 설치됨)", () => {
  let api: Api;
  beforeAll(async () => {
    api = await loginClient();
  });
  const bin = (r: request.Test) =>
    r.buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => cb(null, Buffer.concat(chunks)));
    });
  const upload = (path: string, file: Buffer, fields: Record<string, string> = {}) => {
    let r = request(testServer).post(`/api/v1${path}`).set("Authorization", `Bearer ${api.token}`).attach("file", file, { filename: "x.hwpx" });
    for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
    return r;
  };

  it("우리가 내보낸 SDD(HWPX)를 다른 프로젝트에 가져오면 CSC/CSU가 같은 구조로 생기고, 다시 가져오면 모두 '있음'이다", async () => {
    // 원본: CSCI 1개, CSC 2개, CSU 2개를 가진 프로젝트의 SDD
    const src = await createProjectWithDoc(api, "SDD", { name: uniq("한글원본") });
    const dev = (await api.post(`/projects/${src.project.id}/devices`, { id: uniq("HWPSRC"), name: "원본 CSCI" }).expect(201)).body;
    const csc1 = (await api.post(`/projects/${src.project.id}/devices/${dev.id}/units`, { level: "CSC", name: "한글가져오기 CSC가" }).expect(201)).body;
    await api.post(`/projects/${src.project.id}/devices/${dev.id}/units`, { level: "CSC", name: "한글가져오기 CSC나" }).expect(201);
    await api.post(`/projects/${src.project.id}/devices/${dev.id}/units`, { level: "CSU", name: "한글가져오기 CSU다", parentUnitId: csc1.id }).expect(201);
    // CSCI별 SDD(구성표가 SDD 3.1에 자동으로 들어간다)를 만들어 내보낸다.
    await api.post(`/projects/${src.project.id}/documents/instances`, { documentTypeCode: "SDD", deviceId: dev.id }).expect(201);
    const docs = (await api.get(`/projects/${src.project.id}/documents`).expect(200)).body as { id: string; documentTypeCode: string; deviceId: string | null }[];
    const csciDoc = docs.find((d) => d.documentTypeCode === "SDD" && d.deviceId === dev.id)!;
    const file = (await bin(request(testServer).get(`/api/v1/documents/${csciDoc.id}/hwpx`).set("Authorization", `Bearer ${api.token}`)).expect(200)).body as Buffer;
    expect(sniffHwp(file)).toBe("hwpx");

    // 대상: 빈 프로젝트의 CSCI
    const dst = await createProjectWithDoc(api, "SDD", { name: uniq("한글대상") });
    const target = (await api.post(`/projects/${dst.project.id}/devices`, { id: uniq("HWPDST"), name: "대상 CSCI" }).expect(201)).body;

    const preview = (await upload(`/projects/${dst.project.id}/hwp-import/preview`, file, { deviceId: target.id }).expect(200)).body as { units: { level: string; name: string; status: string }[]; format: string };
    expect(preview.format).toBe("hwpx");
    expect(preview.units.map((u) => `${u.level}:${u.name}:${u.status}`)).toEqual(
      expect.arrayContaining(["CSC:한글가져오기 CSC가:new", "CSC:한글가져오기 CSC나:new", "CSU:한글가져오기 CSU다:new"])
    );
    // 미리보기는 저장하지 않는다
    expect((await api.get(`/projects/${dst.project.id}/devices/${target.id}/units`).expect(200)).body).toHaveLength(0);

    const done = (await upload(`/projects/${dst.project.id}/hwp-import`, file, { deviceId: target.id }).expect(201)).body as { added: { units: number } };
    expect(done.added.units).toBe(3);
    const units = (await api.get(`/projects/${dst.project.id}/devices/${target.id}/units`).expect(200)).body as { level: string; name: string; parentUnitId: string | null; designIdentifier: string }[];
    expect(units.map((u) => u.name).sort()).toEqual(["한글가져오기 CSC가", "한글가져오기 CSC나", "한글가져오기 CSU다"]);
    const csu = units.find((u) => u.level === "CSU")!;
    expect(units.find((u) => u.id === csu.parentUnitId)?.name).toBe("한글가져오기 CSC가");
    expect(units.every((u) => u.designIdentifier.startsWith("D-"))).toBe(true); // 이 프로젝트의 규칙대로 설계식별자 부여

    // 같은 파일을 다시: 새로 생기는 것이 없다
    const again = (await upload(`/projects/${dst.project.id}/hwp-import`, file, { deviceId: target.id }).expect(201)).body as { added: { units: number } };
    expect(again.added.units).toBe(0);
  }, 180_000);

  it("SRS의 요구사항 표(식별자·요구사항)를 읽어 요구사항으로 더하고, 이미 있으면 '있음'으로 건너뛴다", async () => {
    const src = await createProjectWithDoc(api, "SRS", { name: uniq("한글요구원본") });
    const detail = (await api.get(`/projects/${src.project.id}/documents/${src.doc.id}`).expect(200)).body as { sections: { id: string; chapterNo: string }[] };
    // 내용 제한이 없는 절을 찾아 요구사항 표를 만든다.
    let saved = false;
    for (const sec of detail.sections) {
      const r = await api.post(`/sections/${sec.id}/blocks`, { blockType: "TABLE", scope: "LOCAL", orderIndex: 90 });
      if (r.status !== 201) continue;
      const id1 = `R-HWPQ-SFR-${String(Math.floor(Math.random() * 900) + 100)}`;
      const id2 = `R-HWPQ-IEIR-${String(Math.floor(Math.random() * 900) + 100)}`;
      await api.post(`/blocks/${r.body.id}/revisions`, { payload: { caption: "요구사항", columns: ["식별자", "요구사항", "출처"], rows: [[id1, "한글 가져오기 시험 요구사항 하나", "SDP"], [id2, "한글 가져오기 시험 요구사항 둘", "SDP"]] } }).expect(201);
      saved = true;
      var ids = [id1, id2];
      break;
    }
    expect(saved).toBe(true);
    const file = (await bin(request(testServer).get(`/api/v1/documents/${src.doc.id}/hwpx`).set("Authorization", `Bearer ${api.token}`)).expect(200)).body as Buffer;
    const dst = await createProjectWithDoc(api, "SDD", { name: uniq("한글요구대상") });
    const preview = (await upload(`/projects/${dst.project.id}/hwp-import/preview`, file).expect(200)).body as { requirements: { id: string; status: string; category: string }[] };
    expect(preview.requirements.map((r) => `${r.id}:${r.status}:${r.category}`)).toEqual(expect.arrayContaining([`${ids![0]}:new:SFR`, `${ids![1]}:new:IEIR`]));
    const done = (await upload(`/projects/${dst.project.id}/hwp-import`, file).expect(201)).body as { added: { requirements: number } };
    expect(done.added.requirements).toBe(2);
    const rows = (await api.get(`/projects/${dst.project.id}/requirements`).expect(200)).body as { id: string; title: string }[];
    expect(rows.find((r) => r.id === ids![0])?.title).toContain("한글 가져오기 시험 요구사항 하나"); // 요구사항명은 제목 칸에 들어간다
    // 같은 프로젝트에서 다시: 있음 → 추가 0. 다른 프로젝트에서: 식별자가 이미 쓰이고 있어 충돌 → 건너뜀
    const again = (await upload(`/projects/${dst.project.id}/hwp-import`, file).expect(201)).body as { added: { requirements: number } };
    expect(again.added.requirements).toBe(0);
    const third = await createProjectWithDoc(api, "SDD", { name: uniq("한글요구제3") });
    const conflict = (await upload(`/projects/${third.project.id}/hwp-import/preview`, file).expect(200)).body as { requirements: { status: string }[] };
    expect(conflict.requirements.every((r) => r.status === "conflict")).toBe(true);
  }, 180_000);

  it("한글 파일이 아니면 거절하고, 다른 프로젝트의 CSCI는 쓸 수 없다", async () => {
    const p = await createProjectWithDoc(api, "SDD", { name: uniq("한글거절") });
    await request(testServer).post(`/api/v1/projects/${p.project.id}/hwp-import/preview`).set("Authorization", `Bearer ${api.token}`).attach("file", Buffer.from("not a hwp file"), { filename: "a.hwp" }).expect(422);
    const other = await createProjectWithDoc(api, "SDD", { name: uniq("한글다른") });
    const dev = (await api.post(`/projects/${other.project.id}/devices`, { id: uniq("OTHERDEV"), name: "다른" }).expect(201)).body;
    const pk = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]);
    await upload(`/projects/${p.project.id}/hwp-import/preview`, pk, { deviceId: dev.id }).expect(422);
  });
});
