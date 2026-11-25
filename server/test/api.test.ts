import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { testServer } from "./server";
import { pool } from "../src/db";
import { addTextBlock, Api, PNG_1X1, OVERRIDE_APPROVAL, createProjectWithDoc, getDocumentDetail, loginClient, uniq } from "./helpers";

let api: Api;
beforeAll(async () => {
  api = await loginClient();
});

describe("인증", () => {
  it("올바른 계정으로 로그인하면 토큰과 사용자 정보를 돌려준다", async () => {
    const res = await request(testServer).post("/api/v1/auth/login").send({ email: "dev@autodocsgen.local", password: "dev1234" }).expect(200);
    expect(res.body.accessToken).toBeTruthy();
    expect(res.body.user).toMatchObject({ email: "dev@autodocsgen.local", role: "ADMIN" });
  });

  it("비밀번호가 틀리면 401", async () => {
    const res = await request(testServer).post("/api/v1/auth/login").send({ email: "dev@autodocsgen.local", password: "wrong" }).expect(401);
    expect(res.body).toMatchObject({ title: "Unauthorized", status: 401 });
  });

  it("형식이 잘못된 요청은 422와 zod 이슈 목록을 돌려준다", async () => {
    const res = await request(testServer).post("/api/v1/auth/login").send({ email: "not-an-email" }).expect(422);
    expect(res.body.title).toBe("Validation failed");
    expect(Array.isArray(res.body.errors)).toBe(true);
  });

  it("토큰 없이 보호된 경로를 부르면 401", async () => {
    await request(testServer).get("/api/v1/projects").expect(401);
  });

  it("없는 경로는 404 JSON", async () => {
    const res = await request(testServer).get("/no-such-path").expect(404);
    expect(res.body).toMatchObject({ title: "Not Found", status: 404 });
  });
});

describe("프로젝트", () => {
  it("생성·조회·수정·삭제", async () => {
    const created = (await api.post("/projects", { name: uniq("P"), modelNo: "AAC-1" }).expect(201)).body;
    expect(created).toMatchObject({ modelNo: "AAC-1" });

    expect((await api.get(`/projects/${created.id}`).expect(200)).body.id).toBe(created.id);
    const patched = (await api.patch(`/projects/${created.id}`, { managingOrg: "방위사업청 000팀" }).expect(200)).body;
    expect(patched.managingOrg).toBe("방위사업청 000팀");

    await api.delete(`/projects/${created.id}`).expect(204);
    await api.get(`/projects/${created.id}`).expect(404);
  });

  it("이름이 비면 422, 수정할 필드가 없으면 422, 없는 프로젝트는 404", async () => {
    await api.post("/projects", { name: "" }).expect(422);
    const p = (await api.post("/projects", { name: uniq("P") }).expect(201)).body;
    await api.patch(`/projects/${p.id}`, {}).expect(422);
    await api.get("/projects/00000000-0000-0000-0000-000000000000").expect(404);
  });

  it("복제하면 기본정보와 산출물 선택이 새 프로젝트로 복사된다", async () => {
    const { project } = await createProjectWithDoc(api, "SRS");
    const clone = (await api.post(`/projects/${project.id}/clone`, { name: uniq("CLONE") }).expect(201)).body;
    expect(clone.id).not.toBe(project.id);
    expect(clone.modelNo).toBe("M-1");
    const docs = (await api.get(`/projects/${clone.id}/documents`).expect(200)).body as { documentTypeCode: string; status: string }[];
    expect(docs.find((d) => d.documentTypeCode === "SRS")?.status).toBe("PLANNED");
  });
});

describe("문서와 절", () => {
  it("문서를 선택하면 표준 장/절 트리가 시딩되고, 구분용 절은 잠긴다", async () => {
    const { project, doc } = await createProjectWithDoc(api);
    const detail = await getDocumentDetail(api, project.id, doc.id);
    expect(detail.sections.length).toBeGreaterThan(30);
    expect(detail.sections.find((s) => s.chapterNo === "1")?.locked).toBe(true);
    expect(detail.sections.find((s) => s.chapterNo === "2.1")?.locked).toBe(false);
  });

  it("같은 장번호의 절을 또 만들면 409, 잠긴 절 수정은 409", async () => {
    const { project, doc } = await createProjectWithDoc(api);
    const base = `/projects/${project.id}/documents/${doc.id}/sections`;
    await api.post(base, { chapterNo: "9", title: "추가 장" }).expect(201);
    const dup = await api.post(base, { chapterNo: "9", title: "중복" }).expect(409);
    expect(dup.body.title).toBe("Conflict");

    const detail = await getDocumentDetail(api, project.id, doc.id);
    const locked = detail.sections.find((s) => s.chapterNo === "1")!;
    await api.patch(`${base}/${locked.id}`, { title: "바꾸기" }).expect(409);
    await api.delete(`${base}/${locked.id}`).expect(409);
  });

  it("절 이름을 바꾸면 표시 제목이 바뀐다", async () => {
    const { project, doc } = await createProjectWithDoc(api);
    const sec = (await getDocumentDetail(api, project.id, doc.id)).sections.find((s) => s.chapterNo === "2.1")!;
    const res = await api.patch(`/projects/${project.id}/documents/${doc.id}/sections/${sec.id}`, { title: "새 제목" }).expect(200);
    expect(res.body.title).toBe("새 제목");
  });
});

describe("블록과 리비전", () => {
  it("리비전은 저장할 때마다 번호가 올라가고 최신순으로 조회된다", async () => {
    const { project, doc } = await createProjectWithDoc(api);
    const sec = (await getDocumentDetail(api, project.id, doc.id)).sections.find((s) => s.chapterNo === "2.1")!;
    const block = await addTextBlock(api, sec.id, "첫 내용");
    await api.post(`/blocks/${block.id}/revisions`, { payload: { markdown: "둘째 내용" } }).expect(201);
    const revisions = (await api.get(`/blocks/${block.id}/revisions`).expect(200)).body as { revisionNo: number; payload: { markdown: string } }[];
    expect(revisions.map((r) => r.revisionNo)).toEqual([2, 1]);
    expect(revisions[0].payload.markdown).toBe("둘째 내용");
  });

  it("새 블록에 blockType이 없으면 422", async () => {
    const { project, doc } = await createProjectWithDoc(api);
    const sec = (await getDocumentDetail(api, project.id, doc.id)).sections.find((s) => s.chapterNo === "2.1")!;
    const res = await api.post(`/sections/${sec.id}/blocks`, { scope: "LOCAL" }).expect(422);
    expect(res.body.detail).toMatch(/blockType/);
  });

  it("프로젝트 공유 블록을 만들고 목록에서 최신 리비전과 함께 조회한다", async () => {
    const { project } = await createProjectWithDoc(api);
    const block = (await api.post(`/projects/${project.id}/blocks`, { blockType: "TABLE" }).expect(201)).body;
    await api.post(`/blocks/${block.id}/revisions`, { payload: { columns: ["a"], rows: [["1"]] } }).expect(201);
    const list = (await api.get(`/projects/${project.id}/blocks`).expect(200)).body as { id: string; latestRevision: { payload: { columns: string[] } } }[];
    expect(list.find((b) => b.id === block.id)?.latestRevision.payload.columns).toEqual(["a"]);
  });
});

describe("문서 버전과 검토 워크플로우", () => {
  async function confirmedVersion() {
    const { project, doc } = await createProjectWithDoc(api);
    const sec = (await getDocumentDetail(api, project.id, doc.id)).sections.find((s) => s.chapterNo === "2.1")!;
    await addTextBlock(api, sec.id, "확정될 내용");
    const version = (await api.post(`/documents/${doc.id}/versions`, { changeSummary: "신규 제정" }).expect(201)).body;
    return { project, doc, sec, version };
  }

  it("버전을 확정하면 Ver 1.0이 만들어지고 스냅샷된 절은 수정·삭제할 수 없다", async () => {
    const { project, doc, sec, version } = await confirmedVersion();
    expect(version.versionNo).toBe("Ver 1.0");
    const snap = (await api.get(`/document-versions/${version.id}`).expect(200)).body;
    expect(snap.snapshot.some((s: { chapterNo: string }) => s.chapterNo === "2.1")).toBe(true);

    const base = `/projects/${project.id}/documents/${doc.id}/sections/${sec.id}`;
    await api.patch(base, { title: "수정 시도" }).expect(409);
    await api.delete(base).expect(409);
  });

  it("DRAFTING → APPROVED는 되고, 다시 전이하면 409이며 문서 상태도 함께 APPROVED가 된다", async () => {
    const { project, doc, version } = await confirmedVersion();
    expect((await api.get(`/document-versions/${version.id}/workflow`).expect(200)).body.state).toBe("DRAFTING");

    await api.post(`/document-versions/${version.id}/workflow`, OVERRIDE_APPROVAL).expect(201);
    const again = await api.post(`/document-versions/${version.id}/workflow`, OVERRIDE_APPROVAL).expect(409);
    expect(again.body.detail).toMatch(/전이할 수 없습니다/);

    expect((await api.get(`/document-versions/${version.id}`).expect(200)).body.status).toBe("APPROVED");
    const docs = (await api.get(`/projects/${project.id}/documents`).expect(200)).body as { id: string; status: string }[];
    expect(docs.find((d) => d.id === doc.id)?.status).toBe("APPROVED");
  });

  it("서명자를 추가·서명·삭제할 수 있고 이미 서명한 서명자는 다시 서명할 수 없다", async () => {
    const { version } = await confirmedVersion();
    const signer = (await api.post(`/document-versions/${version.id}/signers`, { role: "AUTHOR", org: "OO연구소", name: "홍길동" }).expect(201)).body;
    await api.post(`/signers/${signer.id}/sign`).expect(201);
    await api.post(`/signers/${signer.id}/sign`).expect(409);
    const list = (await api.get(`/document-versions/${version.id}/signers`).expect(200)).body as { signedDate: string | null }[];
    expect(list[0].signedDate).toBeTruthy();

    await api.delete(`/signers/${signer.id}`).expect(204);
    expect((await api.get(`/document-versions/${version.id}/signers`).expect(200)).body).toEqual([]);
  });
});

describe("베이스라인", () => {
  it("대상 문서에 승인된 버전이 없으면 409이고 아무것도 만들어지지 않는다(롤백), 대상 문서가 없어도 409", async () => {
    const { project, doc } = await createProjectWithDoc(api);
    await api.post(`/documents/${doc.id}/versions`, { changeSummary: "초안" }).expect(201);
    const res = await api.post(`/projects/${project.id}/baselines`, { baselineType: "DEVELOPMENT" }).expect(409);
    expect(res.body.detail).toMatch(/승인된 버전이 없는 문서.*SDD/);
    await api.post(`/projects/${project.id}/baselines`, { baselineType: "FUNCTIONAL" }).expect(409); // SSRS·SSDD를 고르지 않음
    expect((await api.get(`/projects/${project.id}/baselines`).expect(200)).body).toEqual([]);
  });

  it("종류만 고르면 최신 승인 버전으로 만들어지고, 다시 설정하면 다음 차수가 생기며 예전 기록은 남는다", async () => {
    const { project, doc } = await createProjectWithDoc(api);
    const version = (await api.post(`/documents/${doc.id}/versions`, { changeSummary: "초안" }).expect(201)).body;
    await api.post(`/document-versions/${version.id}/workflow`, OVERRIDE_APPROVAL).expect(201);

    const first = (await api.post(`/projects/${project.id}/baselines`, { baselineType: "DEVELOPMENT", note: "CDR" }).expect(201)).body;
    expect(first).toMatchObject({ seq: 1, milestone: "CDR", note: "CDR", documents: [{ documentTypeCode: "SDD", versionId: version.id, versionNo: "Ver 1.0" }] });
    const docs = (await api.get(`/projects/${project.id}/documents`).expect(200)).body as { id: string; status: string }[];
    expect(docs.find((d) => d.id === doc.id)!.status).toBe("BASELINED");

    const second = (await api.post(`/projects/${project.id}/baselines`, { baselineType: "DEVELOPMENT" }).expect(201)).body;
    expect(second.id).not.toBe(first.id);
    expect(second.seq).toBe(2);
    expect(((await api.get(`/projects/${project.id}/baselines`).expect(200)).body as { seq: number }[]).map((b) => b.seq).sort()).toEqual([1, 2]);
    expect((await api.get(`/baselines/${first.id}`).expect(200)).body).toMatchObject({ seq: 1, documents: [{ versionId: version.id }] });
  });
});

describe("요구사항 추적성", () => {
  it("연결이 없는 요구사항은 커버리지 갭, 설계·시험을 연결하면 해소된다", async () => {
    const project = (await api.post("/projects", { name: uniq("TRACE") }).expect(201)).body;
    const base = `/projects/${project.id}`;
    await api.post(`${base}/requirements`, { id: "R-T-001", category: "SFR" }).expect(201);
    await api.post(`${base}/design-items`, { id: "D-T-001", type: "STRUCTURE" }).expect(201);
    await api.post(`${base}/test-cases`, { id: "T-T-001", status: "PASS" }).expect(201);

    const before = (await api.get(`${base}/traceability-matrix`).expect(200)).body as { requirement: { id: string }; hasCoverageGap: boolean }[];
    expect(before.find((r) => r.requirement.id === "R-T-001")?.hasCoverageGap).toBe(true);

    await api.post("/traceability-links", { requirementId: "R-T-001", designId: "D-T-001", testId: "T-T-001" }).expect(201);
    const after = (await api.get(`${base}/traceability-matrix`).expect(200)).body as typeof before;
    expect(after.find((r) => r.requirement.id === "R-T-001")?.hasCoverageGap).toBe(false);
  });
});

describe("사용자", () => {
  it("같은 이메일로 또 만들면 409", async () => {
    const email = `${uniq("u")}@example.com`;
    const body = { name: "테스터", email, role: "AUTHOR", password: "pw12345678" };
    await api.post("/users", body).expect(201);
    const dup = await api.post("/users", body).expect(409);
    expect(dup.body.detail).toMatch(/이미 등록된 이메일/);
  });
});

describe("프로젝트 개념도 → SDP 1.2", () => {
  const sdp12 = async (projectId: string, docId: string) => {
    const detail = (await getDocumentDetail(api, projectId, docId)) as unknown as { sections: { chapterNo: string; blocks: { id: string; blockType: string; scope: string; latestRevision: { payload: Record<string, unknown> } | null }[] }[] };
    return detail.sections.find((s) => s.chapterNo === "1.2")!.blocks;
  };
  const uploadConcept = async (projectId: string, name = "concept.png") => {
    const block = (await api.post(`/projects/${projectId}/blocks`, { blockType: "IMAGE" }).expect(201)).body;
    await request(testServer).post(`/api/v1/blocks/${block.id}/revisions/image`).set("Authorization", `Bearer ${api.token}`).attach("file", PNG_1X1, name).expect(201);
    return block.id as string;
  };

  it("개념도를 올리면 SDP 1.2의 예시 그림 자리가 공유 이미지 블록으로 바뀐다(표지와 같은 블록)", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDP");
    expect((await sdp12(project.id, doc.id)).some((b) => b.blockType === "DIAGRAM")).toBe(true); // 개념도 전: 예시 그림

    const conceptId = await uploadConcept(project.id);
    const blocks = await sdp12(project.id, doc.id);
    expect(blocks.some((b) => b.blockType === "DIAGRAM")).toBe(false);
    const img = blocks.find((b) => b.id === conceptId)!;
    expect(img.scope).toBe("SHARED");
    expect(String(img.latestRevision!.payload.assetUrl)).toMatch(/^\/assets\/[0-9a-f-]{36}\.png$/);
    expect(img.latestRevision!.payload.caption).toBe("체계운용개념도"); // 양식(SDP)의 그림 제목
    // 다시 올려도 중복 연결되지 않는다.
    await request(testServer).post(`/api/v1/blocks/${conceptId}/revisions/image`).set("Authorization", `Bearer ${api.token}`).attach("file", PNG_1X1, "c2.png").expect(201);
    expect((await sdp12(project.id, doc.id)).filter((b) => b.id === conceptId)).toHaveLength(1);
  });

  it("개념도가 먼저 있으면 SDP를 만들 때, 예전에 만든 SDP는 열 때 개념도가 들어가고, 직접 바꾼 그림은 건드리지 않는다", async () => {
    const project = (await api.post("/projects", { name: uniq("CONCEPT") }).expect(201)).body;
    const conceptId = await uploadConcept(project.id);
    await api.put(`/projects/${project.id}/documents`, [{ documentTypeCode: "SDP", status: "PLANNED" }]).expect(200);
    const doc = ((await api.get(`/projects/${project.id}/documents`).expect(200)).body as { id: string; documentTypeCode: string }[]).find((d) => d.documentTypeCode === "SDP")!;
    expect((await sdp12(project.id, doc.id)).map((b) => b.id)).toContain(conceptId);

    // 직접 그림을 바꾼 프로젝트: 개념도를 올려도 그 그림을 지우지 않는다.
    const other = await createProjectWithDoc(api, "SDP");
    const sample = (await sdp12(other.project.id, other.doc.id)).find((b) => b.blockType === "DIAGRAM")!;
    await api.post(`/blocks/${sample.id}/revisions`, { payload: { diagramType: "flowchart", mermaidSource: 'flowchart LR\n  A["내 그림"] --> B["끝"]', caption: "직접" } }).expect(201);
    const cid = await uploadConcept(other.project.id);
    const after = await sdp12(other.project.id, other.doc.id);
    expect(after.some((b) => b.id === sample.id)).toBe(true);
    expect(after.some((b) => b.id === cid)).toBe(false);
  });
});

describe("블록 삭제", () => {
  const blocksIn = async (projectId: string, docId: string, chapterNo: string) =>
    ((await getDocumentDetail(api, projectId, docId)) as unknown as { sections: { chapterNo: string; id: string; blocks: { id: string }[] }[] }).sections.find((s) => s.chapterNo === chapterNo)!;

  it("확정된 적 없는 블록은 연결과 내용을 모두 지우고, 없는 블록은 404", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDD");
    const sec = (await getDocumentDetail(api, project.id, doc.id)).sections.find((s) => s.chapterNo === "2.1")!;
    const block = await addTextBlock(api, sec.id, "지울 내용");
    await api.delete(`/sections/${sec.id}/blocks/${block.id}`).expect(204);
    expect((await blocksIn(project.id, doc.id, "2.1")).blocks.map((b) => b.id)).not.toContain(block.id);
    expect((await pool.query(`SELECT 1 FROM content_blocks WHERE id = $1`, [block.id])).rowCount).toBe(0);
    await api.delete(`/sections/${sec.id}/blocks/${block.id}`).expect(404);
  });

  it("확정 버전에 들어간 블록은 절에서 빼도 확정본의 내용이 그대로 남는다", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDD");
    const sec = (await getDocumentDetail(api, project.id, doc.id)).sections.find((s) => s.chapterNo === "2.1")!;
    const block = await addTextBlock(api, sec.id, "확정될 내용");
    const version = (await api.post(`/documents/${doc.id}/versions`, { changeSummary: "신규" }).expect(201)).body;
    await api.delete(`/sections/${sec.id}/blocks/${block.id}`).expect(204);
    expect((await blocksIn(project.id, doc.id, "2.1")).blocks.map((b) => b.id)).not.toContain(block.id);
    const snap = await pool.query(`SELECT 1 FROM document_version_snapshots WHERE document_version_id = $1 AND block_id = $2`, [version.id, block.id]);
    expect(snap.rowCount).toBe(1);
  });

  it("프로젝트 공유 블록은 연결만 끊고 공유 블록은 남는다", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDP");
    const block = (await api.post(`/projects/${project.id}/blocks`, { blockType: "IMAGE" }).expect(201)).body;
    const sec = (await getDocumentDetail(api, project.id, doc.id)).sections.find((s) => s.chapterNo === "1.2")!;
    await api.post(`/sections/${sec.id}/blocks`, { existingBlockId: block.id, orderIndex: 9 }).expect(201);
    await api.delete(`/sections/${sec.id}/blocks/${block.id}`).expect(204);
    expect((await pool.query(`SELECT 1 FROM content_blocks WHERE id = $1`, [block.id])).rowCount).toBe(1);
  });
});

describe("양식 예시 다시 가져오기", () => {
  const section = async (projectId: string, docId: string, chapterNo: string) =>
    ((await getDocumentDetail(api, projectId, docId)) as unknown as { sections: { id: string; chapterNo: string; blocks: { id: string; blockType: string; latestRevision: { payload: Record<string, unknown> } | null }[] }[] }).sections.find((s) => s.chapterNo === chapterNo)!;

  it("지운 예시(문장·표·도식)가 돌아오고, 이미 있는 것은 중복되지 않으며, 토큰은 프로젝트 값으로 채워진다", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDP", { name: "복원체계" });
    const before = await section(project.id, doc.id, "1.2");
    const count = before.blocks.length;
    expect(count).toBeGreaterThanOrEqual(2);
    const url = (id: string) => `/projects/${project.id}/documents/${doc.id}/sections/${id}/restore-samples`;

    expect((await api.post(url(before.id)).expect(200)).body.added).toBe(0); // 아무것도 안 지웠으면 추가 없음

    for (const b of before.blocks) await api.delete(`/sections/${before.id}/blocks/${b.id}`).expect(204);
    expect((await section(project.id, doc.id, "1.2")).blocks).toHaveLength(0);
    expect((await api.post(url(before.id)).expect(200)).body.added).toBe(count);
    const after = await section(project.id, doc.id, "1.2");
    expect(after.blocks.map((b) => b.blockType).sort()).toEqual(before.blocks.map((b) => b.blockType).sort());
    expect(JSON.stringify(after.blocks.map((b) => b.latestRevision!.payload))).toContain("복원체계");
    expect((await api.post(url(before.id)).expect(200)).body.added).toBe(0); // 다시 눌러도 중복 없음

    // 일부만 지우면 빠진 것만 돌아온다.
    await api.delete(`/sections/${before.id}/blocks/${after.blocks[0].id}`).expect(204);
    expect((await api.post(url(before.id)).expect(200)).body.added).toBe(1);
    expect((await section(project.id, doc.id, "1.2")).blocks).toHaveLength(count);
  });

  it("예시가 없는 절(직접 추가한 절)은 422, 다른 프로젝트의 문서는 404", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDD");
    const added = (await api.post(`/projects/${project.id}/documents/${doc.id}/sections`, { chapterNo: "9.9", title: "내가 만든 절" }).expect(201)).body;
    expect(added.id).toBeTruthy();
    await api.post(`/projects/${project.id}/documents/${doc.id}/sections/${added.id}/restore-samples`).expect(422);
    const other = await createProjectWithDoc(api, "SDD");
    const sec = (await getDocumentDetail(api, other.project.id, other.doc.id)).sections[0];
    // 다른 프로젝트의 절 id를 끼워 넣으면 404(접근 통제가 경로의 하위 id까지 확인한다)
    await api.post(`/projects/${project.id}/documents/${doc.id}/sections/${sec.id}/restore-samples`).expect(404);
    await api.post(`/projects/${other.project.id}/documents/${doc.id}/sections/${sec.id}/restore-samples`).expect(404);
  });

  it("SDP 1.2의 개념도가 있으면 지웠다 가져올 때 예시 그림 대신 개념도가 들어간다", async () => {
    const { project, doc } = await createProjectWithDoc(api, "SDP");
    const cb = (await api.post(`/projects/${project.id}/blocks`, { blockType: "IMAGE" }).expect(201)).body;
    await request(testServer).post(`/api/v1/blocks/${cb.id}/revisions/image`).set("Authorization", `Bearer ${api.token}`).attach("file", PNG_1X1, "c.png").expect(201);
    const sec = await section(project.id, doc.id, "1.2");
    for (const b of sec.blocks) await api.delete(`/sections/${sec.id}/blocks/${b.id}`).expect(204);
    await api.post(`/projects/${project.id}/documents/${doc.id}/sections/${sec.id}/restore-samples`).expect(200);
    const after = await section(project.id, doc.id, "1.2");
    expect(after.blocks.some((b) => b.blockType === "DIAGRAM")).toBe(false);
    expect(after.blocks.some((b) => b.id === cb.id)).toBe(true);
  });
});
