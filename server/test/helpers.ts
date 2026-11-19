import request from "supertest";
import { testServer } from "./server";

export const SEED_USER = { email: "dev@autodocsgen.local", password: "dev1234" };

/** 로그인한 요청 도우미. api.get/post/put/patch/delete(path, body?) 형태로 /api/v1 아래를 호출한다. */
export async function loginClient() {
  const res = await request(testServer).post("/api/v1/auth/login").send(SEED_USER).expect(200);
  const token = res.body.accessToken as string;
  const call = (method: "get" | "post" | "put" | "patch" | "delete", path: string, body?: unknown) => {
    const r = request(testServer)[method](`/api/v1${path}`).set("Authorization", `Bearer ${token}`);
    return body === undefined ? r : r.send(body as object);
  };
  return {
    token,
    get: (p: string) => call("get", p),
    post: (p: string, b?: unknown) => call("post", p, b),
    put: (p: string, b?: unknown) => call("put", p, b),
    patch: (p: string, b?: unknown) => call("patch", p, b),
    delete: (p: string) => call("delete", p),
  };
}

export type Api = Awaited<ReturnType<typeof loginClient>>;

let counter = 0;
export const uniq = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${++counter}`;

/** 프로젝트를 만들고 지정한 공통 문서(예: SDD)를 선택해 문서 id까지 돌려준다. */
export async function createProjectWithDoc(api: Api, docType = "SDD", projectFields: Record<string, string> = {}) {
  const project = (await api.post("/projects", { name: uniq("TEST"), modelNo: "M-1", ...projectFields }).expect(201)).body;
  await api.put(`/projects/${project.id}/documents`, [{ documentTypeCode: docType, status: "PLANNED" }]).expect(200);
  const docs = (await api.get(`/projects/${project.id}/documents`).expect(200)).body as { id: string; documentTypeCode: string }[];
  const doc = docs.find((d) => d.documentTypeCode === docType)!;
  return { project, doc };
}

export async function getDocumentDetail(api: Api, projectId: string, documentId: string) {
  return (await api.get(`/projects/${projectId}/documents/${documentId}`).expect(200)).body as {
    sections: { id: string; chapterNo: string; title: string; locked: boolean; blocks: { id: string }[] }[];
  };
}

/** 절에 텍스트 블록을 만들고 내용을 채운다. */
export async function addTextBlock(api: Api, sectionId: string, markdown: string) {
  const block = (await api.post(`/sections/${sectionId}/blocks`, { blockType: "TEXT", scope: "LOCAL", orderIndex: 99 }).expect(201)).body;
  await api.post(`/blocks/${block.id}/revisions`, { payload: { markdown } }).expect(201);
  return block as { id: string };
}

/** 점검 오류가 있는 문서도 승인해야 하는 테스트용: 관리자 예외 승인(사유 기록). */
export const OVERRIDE_APPROVAL = { toState: "APPROVED", overrideReason: "테스트: 점검 오류 예외 승인" };

/**
 * PDF에서 뽑은 글자의 제어 문자를 공백으로 바꾼다. Chrome 157이 만든 PDF는 일부 글꼴의 공백이 pdf.js에서 U+0001로 읽혀
 * (화면에 보이는 모양은 같다) 공백을 무시하고 비교하는 시험이 어긋났다.
 */
export const pdfStr = (s: string) => s.replace(/[\u0000-\u0008\u000b-\u001f]/g, " ");

export { PNG_1X1 } from "./fixtures";
