import JSZip from "jszip";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CHROME_PATH } from "../src/services/chrome";
import { closeDiagramRenderer } from "../src/services/diagramRender";
import { addTextBlock, Api, createProjectWithDoc, getDocumentDetail, loginClient, uniq } from "./helpers";
import { testServer } from "./server";

// 확정·검토·승인 없이 작성 중인 문서를 미리보기·내보내기 한다(/documents/:id/…).

const bin = (r: request.Test) =>
  r.buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on("data", (c: Buffer) => chunks.push(c));
    res.on("end", () => cb(null, Buffer.concat(chunks)));
  });

afterAll(async () => {
  await closeDiagramRenderer();
});

describe.skipIf(!CHROME_PATH)("작성 중인 문서의 미리보기·내보내기", () => {
  let api: Api;
  let projectId: string;
  let docId: string;
  const get = (path: string, token: string | null = api.token) => {
    const r = request(testServer).get(`/api/v1${path}`);
    return bin(token ? r.set("Authorization", `Bearer ${token}`) : r);
  };

  beforeAll(async () => {
    api = await loginClient();
    const { project, doc } = await createProjectWithDoc(api, "SDD", { name: uniq("초안내보내기") });
    projectId = project.id;
    docId = doc.id;
    const detail = await getDocumentDetail(api, project.id, doc.id);
    await addTextBlock(api, detail.sections.find((s) => s.chapterNo === "2.1")!.id, "○ 아직 확정하지 않은 문장");
  });

  it("버전을 확정하지 않아도 HTML 미리보기가 되고, 미확정 표시와 현재 내용이 들어 있다", async () => {
    expect((await api.get(`/documents/${docId}/versions`).expect(200)).body).toEqual([]); // 확정한 버전 없음
    const html = ((await get(`/documents/${docId}/preview`).expect(200)).body as Buffer).toString("utf8");
    expect(html).toContain("아직 확정하지 않은 문장");
    expect(html).toContain("작성 중(미확정)");
    expect(html).toContain("Ver 1.0");
  });

  it("DOCX·HWPX를 받을 수 있고 파일 이름에 작성중이 붙는다", async () => {
    const docx = await get(`/documents/${docId}/docx`).expect(200);
    expect(docx.headers["content-disposition"]).toContain(encodeURIComponent("작성중"));
    const zip = await JSZip.loadAsync(docx.body as Buffer);
    expect(await zip.file("word/document.xml")!.async("string")).toContain("아직 확정하지 않은 문장");
    const hwpx = await get(`/documents/${docId}/hwpx`).expect(200);
    expect((hwpx.body as Buffer).length).toBeGreaterThan(1000);
  }, 120_000);

  it("PDF 내보내기 작업이 확정 없이 끝난다", async () => {
    const job = (await api.post(`/documents/${docId}/exports`).expect(202)).body as { id: string; draft: boolean };
    expect(job.draft).toBe(true);
    let status = "RENDERING";
    for (let i = 0; i < 120 && status !== "DONE" && status !== "FAILED"; i++) {
      await new Promise((r) => setTimeout(r, 500));
      status = (await api.get(`/exports/${job.id}`).expect(200)).body.status;
    }
    expect(status).toBe("DONE");
    const pdf = await get(`/exports/${job.id}/file`).expect(200);
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe("%PDF");
  }, 120_000);

  it("확정한 뒤에는 작성 중 번호가 다음 번호가 되고 이력서에 확정 버전과 작성 중 행이 함께 나온다", async () => {
    await api.post(`/documents/${docId}/versions`, { changeSummary: "신규 제정" }).expect(201);
    const html = ((await get(`/documents/${docId}/preview`).expect(200)).body as Buffer).toString("utf8");
    expect(html).toContain("신규 제정");
    expect(html).toContain("작성 중(미확정)");
    expect(html).toContain("Ver 1.1");
  });

  it("로그인이 필요하고, 프로젝트 참여자가 아니면 404, 읽기 권한(검토자)이면 볼 수 있다", async () => {
    await get(`/documents/${docId}/preview`, null).expect(401);
    const pw = "pw12345678";
    const mk = async (role: string) => {
      const email = `${uniq("x")}@example.com`;
      const u = (await api.post("/users", { name: role, email, role, password: pw }).expect(201)).body as { id: string };
      const token = (await request(testServer).post("/api/v1/auth/login").send({ email, password: pw }).expect(200)).body.accessToken as string;
      return { id: u.id, token };
    };
    const outsider = await mk("AUTHOR");
    await get(`/documents/${docId}/preview`, outsider.token).expect(404);
    const reviewer = await mk("REVIEWER");
    await api.post(`/projects/${projectId}/members`, { userId: reviewer.id, isOwner: false }).expect(201);
    await get(`/documents/${docId}/preview`, reviewer.token).expect(200);
    await get(`/documents/00000000-0000-0000-0000-000000000000/preview`).expect(404);
  });
});

describe.skipIf(!CHROME_PATH)("문서 모두 내려받기(zip)", () => {
  let api: Api;
  let projectId: string;
  beforeAll(async () => {
    api = await loginClient();
    const made = await createProjectWithDoc(api, "SDP", { name: "모두내려받기체계" });
    projectId = made.project.id;
    await api.put(`/projects/${projectId}/documents`, [{ documentTypeCode: "SDP", status: "PLANNED" }, { documentTypeCode: "SRS", status: "PLANNED" }]).expect(200);
  });
  const get = (q: string) => bin(request(testServer).get(`/api/v1/projects/${projectId}/documents-export${q}`).set("Authorization", `Bearer ${api.token}`));

  it("작성 대상 문서마다 한 파일씩 한글·Word zip 하나로 받는다", async () => {
    for (const ext of ["hwpx", "docx"]) {
      const res = await get(`?format=${ext}`).expect(200);
      expect(res.headers["content-type"]).toBe("application/zip");
      expect(res.headers["content-disposition"]).toContain("attachment");
      const names = Object.keys((await JSZip.loadAsync(res.body as Buffer)).files);
      expect(names).toHaveLength(2);
      expect(names.every((n) => n.endsWith(`.${ext}`))).toBe(true);
    }
    await get("?format=pdf").expect(422);
  });
});
