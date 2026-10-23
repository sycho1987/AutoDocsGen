// docs/manual/manual.md → docs/manual/AutoDocsGen-사용자매뉴얼.pdf (markdown-it + 설치된 Chrome)
// 다른 문서: node scripts/build_manual.js <docs/manual 안의 md 이름> <PDF 이름>
//   예) node scripts/build_manual.js windows-install.md AutoDocsGen-Windows-설치사용안내.pdf
const fs = require("fs");
const path = require("path");
const MarkdownIt = require("markdown-it");
const puppeteer = require("puppeteer-core");

const dir = path.resolve(__dirname, "..", "..", "docs", "manual");
const chrome = process.env.CHROME_PATH ?? [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "/usr/bin/google-chrome",
].find((p) => fs.existsSync(p));
if (!chrome) throw new Error("Chrome을 찾을 수 없습니다(CHROME_PATH 지정).");

const [source = "manual.md", pdfName = "AutoDocsGen-사용자매뉴얼.pdf"] = process.argv.slice(2).map((a) => path.basename(a));
const md = new MarkdownIt({ html: false, linkify: false });
const body = md.render(fs.readFileSync(path.join(dir, source), "utf-8"));
const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><base href="file://${dir}/">
<style>
@page { size: A4; margin: 18mm 16mm; }
body { font-family: "Apple SD Gothic Neo","Malgun Gothic","Noto Sans KR",sans-serif; font-size: 10.5pt; line-height: 1.6; color: #1a1a1a; }
h1 { font-size: 24pt; border-bottom: 3px solid #1d4ed8; padding-bottom: 6px; }
h2 { font-size: 16pt; margin-top: 26px; border-bottom: 1px solid #ccc; padding-bottom: 3px; break-after: avoid; }
h3 { font-size: 12.5pt; margin-top: 18px; break-after: avoid; }
table { border-collapse: collapse; width: 100%; margin: 8px 0; font-size: 9.5pt; }
th, td { border: 1px solid #bbb; padding: 4px 7px; vertical-align: top; }
th { background: #eef2f7; }
tr { break-inside: avoid; }
img { max-width: 100%; max-height: 210mm; border: 1px solid #ddd; margin: 6px 0; break-inside: avoid; }
blockquote { margin: 8px 0; padding: 6px 12px; background: #f3f6fb; border-left: 4px solid #1d4ed8; }
code { background: #f1f1f1; padding: 1px 4px; border-radius: 3px; font-size: 9.5pt; }
</style></head><body>${body}</body></html>`;

(async () => {
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true });
  const page = await browser.newPage();
  const tmp = path.join(dir, ".manual.html");
  fs.writeFileSync(tmp, html);
  await page.goto("file://" + tmp, { waitUntil: "load" });
  const out = path.join(dir, pdfName);
  await page.pdf({ path: out, format: "A4", printBackground: true, displayHeaderFooter: true,
    headerTemplate: "<span></span>",
    footerTemplate: '<div style="font-size:8px;width:100%;text-align:center;color:#666"><span class="pageNumber"></span> / <span class="totalPages"></span></div>' });
  await browser.close();
  fs.unlinkSync(tmp);
  console.log("wrote", out);
})();
