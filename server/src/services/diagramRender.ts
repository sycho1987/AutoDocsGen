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
export async function renderMermaid(source: string): Promise<RenderedDiagram> {
  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    await page.setContent("<!doctype html><html><body></body></html>");
    await page.addScriptTag({ path: MERMAID_BUNDLE });
    const result = await page.evaluate(async (code: string) => {
      const m = (globalThis as unknown as { mermaid: { initialize: (c: object) => void; parse: (c: string) => Promise<unknown>; render: (id: string, c: string) => Promise<{ svg: string }> } }).mermaid;
      m.initialize({ startOnLoad: false, theme: "neutral", securityLevel: "strict" });
      try {
        await m.parse(code);
        const { svg } = await m.render("diagram", code);
        return { ok: true as const, svg };
      } catch (e) {
        return { ok: false as const, error: String((e as Error).message ?? e) };
      }
    }, source);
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

/** SVG를 PNG로 바꾼다(발표자료처럼 SVG를 그대로 못 쓰는 곳용). 흰 배경, 2배 해상도. */
export async function svgToPng(svg: string, maxWidth = 1400): Promise<RasterImage> {
  const viewBox = svg.match(/viewBox="([\d.\s-]+)"/)?.[1]?.trim().split(/\s+/).map(Number);
  const naturalWidth = viewBox && viewBox[2] > 0 ? viewBox[2] : 800;
  const width = Math.max(200, Math.min(maxWidth, Math.ceil(naturalWidth)));
  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    await page.setViewport({ width: width + 40, height: 800, deviceScaleFactor: 2 });
    // 인라인 SVG의 width:100%/max-width 스타일이 폭을 좌우하지 않도록 고정 폭 상자에 넣는다.
    await page.setContent(
      `<!doctype html><html><body style="margin:0;background:#fff"><div id="box" style="display:inline-block;width:${width}px;padding:8px;background:#fff">${svg}</div></body></html>`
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
