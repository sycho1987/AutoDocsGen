// PDF의 글자를 쪽마다 뽑아 JSON으로 내보낸다: node pdf_text.mjs 파일
// 올린 PDF를 서버 프로세스 안에서 읽지 않으려고 따로 실행한다(services/sourceText.ts가 시간·메모리·출력 크기를 제한).
import fs from "node:fs";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const MAX_PAGES = 1000;
const doc = await getDocument({ data: new Uint8Array(fs.readFileSync(process.argv[2])), isEvalSupported: false, useSystemFonts: true, verbosity: 0 }).promise;
const pages = [];
for (let n = 1; n <= Math.min(doc.numPages, MAX_PAGES); n++) {
  const page = await doc.getPage(n);
  const { items } = await page.getTextContent();
  pages.push(items.map((i) => ("str" in i ? i.str + (i.hasEOL ? "\n" : "") : "")).join(""));
  page.cleanup();
}
process.stdout.write(JSON.stringify({ pageCount: doc.numPages, pages }));
