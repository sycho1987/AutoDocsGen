import { beforeAll, describe, expect, it, vi } from "vitest";
import { pool } from "../src/db";
import { refreshRequirementDocs } from "../src/services/requirementDocs";
import { Api, createProjectWithDoc, loginClient, uniq } from "./helpers";

// 요구사항 자료 → 문서 반영: 문서마다 한 트랜잭션, 실패한 문서는 화면에 알리고 다시 반영할 수 있다, 프로젝트마다 한 번에 하나(겹치면 합친다).
describe("요구사항 자료의 문서 반영", () => {
  let api: Api;
  let pid: string;
  let srsId: string;
  let ssrsId: string;
  const dev = uniq("SYNC-HW");

  /** 그 글자가 들어 있는 문서(작성 중인 블록·절 제목 기준) */
  const docsWith = async (term: string) =>
    new Set(((await api.get(`/projects/${pid}/search?q=${encodeURIComponent(term)}`).expect(200)).body.hits as { kind: string; documentId?: string }[])
      .filter((h) => h.kind === "document")
      .map((h) => h.documentId));

  beforeAll(async () => {
    api = await loginClient();
    const made = await createProjectWithDoc(api, "SRS", { name: "반영실패체계" });
    pid = made.project.id;
    srsId = made.doc.id;
    await api.put(`/projects/${pid}/documents`, [{ documentTypeCode: "SRS", status: "PLANNED" }, { documentTypeCode: "SSRS", status: "PLANNED" }]).expect(200);
    const docs = (await api.get(`/projects/${pid}/documents`).expect(200)).body as { id: string; documentTypeCode: string }[];
    ssrsId = docs.find((d) => d.documentTypeCode === "SSRS")!.id;
    await api.post(`/projects/${pid}/devices`, { id: dev, name: "반영 CSCI", idCode: uniq("Y").replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(0, 10) }).expect(201);
  });

  it("겹쳐 온 반영 요청은 아직 시작하지 않은 한 번으로 합친다", async () => {
    const a = refreshRequirementDocs(pid);
    const b = refreshRequirementDocs(pid);
    const c = refreshRequirementDocs(pid);
    expect(b).toBe(a);
    expect(c).toBe(a);
    await a;
    const d = refreshRequirementDocs(pid); // 끝난 뒤에 온 요청은 새 반영
    expect(d).not.toBe(a);
    await d;
  });

  it("동시에 저장한 요구사항이 모두 문서에 들어간다", async () => {
    const [x, y] = await Promise.all([
      api.post(`/projects/${pid}/requirements`, { category: "SFR", deviceId: dev, title: uniq("동시저장가"), description: "가" }).expect(201),
      api.post(`/projects/${pid}/requirements`, { category: "SFR", deviceId: dev, title: uniq("동시저장나"), description: "나" }).expect(201),
    ]);
    expect(await docsWith(x.body.title)).toContain(srsId);
    expect(await docsWith(y.body.title)).toContain(srsId);
  });

  it("식별자를 비우고 동시에 만들어도 번호가 겹치지 않는다(요구사항·설계·시험)", async () => {
    const many = <T>(n: number, make: (i: number) => Promise<T>) => Promise.all(Array.from({ length: n }, (_, i) => make(i)));
    const reqs = await many(5, (i) => api.post(`/projects/${pid}/requirements`, { category: "SFR", deviceId: dev, title: `동시 ${i}` }).expect(201));
    const designs = await many(3, (i) => api.post(`/projects/${pid}/design-items`, { type: "STRUCTURE", deviceId: dev, description: `동시 설계 ${i}` }).expect(201));
    const tests = await many(3, (i) => api.post(`/projects/${pid}/test-cases`, { category: "SFR", deviceId: dev, description: `동시 시험 ${i}` }).expect(201));
    for (const list of [reqs, designs, tests]) expect(new Set(list.map((r) => r.body.id)).size).toBe(list.length);
  });

  it("한 문서의 반영이 실패해도 나머지는 반영하고, 실패한 문서를 알리며 다시 반영하면 사라진다", async () => {
    const sw = (await api.post(`/projects/${pid}/requirements`, { category: "SFR", deviceId: dev, title: uniq("소프트웨어요구"), description: "SW" }).expect(201)).body;
    const sys = (await api.post(`/projects/${pid}/requirements`, { category: "SFR", title: uniq("체계요구"), description: "체계" }).expect(201)).body;
    expect((await api.get(`/projects/${pid}/requirement-sync`).expect(200)).body.failures).toEqual([]);

    // 화면을 거치지 않고 자료만 바꾼 뒤, 첫 문서의 트랜잭션을 열지 못하게 해서 다시 반영한다
    const swTitle = uniq("바뀐SW");
    const sysTitle = uniq("바뀐체계");
    await pool.query(`UPDATE requirement_items SET title = $1 WHERE id = $2`, [swTitle, sw.id]);
    await pool.query(`UPDATE requirement_items SET title = $1 WHERE id = $2`, [sysTitle, sys.id]);
    const quiet = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    // pg의 pool.query도 안에서 connect(콜백)를 부르므로, 트랜잭션을 여는 첫 connect()(인자 없음)만 실패시킨다
    const connect = pool.connect.bind(pool) as (...args: unknown[]) => unknown;
    let refused = false;
    const spy = vi.spyOn(pool, "connect").mockImplementation(((...args: unknown[]) => {
      if (args.length === 0 && !refused) {
        refused = true;
        return Promise.reject(new Error("연결 실패(시험)"));
      }
      return connect(...args);
    }) as typeof pool.connect);
    let failures: { documentId: string; documentTypeCode: string; at: string }[];
    try {
      failures = (await api.post(`/projects/${pid}/requirement-sync`).expect(200)).body.failures;
    } finally {
      spy.mockRestore();
      quiet.mockRestore();
    }
    expect(failures).toHaveLength(1);
    const failed = failures[0];
    expect([srsId, ssrsId]).toContain(failed.documentId);
    expect(JSON.stringify(failures)).not.toContain("연결 실패"); // 원문 오류는 화면에 싣지 않는다
    const [okDoc, okTitle, badTitle] = failed.documentId === srsId ? [ssrsId, sysTitle, swTitle] : [srsId, swTitle, sysTitle];
    expect(await docsWith(okTitle)).toContain(okDoc); // 다른 문서는 반영됐다
    expect(await docsWith(badTitle)).not.toContain(failed.documentId); // 실패한 문서는 되돌렸다
    expect((await api.get(`/projects/${pid}/requirement-sync`).expect(200)).body.failures).toEqual(failures);

    // 다시 반영하면 실패가 사라지고 두 문서 모두 지금 자료가 된다
    expect((await api.post(`/projects/${pid}/requirement-sync`).expect(200)).body.failures).toEqual([]);
    expect(await docsWith(swTitle)).toContain(srsId);
    expect(await docsWith(sysTitle)).toContain(ssrsId);
  });
});

describe("예전 시험 구성도 캡션 고치기", () => {
  it("처음 넣은 그대로인 구성도의 '시험 시험' 캡션만 다음 반영 때 고친다", async () => {
    const api = await loginClient();
    const { project, doc } = await createProjectWithDoc(api, "STD", { name: "캡션정리체계" });
    const pid = project.id as string;
    const dev = uniq("CAP-HW");
    await api.post(`/projects/${pid}/devices`, { id: dev, name: "캡션 CSCI", idCode: uniq("C").replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(0, 10) }).expect(201);
    const spec = { steps: [{ procedure: "실행한다.", expected: "표시" }] };
    await api.post(`/projects/${pid}/test-cases`, { category: "SFR", deviceId: dev, description: "경보 표시 시험", spec }).expect(201);
    await api.post(`/projects/${pid}/test-cases`, { category: "SFR", deviceId: dev, description: "상황도 시험", spec }).expect(201);
    const figures = async () =>
      (
        await pool.query(
          `SELECT r.id, r.block_id AS "blockId", r.payload FROM document_sections ds JOIN section_block_bindings sbb ON sbb.section_id = ds.id
           JOIN content_block_revisions r ON r.block_id = sbb.block_id WHERE ds.project_document_id = $1 AND ds.generated_kind = 'test-pre-fig' ORDER BY ds.chapter_no, r.revision_no`,
          [doc.id]
        )
      ).rows as { id: string; blockId: string; payload: { caption: string } }[];
    const [a, b] = await figures();
    expect(a.payload.caption).toBe("경보 표시 시험 하드웨어/소프트웨어 구성도");
    // 0.15.4 전의 캡션으로 되돌려 두고, 둘째 도식은 사람이 고친 것으로 만든다
    for (const f of [a, b]) await pool.query(`UPDATE content_block_revisions SET payload = $1 WHERE id = $2`, [{ ...f.payload, caption: f.payload.caption.replace("시험 하드웨어", "시험 시험 하드웨어") }, f.id]);
    await api.post(`/blocks/${b.blockId}/revisions`, { payload: { ...b.payload, caption: "상황도 시험 시험 하드웨어/소프트웨어 구성도" } }).expect(201);

    await api.post(`/projects/${pid}/requirement-sync`).expect(200);
    const after = await figures();
    expect(after.find((f) => f.id === a.id)!.payload.caption).toBe("경보 표시 시험 하드웨어/소프트웨어 구성도");
    expect(after.filter((f) => f.blockId === b.blockId).at(-1)!.payload.caption).toBe("상황도 시험 시험 하드웨어/소프트웨어 구성도"); // 사람이 고친 것은 그대로
  });
});
