import fs from "fs";
import path from "path";
import puppeteer from "puppeteer-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "../src/db";
import { HttpError } from "../src/http";
import { renderDocumentVersionHtml } from "../src/render";
import { CHROME_PATH } from "../src/services/chrome";
import { DIAGRAM_TYPES, stubMermaidFor } from "../src/services/diagram";
import { closeDiagramRenderer, MERMAID_CONFIG, MERMAID_VERSION, renderMermaid } from "../src/services/diagramRender";
import { renderVersionPdf } from "../src/services/pdfExport";
import { Api, createProjectWithDoc, getDocumentDetail, loginClient, pdfStr } from "./helpers";

// Chrome이 없는 환경에서는 렌더링이 필요한 테스트를 건너뛴다.
const needsChrome = describe.skipIf(!CHROME_PATH);

afterAll(async () => {
  await closeDiagramRenderer();
});

let api: Api;
beforeAll(async () => {
  api = await loginClient();
});

async function pdfText(bytes: Uint8Array): Promise<string> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true, verbosity: 0 }).promise;
  let out = "";
  for (let i = 1; i <= doc.numPages; i++) out += (await (await doc.getPage(i)).getTextContent()).items.map((it) => ("str" in it ? pdfStr(it.str) : "")).join(" ") + "\n";
  return out.replace(/\s+/g, "");
}

describe("도식 유형 목록", () => {
  it("API가 유형 목록을 돌려주고, Mermaid가 직접 지원하지 않는 유스케이스에는 근사 안내가 붙는다", async () => {
    const types = (await api.get("/diagram-types").expect(200)).body as { id: string; label: string; approximation?: string }[];
    expect(types.map((t) => t.id)).toEqual(DIAGRAM_TYPES.map((t) => t.id));
    expect(types.find((t) => t.id === "usecase")?.approximation).toMatch(/근사/);
    expect(types.filter((t) => t.approximation).map((t) => t.id)).toEqual(["usecase"]);
  });

  it("diagram-preview는 유형별 시작 코드를 돌려주고 알 수 없는 유형은 422", async () => {
    const res = await api.post("/blocks/00000000-0000-0000-0000-000000000000/diagram-preview", { diagramType: "sequence", prompt: "설명" }).expect(200);
    expect(res.body.mermaidSource).toMatch(/^sequenceDiagram/);
    await api.post("/blocks/00000000-0000-0000-0000-000000000000/diagram-preview", { diagramType: "nope", prompt: "" }).expect(422);
  });
});

needsChrome("서버 렌더링과 검증", () => {
  it("올바른 코드는 SVG와 렌더러 버전을 돌려준다", async () => {
    const r = await renderMermaid("flowchart TD\n A[\"시작\"] --> B[\"끝\"]");
    expect(r.svg).toContain("<svg");
    expect(r.svg).toContain("시작");
    expect(r.renderer).toBe(`mermaid@${MERMAID_VERSION}`);
  });

  it("문법 오류는 422로 알려 준다", async () => {
    const err = await renderMermaid("flowchart TD\n A --> ").catch((e) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).status).toBe(422);
    expect((err as HttpError).message).toMatch(/다이어그램 코드에 오류/);
  });

  it.each(DIAGRAM_TYPES.map((t) => t.id))("'%s' 유형의 시작 코드(뼈대)는 그대로 렌더링된다", async (id) => {
    const r = await renderMermaid(stubMermaidFor(id, "설명 텍스트"));
    expect(r.svg).toContain("<svg");
  });
});

needsChrome("리비전 저장과 svg", () => {
  async function blockIn(chapterNo: string) {
    const { project, doc } = await createProjectWithDoc(api, "SDD", { managingOrg: "방위사업청 000팀" });
    const sec = (await getDocumentDetail(api, project.id, doc.id)).sections.find((s) => s.chapterNo === chapterNo)!;
    const block = (await api.post(`/sections/${sec.id}/blocks`, { blockType: "DIAGRAM", scope: "LOCAL", orderIndex: 99 }).expect(201)).body;
    return { project, doc, block };
  }

  it("mermaidSource를 저장하면 서버가 svg와 renderer를 payload에 함께 저장한다", async () => {
    const { block } = await blockIn("3.2");
    const rev = (await api.post(`/blocks/${block.id}/revisions`, { payload: { diagramType: "flowchart", mermaidSource: stubMermaidFor("flowchart", "x"), caption: "순서도" } }).expect(201)).body;
    expect(rev.payload.svg).toContain("<svg");
    expect(rev.payload.renderer).toBe(`mermaid@${MERMAID_VERSION}`);
    expect(rev.payload.caption).toBe("순서도");
  });

  it("문법 오류가 있는 코드는 422로 거부되고 리비전이 만들어지지 않는다", async () => {
    const { block } = await blockIn("3.2");
    const res = await api.post(`/blocks/${block.id}/revisions`, { payload: { mermaidSource: "sequenceDiagram\n A->>" } }).expect(422);
    expect(res.body.detail).toMatch(/다이어그램 코드에 오류/);
    expect((await api.get(`/blocks/${block.id}/revisions`).expect(200)).body).toEqual([]);
  });

  it("클라이언트가 보낸 svg는 신뢰하지 않는다(서버가 만든 것으로 덮어쓰고, 다이어그램이 아니면 버린다)", async () => {
    const { block } = await blockIn("3.2");
    const evil = "<svg><script>alert(1)</script></svg>";
    const rev = (await api.post(`/blocks/${block.id}/revisions`, { payload: { mermaidSource: "flowchart TD\n A[\"a\"] --> B[\"b\"]", svg: evil, renderer: "fake" } }).expect(201)).body;
    expect(rev.payload.svg).not.toContain("alert(1)");
    expect(rev.payload.renderer).toBe(`mermaid@${MERMAID_VERSION}`);

    const other = (await api.post(`/blocks/${block.id}/revisions`, { payload: { markdown: "텍스트", svg: evil } }).expect(201)).body;
    expect(other.payload.svg).toBeUndefined();
  });

  it("라벨에 넣은 스크립트는 SVG에 남지 않는다(securityLevel strict)", async () => {
    const r = await renderMermaid("flowchart TD\n A[\"<script>alert(1)</script><img src=x onerror=alert(2)>\"] --> B[\"b\"]");
    // 넣은 태그는 글자(&lt;img …&gt;)로만 보인다: 실제 태그와 그 속성에는 없어야 한다.
    const tags = (r.svg.match(/<[^>]+>/g) ?? []).join("\n");
    expect(tags).not.toMatch(/<(script|img|foreignObject)\b/i);
    expect(tags).not.toMatch(/\son\w+\s*=/i);
  });
});

needsChrome("인쇄·미리보기 출력", () => {
  async function docWithDiagram(payload: Record<string, unknown> | "legacy") {
    const { project, doc } = await createProjectWithDoc(api, "SDD", { managingOrg: "방위사업청 000팀" });
    const sec = (await getDocumentDetail(api, project.id, doc.id)).sections.find((s) => s.chapterNo === "3.2")!;
    const block = (await api.post(`/sections/${sec.id}/blocks`, { blockType: "DIAGRAM", scope: "LOCAL", orderIndex: 99 }).expect(201)).body;
    if (payload === "legacy") {
      // 렌더러 도입 전 리비전처럼 svg 없이 직접 저장한다.
      await pool.query(`INSERT INTO content_block_revisions (block_id, revision_no, payload) VALUES ($1, 1, $2)`, [
        block.id,
        JSON.stringify({ mermaidSource: "flowchart TD\n L1[\"레거시 노드\"] --> L2[\"다음\"]", caption: "옛 도식" }),
      ]);
    } else {
      await api.post(`/blocks/${block.id}/revisions`, { payload }).expect(201);
    }
    const version = (await api.post(`/documents/${doc.id}/versions`, { changeSummary: "도식" }).expect(201)).body;
    return version.id as string;
  }

  it("미리보기 HTML에는 저장된 SVG가 들어가고 CDN 스크립트와 script 태그가 없다(폐쇄망에서도 동일)", async () => {
    const versionId = await docWithDiagram({ mermaidSource: "flowchart TD\n N1[\"저장된 노드\"] --> N2[\"다음\"]", caption: "저장 도식" });
    const html = (await renderDocumentVersionHtml(versionId))!;
    expect(html).toContain('<div class="diagram"><svg');
    expect(html).toContain("저장된 노드");
    expect(html).not.toContain("cdn.jsdelivr");
    expect(html).not.toMatch(/<script/i);
  });

  it("svg가 없는 옛 리비전은 내보낼 때 서버가 렌더링해 채운다", async () => {
    const versionId = await docWithDiagram("legacy");
    const html = (await renderDocumentVersionHtml(versionId))!;
    expect(html).toContain('<div class="diagram"><svg');
    expect(html).toContain("레거시 노드");
  });

  it("문서 CSS 안에서도 노드 라벨이 노드 밖으로 넘치거나 잘리지 않는다(본문 서식 상속 방지)", async () => {
    const versionId = await docWithDiagram({
      mermaidSource: 'flowchart LR\n R["STRUCTDEMO"] --> A["상태관리 CSU<br/>D-HDEV-001-003"]\n R --> B["입력처리 CSU<br/>D-HDEV-001-001"]\n R --> C["출력처리 CSU"]',
      caption: "라벨 폭",
    });
    const html = (await renderDocumentVersionHtml(versionId))!;
    const browser = await puppeteer.launch({ executablePath: CHROME_PATH, headless: true });
    try {
      const page = await browser.newPage();
      await page.setContent(html);
      const overflow = await page.evaluate(() =>
        [...document.querySelectorAll(".diagram .node")].map((n) => {
          const text = n.querySelector("text")!.getBoundingClientRect().width;
          const box = n.querySelector("rect, path, polygon")!.getBoundingClientRect().width;
          return { label: n.textContent!.trim().slice(0, 12), text, box };
        })
      );
      expect(overflow.length).toBeGreaterThanOrEqual(4);
      for (const o of overflow) expect(o.text, `${o.label}: 글자 폭 ${o.text} > 노드 폭 ${o.box}`).toBeLessThanOrEqual(o.box + 0.5);
    } finally {
      await browser.close();
    }
  }, 60_000);

  it("PDF에 도식과 '그림 N. 제목' 캡션이 나온다", async () => {
    const versionId = await docWithDiagram({ mermaidSource: "flowchart TD\n P1[\"PDF노드\"] --> P2[\"다음\"]", caption: "PDF 도식 제목" });
    const text = await pdfText((await renderVersionPdf(versionId))!);
    expect(text).toContain("PDF노드");
    expect(text).toMatch(/그림\d+\.PDF도식제목/); // 절에 이미 있는 예시 그림 뒤로 번호가 이어진다
  }, 90_000);
});

describe("버전 일치", () => {
  it("서버와 웹이 같은 mermaid 버전으로 고정되어 있다(화면과 PDF의 모양이 달라지지 않도록)", () => {
    const read = (p: string) => JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", p), "utf-8"));
    const serverPin = read("server/package.json").dependencies.mermaid as string;
    const webPin = read("web/package.json").dependencies.mermaid as string;
    expect(serverPin).toBe(webPin);
    expect(serverPin).toMatch(/^\d+\.\d+\.\d+$/); // ^, ~ 없이 정확한 버전
    expect(MERMAID_VERSION).toBe(serverPin);
    const webInstalled = path.join(__dirname, "..", "..", "web", "node_modules", "mermaid", "package.json");
    if (fs.existsSync(webInstalled)) expect(JSON.parse(fs.readFileSync(webInstalled, "utf-8")).version).toBe(serverPin);
  });

  it("서버와 웹의 mermaid 설정이 같다(미리보기와 저장된 도식의 모양이 달라지지 않도록)", async () => {
    const web = (await import(path.join(__dirname, "..", "..", "web", "src", "lib", "mermaidConfig.ts"))) as { MERMAID_CONFIG: object };
    expect(web.MERMAID_CONFIG).toEqual(MERMAID_CONFIG);
  });
});
