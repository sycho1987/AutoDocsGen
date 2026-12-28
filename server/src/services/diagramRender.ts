import fs from "fs";
import path from "path";
import puppeteer, { Browser, Page } from "puppeteer-core";
import { HttpError } from "../http";
import { CHROME_PATH } from "./chrome";
import { createSlots } from "./concurrency";

// 다이어그램(Mermaid 코드)을 서버에서 SVG로 렌더링하고 문법을 검증한다.
//  - 서버에 번들된 mermaid(node_modules/mermaid, 웹과 같은 버전으로 고정)를 headless Chrome에 직접 주입하므로 CDN·네트워크가 필요 없다.
//  - 저장 시점에 한 번 렌더링해 리비전 payload에 SVG를 함께 저장한다 → 화면·미리보기·PDF가 같은 결과를 쓰고,
//    나중에 mermaid 버전이 바뀌어도 이미 확정된 버전의 모양이 달라지지 않는다.

export const MERMAID_VERSION: string = JSON.parse(
  fs.readFileSync(require.resolve("mermaid/package.json"), "utf-8")
).version;
const MERMAID_BUNDLE = path.join(path.dirname(require.resolve("mermaid/package.json")), "dist", "mermaid.min.js");

/** Mermaid 설정. 편집기 미리보기(web/src/lib/mermaidConfig.ts)와 같아야 한다(test/diagram.test.ts가 확인). */
export const MERMAID_CONFIG = {
  startOnLoad: false,
  theme: "neutral",
  securityLevel: "strict",
  // 색을 CSS 계산식(var·color-mix)이 아니라 색 값으로 적는다: 내려받은 SVG를 한글·PowerPoint에서 열어도 색이 보인다.
  output: { cssVariables: false },
  // 본문 폭(155mm)에 넣었을 때 글자가 작아지지 않는 폭, 식별자(D-CON-SFR-103)가 한 줄에 들어가는 줄바꿈 폭.
  gantt: { useWidth: 784 },
  flowchart: { wrappingWidth: 136, padding: 8 },
  // 간트 막대: neutral 기본값은 흰 바탕에서 흐리다.
  themeVariables: { taskBkgColor: "dimgray", taskBorderColor: "dimgray", taskTextColor: "white" },
};

const IDLE_CLOSE_MS = Number(process.env.DIAGRAM_RENDER_IDLE_MS) || 10_000;
let browserPromise: Promise<Browser> | null = null;
let idleTimer: NodeJS.Timeout | null = null;
/** 지금 열려 있는(또는 열고 있는) 렌더링 페이지 수 — 0일 때만 쉬는 브라우저를 닫는다 */
let activePages = 0;

async function getBrowser(): Promise<Browser> {
  if (!CHROME_PATH) throw new Error("로컬 Chrome을 찾을 수 없어 다이어그램을 렌더링할 수 없습니다.");
  if (!browserPromise) {
    const launching = puppeteer.launch({ executablePath: CHROME_PATH, headless: true });
    browserPromise = launching;
    // 예전 브라우저가 늦게 끊겨도 새로 띄운 것을 잊지 않게, 자기 자신일 때만 비운다.
    const forget = () => {
      if (browserPromise === launching) browserPromise = null;
    };
    launching.then((b) => b.on("disconnected", forget)).catch(forget);
  }
  return browserPromise;
}

function cancelIdleClose() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
}

// 마지막 페이지가 닫히고 IDLE_CLOSE_MS 동안 새 렌더링이 없으면 브라우저를 닫는다.
// 렌더링이 시작되면 타이머를 취소하고, 타이머가 돌 때도 열린 페이지가 있으면 닫지 않는다(그리는 중에 닫혀 500이 나지 않게).
function scheduleIdleClose() {
  cancelIdleClose();
  if (activePages > 0) return;
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (activePages === 0) void closeDiagramRenderer();
  }, IDLE_CLOSE_MS);
  idleTimer.unref();
}

/** 렌더러 브라우저를 닫는다(테스트 종료 시 등). 이후 요청이 오면 다시 뜬다. */
export async function closeDiagramRenderer(): Promise<void> {
  cancelIdleClose();
  const pending = browserPromise;
  browserPromise = null;
  if (pending) await (await pending.catch(() => null))?.close().catch(() => {});
}

// 서버 전체에서 동시에 여는 렌더링 페이지 수(도식 저장·이미지 내보내기·발표자료 등이 함께 쓴다).
// 읽기 권한만으로 일괄 내보내기를 여러 번 걸어도 Chrome 작업이 한꺼번에 몰리지 않도록 줄을 세운다.
const RENDER_CONCURRENCY = Math.max(1, Number(process.env.DIAGRAM_RENDER_CONCURRENCY ?? 3));
const withRenderSlot = createSlots(RENDER_CONCURRENCY);

/**
 * 렌더링용 페이지를 열어 fn을 실행하고 닫는다. 동시 실행 수를 제한하고,
 * data: 주소가 아닌 모든 요청(예: Mermaid 이미지 노드의 http 주소)을 막아 서버가 외부·내부망에 접속하지 않게 한다.
 */
async function withPage<T>(fn: (page: Page) => Promise<T>): Promise<T> {
  return withRenderSlot(async () => {
    let page: Page | null = null;
    activePages++;
    cancelIdleClose();
    try {
      const browser = await getBrowser();
      page = await browser.newPage();
      await page.setRequestInterception(true);
      page.on("request", (r) => {
        const url = r.url();
        if (url.startsWith("data:") || url === "about:blank") void r.continue();
        else void r.abort("blockedbyclient");
      });
      return await fn(page);
    } finally {
      await page?.close().catch(() => {});
      activePages--;
      scheduleIdleClose();
    }
  });
}

export interface RenderedDiagram {
  svg: string;
  renderer: string;
}

/**
 * Mermaid 코드를 검증하고 SVG로 렌더링한다. 문법 오류는 422(HttpError)로 던져 사용자에게 오류 위치를 그대로 보여 준다.
 * securityLevel "strict"라 라벨의 HTML/스크립트는 제거된다. 글자는 SVG 글자(<text>)라 다른 프로그램에서도 보인다.
 */
export async function renderMermaid(source: string): Promise<RenderedDiagram> {
  return withPage(async (page) => {
    await page.setContent("<!doctype html><html><body></body></html>");
    await page.addScriptTag({ path: MERMAID_BUNDLE });
    const result = await page.evaluate(async (code: string, config: object) => {
      const m = (globalThis as unknown as { mermaid: { initialize: (c: object) => void; parse: (c: string) => Promise<unknown>; render: (id: string, c: string) => Promise<{ svg: string }> } }).mermaid;
      m.initialize(config);
      try {
        await m.parse(code);
        const { svg } = await m.render("diagram", code);
        return { ok: true as const, svg };
      } catch (e) {
        return { ok: false as const, error: String((e as Error).message ?? e) };
      }
    }, source, MERMAID_CONFIG);
    if (!result.ok) throw new HttpError(422, `다이어그램 코드에 오류가 있습니다: ${result.error.split("\n").slice(0, 3).join(" ")}`);
    return { svg: result.svg, renderer: `mermaid@${MERMAID_VERSION}` };
  });
}

export interface RasterImage {
  png: Buffer;
  /** CSS 픽셀 크기(그림이 차지하는 크기). 실제 PNG 픽셀은 여기에 scale을 곱한 값이다. */
  width: number;
  height: number;
  /** 실제로 쓴 배율(세로가 너무 길면 요청한 배율보다 낮아진다) */
  scale?: number;
}

/** SVG가 원래 그려진 폭(CSS px). viewBox가 없으면 800. */
function naturalWidthOf(svg: string): number {
  const viewBox = svg.match(/viewBox="([\d.\s-]+)"/)?.[1]?.trim().split(/\s+/).map(Number);
  return viewBox && viewBox[2] > 0 ? viewBox[2] : 800;
}

/** SVG를 PNG로 바꾼다(발표자료처럼 SVG를 그대로 못 쓰는 곳용). 흰 배경, 2배 해상도. */
export async function svgToPng(svg: string, maxWidth = 1400): Promise<RasterImage> {
  const width = Math.max(200, Math.min(maxWidth, Math.ceil(naturalWidthOf(svg))));
  return rasterize(svg, width, 2);
}

/** 한글 본문 폭(mm). 별첨 양식의 쪽 설정(A4, 좌우 여백 25mm)에서 본문이 차지하는 폭. */
export const PRINT_BODY_WIDTH_MM = 155;
const BOX_PADDING_PX = 8;

/**
 * 인쇄용 PNG: 도식을 원래 크기로 두되 본문 폭(155mm)을 넘으면 그 폭에 맞춰 줄이고, dpi 해상도로 그린다.
 * PNG에 해상도(pHYs)를 기록하므로 한글·Word에 넣으면 같은 실제 크기(mm)로 들어간다.
 */
export async function svgToPrintPng(svg: string, opts: { dpi?: number; maxWidthMm?: number } = {}): Promise<RasterImage> {
  const dpi = opts.dpi ?? 300;
  const maxCss = Math.floor(((opts.maxWidthMm ?? PRINT_BODY_WIDTH_MM) / 25.4) * 96) - BOX_PADDING_PX * 2;
  const width = Math.max(80, Math.min(maxCss, Math.ceil(naturalWidthOf(svg))));
  const r = await rasterize(svg, width, dpi / 96);
  // 세로가 길어 배율을 낮췄으면 기록하는 해상도도 낮춰 인쇄 크기(mm)를 그대로 유지한다.
  return { ...r, png: setPngDpi(r.png, Math.round(96 * (r.scale ?? dpi / 96))) };
}

/** PNG 세로 픽셀 상한. 세로로 매우 긴 도식은 배율을 낮춰 이 높이에 맞춘다(메모리·Chrome 한계). */
const MAX_PNG_HEIGHT_PX = 10_000;

async function rasterize(svg: string, width: number, scale: number): Promise<RasterImage> {
  return withPage(async (page) => {
    await page.setViewport({ width: width + 40, height: 800, deviceScaleFactor: scale });
    // 인라인 SVG의 width:100%/max-width 스타일이 폭을 좌우하지 않도록 고정 폭 상자에 넣는다.
    await page.setContent(
      `<!doctype html><html><body style="margin:0;background:#fff"><div id="box" style="display:inline-block;width:${width}px;padding:${BOX_PADDING_PX}px;background:#fff">${svg}</div></body></html>`
    );
    await page.evaluate(`(() => {
      const el = document.querySelector("#box svg");
      if (el) {
        el.removeAttribute("height");
        el.setAttribute("width", "${width}");
        el.style.cssText = "width:${width}px;max-width:none;height:auto;display:block";
      }
    })()`);
    const box = await page.$("#box");
    if (!box) throw new Error("SVG 렌더링 상자를 찾을 수 없습니다.");
    const bounds = await box.boundingBox();
    const cssHeight = bounds?.height ?? width * 0.6;
    let used = scale;
    if (cssHeight * scale > MAX_PNG_HEIGHT_PX) {
      used = MAX_PNG_HEIGHT_PX / cssHeight;
      await page.setViewport({ width: width + 40, height: 800, deviceScaleFactor: used });
    }
    const png = Buffer.from(await box.screenshot({ type: "png" }));
    return { png, width: Math.round(bounds?.width ?? width), height: Math.round(cssHeight), scale: used };
  });
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** PNG에 해상도(pHYs 청크, 미터당 픽셀)를 기록한다. 이미 있으면 바꾼다. PNG가 아니면 그대로 돌려준다. */
export function setPngDpi(png: Buffer, dpi: number): Buffer {
  const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (png.length < 33 || !png.subarray(0, 8).equals(SIGNATURE)) return png;
  const ppm = Math.round(dpi / 0.0254);
  const data = Buffer.alloc(9);
  data.writeUInt32BE(ppm, 0);
  data.writeUInt32BE(ppm, 4);
  data.writeUInt8(1, 8); // 단위: 미터
  const type = Buffer.from("pHYs", "ascii");
  const chunk = Buffer.alloc(21);
  chunk.writeUInt32BE(9, 0);
  type.copy(chunk, 4);
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(Buffer.concat([type, data])), 17);

  const parts: Buffer[] = [SIGNATURE];
  let offset = 8;
  while (offset + 8 <= png.length) {
    const len = png.readUInt32BE(offset);
    const kind = png.toString("ascii", offset + 4, offset + 8);
    const end = offset + 12 + len;
    if (end > png.length) return png; // 깨진 PNG는 건드리지 않는다
    if (kind !== "pHYs") parts.push(png.subarray(offset, end));
    if (kind === "IHDR") parts.push(chunk);
    offset = end;
  }
  return Buffer.concat(parts);
}

/** 이미지 파일의 화면 크기(픽셀). 슬라이드에 비율을 유지해 넣을 때 쓴다. */
export async function measureImage(data: Buffer, mime: string): Promise<{ width: number; height: number }> {
  return withPage(async (page) => {
    await page.setContent("<!doctype html><html><body></body></html>");
    return (await page.evaluate(
      `new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
        img.onerror = () => reject(new Error("이미지를 읽을 수 없습니다."));
        img.src = ${JSON.stringify(`data:${mime};base64,${data.toString("base64")}`)};
      })`
    )) as { width: number; height: number };
  });
}
