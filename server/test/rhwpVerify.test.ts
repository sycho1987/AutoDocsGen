import fs from "fs";
import path from "path";
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { readInfo, rhwpAvailable } from "../src/services/rhwp";
import { withTempFile } from "../src/services/toolProcess";
import { Api, createProjectWithDoc, loginClient, uniq } from "./helpers";
import { sideOverflows, verify } from "./rhwpTools";
import { testServer } from "./server";

// 내보낸 한글(HWPX)이 실제 한글 해석기(rhwp)로 열리는지 확인한다(한컴 한글에서 열어 보는 것을 대신하지는 않는다). rhwp가 없으면 건너뛴다(docs/design/rhwp.md).
describe.skipIf(!rhwpAvailable())("내보낸 HWPX를 rhwp로 열어 확인", () => {
  let api: Api;
  beforeAll(async () => {
    api = await loginClient();
  });
  const hwpx = async (documentId: string) =>
    (
      await request(testServer)
        .get(`/api/v1/documents/${documentId}/hwpx`)
        .set("Authorization", `Bearer ${api.token}`)
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => cb(null, Buffer.concat(chunks)));
        })
        .expect(200)
    ).body as Buffer;

  // 본문의 양식 예시에는 "YYYY.MM.DD" 같은 예시 문구가 정상적으로 남아 있으므로(작성 규칙 점검이 경고) 표지의 견본 문서번호(AAC-601K)만 확인한다.
  // 개별 서식 조각을 쓰는 문서(SDP·SRS·SDD·SCS)와 공통 조각을 쓰는 새 문서(SSRS·SUM)
  it.each(["SDP", "SRS", "SDD", "SCS", "SSRS", "SUM"])("%s: 열리고, 프로젝트 이름이 들어 있고, 서식 견본의 문서번호가 남지 않는다", async (code) => {
    const name = uniq(`한글검증${code}`);
    const { doc } = await createProjectWithDoc(api, code, { name });
    const file = await hwpx(doc.id);
    await withTempFile(file, "hwpx", async (f) => {
      const info = await readInfo(f);
      expect(info.pages ?? 0).toBeGreaterThanOrEqual(3);
      expect(await verify(f, { format: "hwpx", minPages: 3, contains: [name], notContains: ["AAC-601K"] })).toEqual([]);
    });
  }, 120_000);

  // 양식 예시의 표가 많은 문서(개별 서식 SDP·SDD·STD, 공통 양식 SSRS, 2022 서식 SDD): 표·글줄이 본문 좌우 여백 밖으로 나가지 않는다.
  it.each([
    ["SDP", undefined],
    ["SDD", undefined],
    ["STD", undefined],
    ["SSRS", undefined],
    ["SDD", "2022-12-02"],
  ] as const)("%s(%s): 표와 글이 본문 폭 안에 있다", async (code, manualVersion) => {
    const { doc } = await createProjectWithDoc(api, code, { name: uniq(`한글배치${code}`), ...(manualVersion ? { manualVersion } : {}) });
    const file = await hwpx(doc.id);
    expect(await withTempFile(file, "hwpx", (f) => sideOverflows(f))).toEqual([]);
  }, 120_000);

  it("조건이 어긋나면 어긋난 항목을 알려 준다", async () => {
    const { doc } = await createProjectWithDoc(api, "SDP", { name: uniq("한글검증실패") });
    const file = await hwpx(doc.id);
    const bad = await withTempFile(file, "hwpx", (f) => verify(f, { format: "hwp5", contains: ["이 문구는 문서에 없다"] }));
    expect(bad.length).toBe(2);
  }, 60_000);
});

// 기관 서식 원본(.hwp, reference/format/2024-6/ — 저장소에 없다)을 읽을 수 있는지: 이 도구가 바이너리 HWP를 읽는다는 점이 가져오기의 전제다.
const SAMPLE = path.resolve(__dirname, "..", "..", "reference", "format", "2024-6", "별첨1-5. SW기술문서-03 소프트웨어설계기술서(SDD).hwp");
describe.skipIf(!rhwpAvailable() || !fs.existsSync(SAMPLE))("기관 서식 원본(.hwp) 읽기", () => {
  it("바이너리 HWP를 열어 쪽 수를 읽고 가져오기 미리보기가 오류 없이 끝난다", async () => {
    const buf = fs.readFileSync(SAMPLE);
    const info = await withTempFile(buf, "hwp", readInfo);
    expect(info.pages ?? 0).toBeGreaterThan(10);
    const api = await loginClient();
    const { project } = await createProjectWithDoc(api, "SDD", { name: uniq("한글서식읽기") });
    const res = await request(testServer).post(`/api/v1/projects/${project.id}/hwp-import/preview`).set("Authorization", `Bearer ${api.token}`).attach("file", buf, { filename: "sdd.hwp" }).expect(200);
    expect(res.body.format).toBe("hwp");
    expect(res.body.tablesScanned).toBeGreaterThan(20);
  }, 120_000);
});
