import JSZip from "jszip";
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { CHROME_PATH } from "../src/services/chrome";
import { setPngDpi } from "../src/services/diagramRender";
import { safeName, standaloneSvg } from "../src/services/diagramExport";
import { Api, createProjectWithDoc, getDocumentDetail, loginClient, PNG_1X1, uniq } from "./helpers";
import { testServer } from "./server";

/** PNG의 청크 목록(이름 → 데이터) */
function chunks(png: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  let o = 8;
  while (o + 8 <= png.length) {
    const len = png.readUInt32BE(o);
    out.set(png.toString("ascii", o + 4, o + 8), png.subarray(o + 8, o + 8 + len));
    o += 12 + len;
  }
  return out;
}
const dpiOf = (png: Buffer) => Math.round(chunks(png).get("pHYs")!.readUInt32BE(0) * 0.0254);

describe("도식 내보내기 (순수 함수)", () => {
  it("PNG에 해상도(pHYs)를 기록하고, 이미 있으면 바꾼다", () => {
    const once = setPngDpi(PNG_1X1, 300);
    expect(dpiOf(once)).toBe(300);
    expect([...chunks(once).keys()]).toEqual(["IHDR", "pHYs", "IDAT", "IEND"]);
    const twice = setPngDpi(once, 150);
    expect(dpiOf(twice)).toBe(150);
    expect([...chunks(twice).keys()].filter((k) => k === "pHYs")).toHaveLength(1);
    expect(setPngDpi(Buffer.from("not a png"), 300).toString()).toBe("not a png");
  });

  it("파일 이름에 쓸 수 없는 글자를 바꾼다", () => {
    expect(safeName('3.2_흐름/제어: "A"?')).toBe("3.2_흐름_제어_ _A__");
    expect(safeName("   ")).toBe("도식");
    expect(safeName("a".repeat(100))).toHaveLength(60);
  });

  it("단독 SVG 파일은 viewBox 크기로 폭·높이를 고정하고 XML 선언과 xmlns를 갖는다", () => {
    const svg = standaloneSvg('<svg id="d" width="100%" style="max-width: 320px;" viewBox="0 0 320.5 100"><g stroke-width="2"/></svg>');
    expect(svg.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(svg).toContain('width="321" height="100"');
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('stroke-width="2"');
    expect(svg).not.toContain("max-width");
  });
});

describe.skipIf(!CHROME_PATH)("도식 내보내기 (API)", () => {
  let api: Api;
  let pid: string;
  let docId: string;
  let blockId: string;
  let textBlockId: string;

  const fetchBinary = (path: string, token: string | null = api.token) => {
    const req = request(testServer).get(`/api/v1${path}`);
    return (token ? req.set("Authorization", `Bearer ${token}`) : req).buffer(true).parse((res, cb) => {
      const parts: Buffer[] = [];
      res.on("data", (c: Buffer) => parts.push(c));
      res.on("end", () => cb(null, Buffer.concat(parts)));
    });
  };

  beforeAll(async () => {
    api = await loginClient();
    const c = await createProjectWithDoc(api, "SDD", { name: "도식내보내기체계" });
    pid = c.project.id;
    docId = c.doc.id;
    const detail = await getDocumentDetail(api, pid, docId);
    const sec = detail.sections.find((s) => s.chapterNo === "3.2")!;
    const block = (await api.post(`/sections/${sec.id}/blocks`, { blockType: "DIAGRAM", scope: "LOCAL", orderIndex: 99 }).expect(201)).body;
    blockId = block.id;
    await api
      .post(`/blocks/${blockId}/revisions`, { payload: { diagramType: "flowchart", mermaidSource: 'flowchart LR\n  A["수신 CSC"] --> B["처리 CSC"]', caption: "수신/처리 흐름" } })
      .expect(201);
    const text = (await api.post(`/sections/${sec.id}/blocks`, { blockType: "TEXT", scope: "LOCAL", orderIndex: 100 }).expect(201)).body;
    textBlockId = text.id;
  }, 60_000);

  it("목록: 최신 저장본의 도식을 문서·장절·캡션·상태와 함께 돌려준다(양식 예시도 표시)", async () => {
    const list = (await api.get(`/projects/${pid}/diagrams`).expect(200)).body as { blockId: string; chapterNo: string; caption: string; status: string; documentTypeCode: string }[];
    const mine = list.find((d) => d.blockId === blockId)!;
    expect(mine).toMatchObject({ chapterNo: "3.2", caption: "수신/처리 흐름", status: "EDITED", documentTypeCode: "SDD" });
    expect(list.some((d) => d.status === "SAMPLE")).toBe(true);
    expect(list.some((d) => d.blockId === textBlockId)).toBe(false);
  });

  it("SVG 한 장: 첨부 파일로, 원래 크기와 XML 선언을 갖춘다", async () => {
    const res = await fetchBinary(`/blocks/${blockId}/diagram-image?format=svg`).expect(200);
    expect(res.headers["content-type"]).toContain("image/svg+xml");
    expect(res.headers["content-disposition"]).toContain("attachment");
    expect(decodeURIComponent(res.headers["content-disposition"])).toContain("SDD_3.2_수신_처리 흐름.svg");
    expect(res.headers["content-security-policy"]).toContain("sandbox");
    const svg = (res.body as Buffer).toString("utf8");
    expect(svg.startsWith("<?xml")).toBe(true);
    expect(svg).toContain("수신"); // SVG 글자는 낱말마다 tspan으로 나뉜다
    expect(svg).toMatch(/<svg[^>]* width="\d+" height="\d+"/);
    // 다른 프로그램(PowerPoint·한글 등)에서도 글자가 보이도록 HTML 글자(foreignObject) 없이 SVG 글자로 그린다.
    expect(svg).not.toContain("<foreignObject");
    expect(svg).toMatch(/<text[\s\S]*처리/);
  });

  it("PNG 한 장: 300dpi가 기록되고 폭은 본문 155mm(약 1830px) 이내다", async () => {
    const res = await fetchBinary(`/blocks/${blockId}/diagram-image?format=png`).expect(200);
    expect(res.headers["content-type"]).toBe("image/png");
    const png = res.body as Buffer;
    expect(dpiOf(png)).toBe(300);
    const width = chunks(png).get("IHDR")!.readUInt32BE(0);
    expect(width).toBeGreaterThan(100);
    expect(width).toBeLessThanOrEqual(Math.ceil((155 / 25.4) * 300) + 1);
  }, 30_000);

  it("잘못된 형식은 422, 도식이 아닌 블록은 404", async () => {
    await api.get(`/blocks/${blockId}/diagram-image?format=gif`).expect(422);
    await api.get(`/blocks/${textBlockId}/diagram-image?format=svg`).expect(404);
  });

  it("일괄 zip: 문서별 폴더에 SVG·PNG와 목록이 들어가고, 양식 예시는 고를 때만 넣는다. 감사 로그에 남는다", async () => {
    const res = await fetchBinary(`/projects/${pid}/diagrams/export`).expect(200);
    expect(res.headers["content-type"]).toBe("application/zip");
    expect(decodeURIComponent(res.headers["content-disposition"])).toMatch(/도식내보내기체계_도식_\d{8}\.zip/);
    const zip = await JSZip.loadAsync(res.body as Buffer);
    const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
    expect(names.filter((n) => /\.svg$/.test(n))).toHaveLength(1);
    expect(names).toContain(names.find((n) => n.endsWith("/SDD/3.2_수신_처리 흐름.png")));
    const listing = await zip.file(/목록\.txt$/)[0].async("string");
    expect(listing).toContain("수신/처리 흐름");
    expect(listing).toContain("작성함");

    const withSamples = await JSZip.loadAsync((await fetchBinary(`/projects/${pid}/diagrams/export?includeSamples=1&documentId=${docId}`).expect(200)).body as Buffer);
    expect(Object.keys(withSamples.files).filter((n) => n.endsWith(".png")).length).toBeGreaterThan(1);

    const logs = (await api.get(`/audit-logs?action=DIAGRAMS_EXPORTED&projectId=${pid}`).expect(200)).body as { detail: { count: number } }[];
    expect(logs[0]?.detail.count).toBeGreaterThan(0);
  }, 120_000);

  it("다른 프로젝트의 문서는 고를 수 없고, 참여자가 아니면 목록·이미지·zip을 받을 수 없다", async () => {
    const other = await createProjectWithDoc(api, "SRS");
    await api.get(`/projects/${pid}/diagrams/export?documentId=${other.doc.id}`).expect(404);

    const email = `${uniq("viewer")}@example.com`;
    await api.post("/users", { name: "외부인", email, role: "AUTHOR", password: "pw12345678" }).expect(201);
    const token = (await request(testServer).post("/api/v1/auth/login").send({ email, password: "pw12345678" }).expect(200)).body.accessToken as string;
    await fetchBinary(`/projects/${pid}/diagrams`, token).expect(404);
    await fetchBinary(`/projects/${pid}/diagrams/export`, token).expect(404);
    await fetchBinary(`/blocks/${blockId}/diagram-image?format=svg`, token).expect(404);
    await fetchBinary(`/blocks/${blockId}/diagram-image?format=svg`, null).expect(401);
  });
});
