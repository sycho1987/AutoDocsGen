import init, { HwpDocument } from "@rhwp/core";
import wasmUrl from "@rhwp/core/rhwp_bg.wasm?url";

// 한글(HWP·HWPX) 파일을 브라우저에서 쪽 그림(SVG)으로 그린다. @rhwp/core(MIT, Rust→WASM)를 쓰며
// WASM은 앱과 함께 배포된 파일(외부 CDN 없음)이고, 이 모듈은 미리보기를 처음 열 때만 불러온다(동적 import).

let ready: Promise<unknown> | null = null;

function ensureReady(): Promise<unknown> {
  if (!ready) {
    // 줄 나눔 계산에 글자 폭이 필요하다(rhwp 안내: 초기화 전에 등록).
    let ctx: CanvasRenderingContext2D | null = null;
    let lastFont = "";
    (globalThis as { measureTextWidth?: (font: string, text: string) => number }).measureTextWidth = (font, text) => {
      ctx ??= document.createElement("canvas").getContext("2d");
      if (!ctx) return text.length * 10;
      if (font !== lastFont) {
        ctx.font = font;
        lastFont = font;
      }
      return ctx.measureText(text).width;
    };
    ready = init({ module_or_path: wasmUrl }).catch((err) => {
      ready = null;
      throw err;
    });
  }
  return ready;
}

export interface HwpPages {
  pageCount: number;
  /** 쪽(0부터)을 SVG 글로 그린다. */
  renderPage(index: number): string;
  close(): void;
}

/** 한글 파일을 연다. 형식이 아니거나 암호 문서면 오류(message에 rhwp의 설명). */
export async function openHwp(bytes: Uint8Array): Promise<HwpPages> {
  await ensureReady();
  const doc = new HwpDocument(bytes);
  return {
    pageCount: doc.pageCount(),
    renderPage: (i) => doc.renderPageSvg(i),
    close: () => doc.free(),
  };
}
