import puppeteer, { Browser } from "puppeteer-core";
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRef, PDFString, StandardFonts } from "pdf-lib";
import { BODY_FONT, RULE_THICKNESS } from "../render/styles";
import { CHROME_PATH } from "./chrome";
import { BodyPrintChunk, PrintChunk, PrintPlan, renderDocumentVersionPrintPlan } from "../render";
import { DocRef } from "../render/data";

// 별첨1-2 서식 규정 "여백주기": 위쪽 5, 아래쪽 5, 왼쪽 30, 오른쪽 25, 머리말 20, 꼬리말 20(mm).
// 머리말·꼬리말 영역을 포함한 실제 본문 여백으로 환산한 값이다(서식 예시의 머리말 선 ≈ 33mm, 꼬리말 선 ≈ 272mm 위치에 맞춤).
const MARGIN = { top: "36mm", bottom: "26mm", left: "30mm", right: "25mm" };
const MM_TO_PT = 72 / 25.4;

// Chromium은 머리말/꼬리말 템플릿을 여백 영역 안에서 상하로 약 5mm 안쪽으로 배치하므로, 서식 예시의 선 위치(머리말 ≈ 34mm,
// 꼬리말 ≈ 275mm)에 맞도록 bottom/top 값을 그만큼 보정했다.
function headerTemplate(plan: PrintPlan, label: string | null): string {
  const box = label
    ? `<span style="border:0.25mm solid #000;font-size:9pt;font-style:italic;padding:0 2.5mm;margin-left:6mm;white-space:nowrap;">${label}</span>`
    : "";
  return `<div style="position:relative;width:100%;height:${MARGIN.top};font-family:${BODY_FONT};color:#000;-webkit-print-color-adjust:exact;">
    <div style="position:absolute;left:${MARGIN.left};right:${MARGIN.right};bottom:7mm;display:flex;justify-content:space-between;align-items:flex-end;
                border-bottom:${RULE_THICKNESS} solid #000;padding-bottom:1mm;font-size:11pt;">
      <span>${plan.headerTitle}</span>${box}
    </div></div>`;
}

function footerTemplate(plan: PrintPlan): string {
  return `<div style="position:relative;width:100%;height:${MARGIN.bottom};font-family:${BODY_FONT};color:#000;-webkit-print-color-adjust:exact;">
    <div style="position:absolute;left:${MARGIN.left};right:${MARGIN.right};top:9mm;border-top:${RULE_THICKNESS} solid #000;
                padding-top:1.5mm;text-align:right;font-size:11pt;">${plan.docNumber}</div></div>`;
}

async function printChunk(browser: Browser, plan: PrintPlan, chunk: PrintChunk): Promise<Uint8Array> {
  const page = await browser.newPage();
  try {
    await page.setContent(chunk.html, { waitUntil: "load" });
    return await page.pdf({
      format: "a4",
      margin: MARGIN,
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: headerTemplate(plan, chunk.headerLabel),
      footerTemplate: footerTemplate(plan),
      // 목차 쪽번호를 만들기 위해 제목(h1~h6)이 시작하는 쪽을 PDF 개요(outline)로 받아 온다.
      outline: true,
    });
  } finally {
    await page.close();
  }
}

function pdfText(obj: unknown): string {
  if (obj instanceof PDFHexString || obj instanceof PDFString) return obj.decodeText();
  return "";
}

// Chromium이 만든 PDF 개요에서 "3.4.1 제목" 형태로 시작하는 항목의 장절번호 → 시작 쪽(0-base)을 모은다.
function readOutlinePages(doc: PDFDocument): Map<string, number> {
  const result = new Map<string, number>();
  const pageRefs = doc.getPages().map((p) => p.ref.toString());
  const root = doc.catalog.lookupMaybe(PDFName.of("Outlines"), PDFDict);
  if (!root) return result;

  const pageIndexOf = (item: PDFDict): number => {
    let dest = item.lookup(PDFName.of("Dest"));
    if (!dest) {
      const action = item.lookupMaybe(PDFName.of("A"), PDFDict);
      dest = action?.lookup(PDFName.of("D"));
    }
    if (dest instanceof PDFArray) {
      const ref = dest.get(0);
      if (ref instanceof PDFRef) return pageRefs.indexOf(ref.toString());
    }
    return -1;
  };

  const visit = (first: PDFDict | undefined) => {
    for (let item = first; item; item = item.lookupMaybe(PDFName.of("Next"), PDFDict)) {
      const title = pdfText(item.lookup(PDFName.of("Title"))).trim();
      const m = /^(\S+)\s/.exec(title + " ");
      const pageIdx = pageIndexOf(item);
      if (m && pageIdx >= 0 && !result.has(m[1])) result.set(m[1], pageIdx);
      visit(item.lookupMaybe(PDFName.of("First"), PDFDict));
    }
  };
  visit(root.lookupMaybe(PDFName.of("First"), PDFDict));
  return result;
}

// 표지~목차는 쪽번호 없이, 본문 1장부터 하단 중앙에 "- N -"을 그려 넣는다. 장(chunk)마다 별도 PDF로 렌더링하므로
// Puppeteer의 pageNumber가 매번 1로 초기화되어, 병합 후 전체 기준으로 pdf-lib이 직접 그린다.
export async function renderVersionPdf(ref: DocRef): Promise<Uint8Array | null> {
  const plan = await renderDocumentVersionPrintPlan(ref);
  if (!plan) return null;
  if (!CHROME_PATH) throw new Error("로컬 Chrome을 찾을 수 없어 PDF를 생성할 수 없습니다.");

  const browser = await puppeteer.launch({ executablePath: CHROME_PATH, headless: true });
  let frontPdfs: Uint8Array[];
  let tocPdf: Uint8Array;
  let bodyPdfs: Uint8Array[];
  try {
    bodyPdfs = await Promise.all(plan.body.map((c: BodyPrintChunk) => printChunk(browser, plan, c)));

    // 각 장이 시작하는 본문 쪽번호(1부터)를 모아 목차에 채운다.
    const tocPages = new Map<string, number>();
    let nextBodyPage = 1;
    for (let i = 0; i < plan.body.length; i++) {
      const doc = await PDFDocument.load(bodyPdfs[i]);
      const outline = readOutlinePages(doc);
      for (const no of plan.body[i].sectionNos) {
        tocPages.set(no, nextBodyPage + (outline.get(no) ?? 0));
      }
      nextBodyPage += doc.getPageCount();
    }

    frontPdfs = await Promise.all(plan.front.map((c) => printChunk(browser, plan, c)));
    tocPdf = await printChunk(browser, plan, plan.buildToc(tocPages));
  } finally {
    await browser.close();
  }

  const merged = await PDFDocument.create();
  const font = await merged.embedFont(StandardFonts.TimesRoman);
  const append = async (bytes: Uint8Array, numberFrom: number | null): Promise<number> => {
    const src = await PDFDocument.load(bytes);
    const pages = await merged.copyPages(src, src.getPageIndices());
    let n = numberFrom ?? 0;
    for (const p of pages) {
      merged.addPage(p);
      if (numberFrom !== null) {
        const label = `- ${n} -`;
        const size = 11;
        // 꼬리말 선 아래 문서번호와 같은 줄, 본문 폭의 가운데
        const centerX = (30 * MM_TO_PT + (p.getWidth() - 25 * MM_TO_PT)) / 2;
        p.drawText(label, { x: centerX - font.widthOfTextAtSize(label, size) / 2, y: 15.5 * MM_TO_PT, size, font });
        n += 1;
      }
    }
    return n;
  };

  for (const pdf of [...frontPdfs, tocPdf]) await append(pdf, null);
  let pageNo = 1;
  for (const pdf of bodyPdfs) pageNo = await append(pdf, pageNo);
  return merged.save();
}
