import http from "http";
import JSZip from "jszip";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CHROME_PATH } from "../src/services/chrome";
import { closeDiagramRenderer, renderMermaid, setPngDpi, svgToPrintPng } from "../src/services/diagramRender";
import { diagramSvg, safeName, standaloneSvg } from "../src/services/diagramExport";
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
    // 서로게이트 쌍(이모지 등)을 반으로 자르지 않는다 → 파일 이름 인코딩이 실패하지 않는다.
    const cut = safeName("가".repeat(59) + "😀끝");
    expect(() => encodeURIComponent(cut)).not.toThrow();
    expect(cut.endsWith("😀")).toBe(true);
    expect(safeName("가".repeat(58) + " .끝", 60)).toBe("가".repeat(58));
  });

  it("단독 SVG 파일은 viewBox 크기로 폭·높이를 고정하고 XML 선언과 xmlns를 갖는다", () => {
    const svg = standaloneSvg('<svg id="d" width="100%" style="max-width: 320px;" viewBox="0 0 320.5 100"><g stroke-width="2"/></svg>');
    expect(svg.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(svg).toContain('width="321" height="100"');
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('stroke-width="2"');
    expect(svg).not.toContain("max-width");
  });

  it("단독 SVG 파일에서 data:·내부(#)가 아닌 외부 참조를 지운다", () => {
    const svg = standaloneSvg('<svg viewBox="0 0 10 10"><image href="http://10.0.0.1/x.png"/><image xlink:href="https://ex.com/a.png"/><image href="data:image/png;base64,AA"/><use href="#m"/></svg>');
    expect(svg).not.toContain("10.0.0.1");
    expect(svg).not.toContain("ex.com");
    expect(svg).toContain('href="data:image/png;base64,AA"');
    expect(svg).toContain('href="#m"');
  });
});

describe("도식 내보내기 접근 통제 (Chrome 없이도 실행)", () => {
  let api: Api;
  let pid: string;
  let sampleBlockId: string;
  let textBlockId: string;

  beforeAll(async () => {
    api = await loginClient();
    const c = await createProjectWithDoc(api, "SDD");
    pid = c.project.id;
    const list = (await api.get(`/projects/${pid}/diagrams`).expect(200)).body as { blockId: string; status: string }[];
    sampleBlockId = list.find((d) => d.status === "SAMPLE")!.blockId; // 양식 예시 도식(저장에 Chrome이 필요 없다)
    const sec = (await getDocumentDetail(api, pid, c.doc.id)).sections.find((s) => s.chapterNo === "3.2")!;
    textBlockId = (await api.post(`/sections/${sec.id}/blocks`, { blockType: "TEXT", scope: "LOCAL", orderIndex: 100 }).expect(201)).body.id;
  });

  it("잘못된 형식은 422, 도식이 아닌 블록·uuid가 아닌 문서 id·다른 프로젝트의 문서는 404", async () => {
    await api.get(`/blocks/${sampleBlockId}/diagram-image?format=gif`).expect(422);
    await api.get(`/blocks/${textBlockId}/diagram-image?format=svg`).expect(404);
    await api.get(`/projects/${pid}/diagrams/export?documentId=abc`).expect(404);
    const other = await createProjectWithDoc(api, "SRS");
    await api.get(`/projects/${pid}/diagrams/export?documentId=${other.doc.id}`).expect(404);
  });

  it("참여자가 아니면 목록·이미지·zip을 받을 수 없고(404), 로그인하지 않으면 401", async () => {
    const email = `${uniq("viewer")}@example.com`;
    await api.post("/users", { name: "외부인", email, role: "AUTHOR", password: "pw12345678" }).expect(201);
    const token = (await request(testServer).post("/api/v1/auth/login").send({ email, password: "pw12345678" }).expect(200)).body.accessToken as string;
    const as = (path: string, t: string | null) => (t ? request(testServer).get(`/api/v1${path}`).set("Authorization", `Bearer ${t}`) : request(testServer).get(`/api/v1${path}`));
    await as(`/projects/${pid}/diagrams`, token).expect(404);
    await as(`/projects/${pid}/diagrams/export`, token).expect(404);
    await as(`/blocks/${sampleBlockId}/diagram-image?format=svg`, token).expect(404);
    await as(`/blocks/${sampleBlockId}/diagram-image?format=svg`, null).expect(401);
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

  it("SVG 한 장: 글자가 HTML인 옛 그림은 SVG 글자로 다시 그리고, 색은 다른 프로그램도 읽는 값으로 적는다", async () => {
    const old = await diagramSvg({ mermaidSource: 'flowchart LR\n  A["옛 수신"] --> B["옛 처리"]', svg: '<svg viewBox="0 0 10 10"><foreignObject><div>옛 수신</div></foreignObject></svg>' });
    expect(old).not.toContain("<foreignObject");
    expect(old).toMatch(/<text[\s\S]*옛 처리/);
    expect(old).not.toMatch(/var\(--|color-mix\(/);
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


  it("일괄 zip: 문서별 폴더에 SVG·PNG와 목록이 들어가고, 양식 예시는 고를 때만 넣는다. 감사 로그에 남는다", async () => {
    const res = await fetchBinary(`/projects/${pid}/diagrams/export`).expect(200);
    expect(res.headers["content-type"]).toBe("application/zip");
    expect(decodeURIComponent(res.headers["content-disposition"])).toMatch(/도식내보내기체계_도식_\d{8}\.zip/);
    const zip = await JSZip.loadAsync(res.body as Buffer);
    const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
    expect(names.filter((n) => n.endsWith(".svg"))).toHaveLength(1);
    expect(names).toContain(names.find((n) => n.endsWith("/SDD/3.2_수신_처리 흐름.png")));
    const listing = await zip.file(/목록\.txt$/)[0].async("string");
    expect(listing).toContain("수신/처리 흐름");
    expect(listing).toContain("작성함");

    const withSamples = await JSZip.loadAsync((await fetchBinary(`/projects/${pid}/diagrams/export?includeSamples=1&documentId=${docId}`).expect(200)).body as Buffer);
    expect(Object.keys(withSamples.files).filter((n) => n.endsWith(".png")).length).toBeGreaterThan(1);

    const logs = (await api.get(`/audit-logs?action=DIAGRAMS_EXPORTED&projectId=${pid}`).expect(200)).body as { detail: { count: number } }[];
    expect(logs[0]?.detail.count).toBeGreaterThan(0);
  }, 120_000);

  it("일괄 내보내기는 사용자마다 한 번에 하나만 돈다(동시에 두 번 요청하면 하나는 429)", async () => {
    const [a, b] = await Promise.all([fetchBinary(`/projects/${pid}/diagrams/export`), fetchBinary(`/projects/${pid}/diagrams/export`)]);
    expect([a.status, b.status].sort()).toEqual([200, 429]);
  }, 120_000);
});

describe.skipIf(!CHROME_PATH)("도식 렌더러의 외부 요청 차단과 크기 상한", () => {
  afterAll(async () => {
    await closeDiagramRenderer();
  });

  it("도식 코드나 SVG 안의 http 이미지 주소로 서버가 접속하지 않는다", async () => {
    let hits = 0;
    const srv = http.createServer((_req, res) => {
      hits++;
      res.end();
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
    const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}/x.png`;
    try {
      await renderMermaid(`flowchart LR\n  A@{ img: "${url}", label: "그림", pos: "t", h: 60 }\n  A --> B["끝"]`).catch(() => null);
      await svgToPrintPng(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><image href="${url}" width="100" height="50"/></svg>`);
      expect(hits).toBe(0);
    } finally {
      srv.close();
    }
  }, 60_000);

  it("세로로 매우 긴 도식은 PNG 높이를 상한에 맞추고, 기록한 해상도도 함께 낮춰 인쇄 크기를 유지한다", async () => {
    const tall = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 8000"><rect width="200" height="8000" fill="#ccc"/></svg>';
    const png = (await svgToPrintPng(tall)).png;
    expect(chunks(png).get("IHDR")!.readUInt32BE(4)).toBeLessThanOrEqual(10_000);
    expect(dpiOf(png)).toBeLessThan(300);
  }, 60_000);
});
