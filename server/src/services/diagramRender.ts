import fs from "fs";
import path from "path";
import puppeteer, { Browser } from "puppeteer-core";
import { HttpError } from "../http";
import { CHROME_PATH } from "./chrome";

// 다이어그램(Mermaid 코드)을 서버에서 SVG로 렌더링하고 문법을 검증한다.
//  - 서버에 번들된 mermaid(node_modules/mermaid, 웹과 같은 버전으로 고정)를 headless Chrome에 직접 주입하므로 CDN·네트워크가 필요 없다.
//  - 저장 시점에 한 번 렌더링해 리비전 payload에 SVG를 함께 저장한다 → 화면·미리보기·PDF가 같은 결과를 쓰고,
//    나중에 mermaid 버전이 바뀌어도 이미 확정된 버전의 모양이 달라지지 않는다.

export const MERMAID_VERSION: string = JSON.parse(
  fs.readFileSync(require.resolve("mermaid/package.json"), "utf-8")
).version;
const MERMAID_BUNDLE = path.join(path.dirname(require.resolve("mermaid/package.json")), "dist", "mermaid.min.js");

const IDLE_CLOSE_MS = 10_000;
let browserPromise: Promise<Browser> | null = null;
let idleTimer: NodeJS.Timeout | null = null;

async function getBrowser(): Promise<Browser> {
  if (!CHROME_PATH) throw new Error("로컬 Chrome을 찾을 수 없어 다이어그램을 렌더링할 수 없습니다.");
  if (!browserPromise) {
    browserPromise = puppeteer.launch({ executablePath: CHROME_PATH, headless: true });
    browserPromise.then((b) => b.on("disconnected", () => (browserPromise = null))).catch(() => (browserPromise = null));
  }
  return browserPromise;
}

function scheduleIdleClose() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => void closeDiagramRenderer(), IDLE_CLOSE_MS);
  idleTimer.unref();
}

/** 렌더러 브라우저를 닫는다(테스트 종료 시 등). 이후 요청이 오면 다시 뜬다. */
export async function closeDiagramRenderer(): Promise<void> {
  if (idleTimer) clearTimeout(idleTimer);
  const pending = browserPromise;
  browserPromise = null;
  if (pending) await (await pending.catch(() => null))?.close().catch(() => {});
}

export interface RenderedDiagram {
  svg: string;
  renderer: string;
}

/**
 * Mermaid 코드를 검증하고 SVG로 렌더링한다. 문법 오류는 422(HttpError)로 던져 사용자에게 오류 위치를 그대로 보여 준다.
 * securityLevel "strict"라 라벨의 HTML/스크립트는 제거된다.
 */
export async function renderMermaid(source: string, opts: { textLabels?: boolean } = {}): Promise<RenderedDiagram> {
  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    await page.setContent("<!doctype html><html><body></body></html>");
    await page.addScriptTag({ path: MERMAID_BUNDLE });
    const result = await page.evaluate(async (code: string, textLabels: boolean) => {
      const m = (globalThis as unknown as { mermaid: { initialize: (c: object) => void; parse: (c: string) => Promise<unknown>; render: (id: string, c: string) => Promise<{ svg: string }> } }).mermaid;
      // textLabels: 글자를 HTML(foreignObject)이 아니라 SVG 글자로 그린다(한글·PowerPoint 등 다른 프로그램에서 여는 SVG 파일용).
      m.initialize({ startOnLoad: false, theme: "neutral", securityLevel: "strict", ...(textLabels ? { htmlLabels: false, flowchart: { htmlLabels: false } } : {}) });
      try {
        await m.parse(code);
        const { svg } = await m.render("diagram", code);
        return { ok: true as const, svg };
      } catch (e) {
        return { ok: false as const, error: String((e as Error).message ?? e) };
      }
    }, source, opts.textLabels === true);
    if (!result.ok) throw new HttpError(422, `다이어그램 코드에 오류가 있습니다: ${result.error.split("\n").slice(0, 3).join(" ")}`);
    return { svg: result.svg, renderer: `mermaid@${MERMAID_VERSION}` };
  } finally {
    await page.close().catch(() => {});
    scheduleIdleClose();
  }
}

export interface RasterImage {
  png: Buffer;
  width: number;
  height: number;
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
  return { ...r, png: setPngDpi(r.png, dpi) };
}

async function rasterize(svg: string, width: number, scale: number): Promise<RasterImage> {
  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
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
    const png = Buffer.from(await box.screenshot({ type: "png" }));
    scheduleIdleClose();
    return { png, width: Math.round(bounds?.width ?? width), height: Math.round(bounds?.height ?? width * 0.6) };
  } finally {
    await page.close().catch(() => {});
  }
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
  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    await page.setContent("<!doctype html><html><body></body></html>");
    const size = (await page.evaluate(
      `new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
        img.onerror = () => reject(new Error("이미지를 읽을 수 없습니다."));
        img.src = ${JSON.stringify(`data:${mime};base64,${data.toString("base64")}`)};
      })`
    )) as { width: number; height: number };
    scheduleIdleClose();
    return size;
  } finally {
    await page.close().catch(() => {});
  }
}
