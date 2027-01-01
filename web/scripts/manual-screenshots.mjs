// 사용자 매뉴얼(docs/manual)에 들어가는 화면 캡처를 만든다.
//  - 임시 SQLite DB로 별도 서버(포트 3102)를 띄우고, 데모 프로젝트(server의 npm run seed:demo와 같은 데이터: "해안감시체계 시연(2024-6호)"·"(2022-6호)")를 만든 뒤 2024-6호 데모로 실제 화면을 캡처한다(개발 DB와 섞이지 않는다).
//  - 사용: (server, web 빌드 후) node scripts/manual-screenshots.mjs
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverDir = path.resolve(here, "..", "..", "server");
const webDist = path.resolve(here, "..", "dist");
// 점검용: MANUAL_OUT_DIR로 저장 위치를 지정할 수 있다.
const outDir = process.env.MANUAL_OUT_DIR ?? path.resolve(here, "..", "..", "docs", "manual", "images");
const PORT = 3102;
const BASE = `http://localhost:${PORT}`;
const dbName = `autodocsgen_manual_${process.pid}`; // 메인 DB(PostgreSQL)의 임시 DB, server/scripts/test_db.js
const uploadDir = path.join(os.tmpdir(), `autodocsgen-manual-uploads-${process.pid}`);
fs.mkdirSync(outDir, { recursive: true });

const must = (args, env = {}) => {
  const r = spawnSync("node", args, { cwd: serverDir, env: { ...process.env, ...env }, encoding: "utf-8" });
  if (r.status !== 0) throw new Error(r.stdout + r.stderr);
  return r.stdout;
};
must(["scripts/test_db.js", "sweep"]);
const dbEnv = JSON.parse(must(["scripts/test_db.js", "create", "pg", dbName]));
const server = spawn("node", ["dist/app.js"], {
  cwd: serverDir,
  stdio: "ignore",
  env: { ...process.env, ...dbEnv, UPLOAD_DIR: uploadDir, WEB_DIST_DIR: webDist, PORT: String(PORT), JWT_SECRET: "manual", CORS_ORIGIN: BASE },
});
const cleanup = () => {
  server.kill("SIGKILL");
  spawnSync("node", ["scripts/test_db.js", "drop", "pg", dbName], { cwd: serverDir });
  try { fs.rmSync(uploadDir, { recursive: true, force: true }); } catch {}
};
process.on("exit", cleanup);

for (let i = 0; i < 60; i++) {
  try { if ((await fetch(`${BASE}/health`)).ok) break; } catch {}
  await new Promise((r) => setTimeout(r, 500));
}

// ---- 데모 프로젝트 생성(서버의 seed:demo 스크립트를 이 임시 서버에 실행) ----
const seed = spawnSync("node", ["--require", "tsx/cjs", "scripts/seed_demo_project.ts"], {
  cwd: serverDir, env: { ...process.env, API_BASE: BASE }, encoding: "utf-8",
});
if (seed.status !== 0) throw new Error(seed.stdout + seed.stderr);
// 캡처는 기본 규정(2024-6호) 데모로 한다.
const PROJECT_NAME = "해안감시체계 시연(2024-6호)";
const P = seed.stdout.match(new RegExp(`완료: ${PROJECT_NAME.replace(/[()]/g, "\\$&")} \\S*projects\\/([0-9a-f-]{36})`))[1];

const token = (await (await fetch(`${BASE}/api/v1/auth/login`, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ email: "dev@autodocsgen.local", password: "dev1234" }),
})).json()).accessToken;
const api = async (p) => (await fetch(`${BASE}/api/v1${p}`, { headers: { authorization: `Bearer ${token}` } })).json();
const docs = await api(`/projects/${P}/documents`);
const docOf = (code, deviceId = null) => docs.find((d) => d.documentTypeCode === code && (d.deviceId ?? null) === deviceId);

// ---- 화면 캡처 ----
// 설치된 Google Chrome을 쓴다. CHROME_PATH가 있으면 그 실행 파일을 쓴다(서버의 PDF·도식 렌더링과 같은 변수).
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
const ctx = await browser.newContext({ viewport: { width: 1360, height: 860 }, deviceScaleFactor: 1.5, locale: "ko-KR" });
const page = await ctx.newPage();
const shot = async (name, opts = {}) => {
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(outDir, `${name}.png`), ...opts });
  console.log("shot", name);
};

// 편집기에서 오른쪽 편집 영역만 캡처한다(왼쪽 목차가 길어 전체 화면 캡처는 너무 길어진다).
const shotPanel = async (name) => {
  await page.waitForTimeout(500);
  await page.locator(".editor-layout > :not(nav)").first().screenshot({ path: path.join(outDir, `${name}.png`) });
  console.log("shot", name);
};

await page.goto(`${BASE}/login`);
await shot("01-login");
await page.getByLabel("이메일").fill("dev@autodocsgen.local");
await page.getByLabel("비밀번호").fill("wrong-password");
await page.getByRole("button", { name: "로그인", exact: true }).click();
await page.getByRole("alert").waitFor();
await shot("21-login-error");
await page.reload();
await page.getByLabel("이메일").fill("dev@autodocsgen.local");
await page.getByLabel("비밀번호").fill("dev1234");
await page.getByRole("button", { name: "로그인", exact: true }).click();
await page.getByRole("heading", { name: "프로젝트", exact: true }).waitFor();
await shot("02-project-list");
await page.getByRole("link", { name: "+ 새 프로젝트" }).click();
await page.getByLabel("사업명").fill("새 사업 이름");
await shot("03-new-project");

await page.goto(`${BASE}/projects/${P}`);
await page.getByRole("heading", { name: PROJECT_NAME }).waitFor();
await shot("04-project-home", { fullPage: true });
// 문서 탭: 개발 단계별로 묶인 문서 목록(상태 거르기)
await page.goto(`${BASE}/projects/${P}?tab=docs`);
await page.getByRole("heading", { name: PROJECT_NAME }).waitFor();
await page.getByLabel("상태로 거르기").waitFor();
await shot("36-home-docs");

// CSCI/장비: [편집] 상태 + 행 수정 입력 + CSC/CSU 구성 펼침
await page.goto(`${BASE}/projects/${P}?tab=config`);
await page.getByRole("heading", { name: PROJECT_NAME }).waitFor();
await page.getByRole("button", { name: "CSCI/장비 목록 편집" }).click();
await page.locator("tr", { has: page.getByRole("button", { name: "CSS-SRV 수정" }) }).first().getByRole("button", { name: "CSC/CSU 구성" }).click();
await page.locator(".sunken").first().waitFor();
await page.getByRole("button", { name: "CSS-SRV 수정" }).click();
await page.locator(".card", { has: page.getByRole("heading", { name: "CSCI/장비 목록" }) }).last().screenshot({ path: path.join(outDir, "17-devices.png") });
console.log("shot 17-devices");
await page.goto(`${BASE}/projects/${P}?tab=docs`);
await page.getByRole("heading", { name: PROJECT_NAME }).waitFor();

await page.getByRole("button", { name: "산출물 현황 편집" }).click();
await page.getByLabel("SVD 적용").selectOption("EXCLUDE").catch(() => {});
await page.locator(".card", { has: page.getByRole("heading", { name: "산출물 현황" }) }).last().screenshot({ path: path.join(outDir, "05-tailoring-edit.png") });
console.log("shot 05-tailoring-edit");

// 프로젝트 일정 카드: 읽기(간트 타임라인 + 표)와 편집 상태
await page.goto(`${BASE}/projects/${P}?tab=schedule`);
await page.getByRole("heading", { name: PROJECT_NAME }).waitFor();
const scheduleCard = page.locator("#card-schedule");
await scheduleCard.scrollIntoViewIfNeeded();
await page.waitForTimeout(500);
await scheduleCard.screenshot({ path: path.join(outDir, "24-schedule.png") });
console.log("shot 24-schedule");
await scheduleCard.getByRole("button", { name: "프로젝트 일정 편집" }).click();
await page.waitForTimeout(300);
await scheduleCard.screenshot({ path: path.join(outDir, "25-schedule-edit.png") });
console.log("shot 25-schedule-edit");

// 도식 카드: 한 문서(SDD)로 거른 목록과 내려받기 버튼
await page.goto(`${BASE}/projects/${P}?tab=diagrams`);
await page.getByRole("heading", { name: PROJECT_NAME }).waitFor();
const diagramsCard = page.locator("#card-diagrams");
{
  // SDD로 거른다(옵션 이름은 "SDD …")
  const options = diagramsCard.getByLabel("문서").locator("option");
  const labels = await options.allTextContents();
  const i = Math.max(1, labels.findIndex((l) => l.startsWith("SDD")));
  await diagramsCard.getByLabel("문서").selectOption(await options.nth(i).getAttribute("value"));
}
await diagramsCard.scrollIntoViewIfNeeded();
await page.waitForTimeout(500);
await diagramsCard.screenshot({ path: path.join(outDir, "30-diagrams-card.png") });
console.log("shot 30-diagrams-card");

// 프로젝트 이전 카드와 합치기 미리보기: 이 서버에서 내보낸 파일을 같은 프로젝트에 합쳐 보는 화면(바뀐 것이 없으면 모두 "같음")
await page.goto(`${BASE}/projects/${P}?tab=settings`);
await page.getByRole("heading", { name: PROJECT_NAME }).waitFor();
const transferCard = page.locator("#card-transfer");
await transferCard.scrollIntoViewIfNeeded();
await page.waitForTimeout(300);
await transferCard.screenshot({ path: path.join(outDir, "31-transfer-card.png") });
console.log("shot 31-transfer-card");
const pkgFile = path.join(os.tmpdir(), `autodocsgen-manual-pkg-${process.pid}.zip`);
fs.writeFileSync(pkgFile, Buffer.from(await (await fetch(`${BASE}/api/v1/projects/${P}/package`, { headers: { authorization: `Bearer ${token}` } })).arrayBuffer()));
await transferCard.getByRole("button", { name: "이전 파일 합치기" }).click();
const mergeDialog = page.getByRole("dialog", { name: /이전 파일 합치기/ });
await mergeDialog.locator("input[type=file]").setInputFiles(pkgFile);
await mergeDialog.getByRole("button", { name: "미리보기" }).click();
await mergeDialog.getByText(/미리보기입니다/).waitFor();
await page.waitForTimeout(500);
await mergeDialog.screenshot({ path: path.join(outDir, "32-transfer-merge-preview.png") });
console.log("shot 32-transfer-merge-preview");
fs.rmSync(pkgFile, { force: true });
await page.keyboard.press("Escape");

// 문서 편집기
const open = async (doc, chapter) => {
  await page.goto(`${BASE}/projects/${P}/documents/${doc.id}`);
  await page.locator(".section-tree-item").first().waitFor();
  if (chapter) await page.locator(".section-tree-item", { hasText: new RegExp(`^${chapter.replace(/\./g, "\\.")} `) }).click();
};
await open(docOf("SDD"), "1.2");
await shot("06-editor");
await open(docOf("SDD"), "1.2.1");
await shot("28-editor-locked");
await open(docOf("SDD"), "3.1");
await shotPanel("07-editor-auto-structure");
await open(docOf("IDD"), "3.1.1.1.2");
await shot("08-editor-table");
await open(docOf("IDD"), "3.1.1.1.1");
await shotPanel("09-editor-interface-diagram");
await open(docOf("STD"), "5.1");
await shotPanel("10-editor-gantt");
await open(docOf("SDP"), "6");
await shotPanel("26-editor-sdp-schedule");
await open(docOf("SCS"), "3.1");
await shotPanel("11-editor-hw-family");
await open(docOf("SDP"), "1.2");
await shotPanel("18-editor-concept-image");
await page.getByRole("button", { name: "도움말", exact: true }).click();
await page.getByRole("complementary").waitFor();
await shot("22-help-panel");
await page.getByRole("button", { name: /접어두기/ }).click();

// 이전 내용 창: 표를 고쳐 저장한 뒤 바로 앞 내용과 비교하는 화면(임시 DB라 되돌리지 않는다)
await open(docOf("SDD"), "3.1");
const tableBlock = (await api(`/projects/${P}/documents/${docOf("SDD").id}`)).sections.find((s) => s.chapterNo === "3.1").blocks.find((b) => b.blockType === "TABLE");
const table = tableBlock.latestRevision.payload;
await fetch(`${BASE}/api/v1/blocks/${tableBlock.id}/revisions`, {
  method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
  body: JSON.stringify({ payload: { ...table, rows: [[table.rows[0][0], "표적 처리", ...table.rows[0].slice(2)], ["CSC-03", "상황 표시 CSC", "표적과 경보를 화면에 표시한다."]] } }),
});
await open(docOf("SDD"), "3.1");
await page.getByRole("button", { name: "TABLE 블록 이전 내용" }).click();
await page.getByRole("dialog", { name: "이전 내용" }).locator("table").waitFor();
await shot("29-block-history");
await page.keyboard.press("Escape");

await open(docOf("SDD"), "1.2");
await page.getByRole("button", { name: "제개정 관리" }).click();
await page.locator(".modal-panel").getByText("Ver 1.0").first().waitFor();
await shot("12-version-panel");
await page.locator(".modal-panel").getByRole("button", { name: "닫기" }).click();
await page.getByRole("button", { name: "작성자 · 검토자 · 승인자 관리" }).click();
await page.locator(".signer-column").first().waitFor();
await shot("13-signers");
await page.locator(".modal-panel").getByRole("button", { name: "닫기" }).click();
await page.getByRole("button", { name: "미리보기 · 내보내기" }).click();
await shot("14-export");
await page.getByRole("button", { name: /HTML 미리보기/ }).click();
await page.frameLocator("iframe.preview-frame").getByText("소프트웨어설계기술서").first().waitFor();
await shot("15-preview");
await page.locator(".modal-overlay").last().getByRole("button", { name: "닫기" }).click();
await page.locator(".modal-panel").getByRole("button", { name: "닫기" }).click();

// 확정하지 않은 문서(STD, TRR 준비 중): 확정 없이도 미리보기·내보내기 창이 열리고 "지금 작성 중인 내용"이 기본이다.
await open(docOf("STD"), "4.2");
await page.getByRole("button", { name: "미리보기 · 내보내기" }).click();
await page.getByLabel("내보낼 내용").waitFor();
await shot("33-export-draft");
await page.getByRole("button", { name: /작성 중 HTML 미리보기/ }).click();
await page.frameLocator("iframe.preview-frame").getByText("작성 중(미확정)").first().waitFor();
await shot("34-preview-draft");
await page.locator(".modal-overlay").last().getByRole("button", { name: "닫기" }).click();
await page.locator(".modal-panel").getByRole("button", { name: "닫기" }).click();

// 일반보고서 창(서식은 저장소에 없다: server/report-form이 있는 컴퓨터에서만 다시 찍는다)
if (fs.existsSync(path.join(serverDir, "report-form", "form.json"))) {
  await open(docOf("SRS"), "1.1");
  await page.getByRole("button", { name: "미리보기 · 내보내기" }).click();
  await page.getByRole("button", { name: "일반보고서(HWPX) 내보내기" }).click();
  const reportDialog = page.getByRole("dialog", { name: "일반보고서로 내보내기" });
  await reportDialog.getByText(/확인할 곳 \d+곳/).waitFor();
  await reportDialog.screenshot({ path: path.join(outDir, "51-report-export.png") });
  console.log("shot 51-report-export");
  await reportDialog.getByRole("button", { name: "닫기" }).click();
}

// 요구사항 화면: 추적표 탭(전체 매트릭스), 이어서 관리 탭(식별자 규칙·식별자 목록)
await page.goto(`${BASE}/projects/${P}/requirements?tab=trace`);
await page.getByRole("heading", { name: "추적표", exact: true }).waitFor();
await shot("16-traceability", { fullPage: true });
await page.goto(`${BASE}/projects/${P}/requirements?tab=manage`);
await page.getByRole("heading", { name: "식별자 목록" }).waitFor();
// 식별자 규칙·점검·일괄 재부여 창
await page.getByRole("button", { name: "식별자 규칙 규칙·점검" }).click();
const rulesDialog = page.getByRole("dialog", { name: /식별자 규칙/ });
await rulesDialog.getByText("규칙 점검").first().waitFor();
await page.waitForTimeout(500);
await rulesDialog.screenshot({ path: path.join(outDir, "35-id-rules.png") });
console.log("shot 35-id-rules");
await rulesDialog.getByRole("button", { name: "닫기" }).click();
// 요구사항 식별자 관리 창(목록 + 추가/수정/삭제)
await page.getByRole("button", { name: "요구사항 식별자 편집" }).click();
await page.getByRole("dialog", { name: "요구사항 식별자 관리" }).waitFor();
await page.getByRole("dialog", { name: "요구사항 식별자 관리" }).getByRole("button", { name: /^R-SRV-SFR-\d{3} 수정$/ }).first().click(); // 식별자는 규칙대로 자동 부여된 것
await page.getByRole("dialog", { name: "요구사항 식별자 관리" }).screenshot({ path: path.join(outDir, "23-trace-dialog.png") });
console.log("shot 23-trace-dialog");
await page.keyboard.press("Escape");

// 요구사항 화면: 개요(검토회의 준비도·CSCI별 현황·기준선), SW 요구사항 탭(바로 고치는 표)
await page.goto(`${BASE}/projects/${P}/requirements`);
await page.getByRole("heading", { name: "검토회의 준비도" }).waitFor();
await page.waitForTimeout(500);
await shot("40-requirements-overview", { fullPage: true });
await page.goto(`${BASE}/projects/${P}/requirements?tab=software`);
await page.getByRole("heading", { name: "SW 요구사항 · SRS" }).waitFor();
await page.waitForTimeout(500);
await shot("41-requirements-software");
// AI 기능은 처음에 꺼져 있다. 찍을 것만 켰다가 끈다.
const aiFeature = (feature, enabled) => fetch(`${BASE}/api/v1/llm-status/features`, { method: "PUT", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ feature, enabled }) });
await aiFeature("requirement-quality", true);
// 명세 창의 AI 검토: 캡처가 모델에 따라 달라지지 않게 정해 둔 예시 답을 보여 준다(실제 LLM을 부르지 않는다, 저장하지 않는다).
await page.route("**/ai-review", (r) =>
  r.fulfill({
    json: {
      aspect: "quality", model: "예시 모델",
      issues: [{ kind: "AMBIGUOUS", label: "모호한 표현", quote: "신속하게", reason: "얼마나 빨라야 하는지 기준이 없어 시험으로 확인할 수 없습니다.", replacement: "〔응답시간〕 이내에" }],
      duplicates: [], subcategory: null,
      methods: { codes: ["DEMO", "TEST"], label: "데모, 시험", reason: "화면에 보이는 기능이라 데모로도 확인할 수 있습니다." },
    },
  })
);
await page.getByRole("button", { name: /^R-CON-SFR-\d{3} 명세$/ }).first().click();
const specDialog = page.getByRole("dialog", { name: /요구사항 명세/ });
await specDialog.getByLabel("요구사항 본문").fill("표적과 경계 구역을 전자지도 위에 신속하게 표시하여야 한다.");
await specDialog.getByRole("button", { name: "문장·분류 검토" }).click();
await specDialog.getByRole("list", { name: "AI 제안" }).waitFor();
await specDialog.screenshot({ path: path.join(outDir, "47-requirement-ai.png") });
console.log("shot 47-requirement-ai");
await page.keyboard.press("Escape");
await page.unroute("**/ai-review");
await aiFeature("requirement-quality", false);
// 편집기의 본문 초안(정해 둔 예시 답, 저장하지 않는다)
await aiFeature("section-draft", true);
await page.route("**/ai-draft", (r) => r.fulfill({ json: { model: "예시 모델", markdown: "표적처리 소프트웨어는 레이더와 카메라에서 받은 표적을 융합하여 전시한다.\n\n- 융합 주기는 〔융합 주기〕로 한다.", used: [{ id: "R-SRV-SFR-101", text: "", reason: "" }] } }));
const sddId = (await (await fetch(`${BASE}/api/v1/projects/${P}/documents`, { headers: { authorization: `Bearer ${token}` } })).json()).find((d) => d.documentTypeCode === "SDD").id;
const sddSections = (await (await fetch(`${BASE}/api/v1/projects/${P}/documents/${sddId}`, { headers: { authorization: `Bearer ${token}` } })).json()).sections;
await page.goto(`${BASE}/projects/${P}/documents/${sddId}?section=${sddSections.find((s) => (!s.contentLock || s.contentLock === "NONE") && s.guidance).id}`);
const sectionAi = page.getByRole("region", { name: "이 절의 AI 도우미" });
await sectionAi.getByLabel("부탁할 내용 (선택)").fill("표적처리 소프트웨어가 하는 일을 간단히 설명");
await sectionAi.getByRole("button", { name: "본문 초안 만들기" }).click();
await sectionAi.getByRole("button", { name: "새 텍스트 블록으로 넣기" }).waitFor();
await sectionAi.screenshot({ path: path.join(outDir, "48-section-ai.png") });
console.log("shot 48-section-ai");
await sectionAi.getByRole("button", { name: "버리기" }).click();
await page.unroute("**/ai-draft");
await aiFeature("section-draft", false);
// 원문에서 요구사항 뽑기(정해 둔 예시 답, 추가하지 않는다)
await aiFeature("requirement-extract", true);
const extracted = (n, title, text, category, subcategory) => ({ lines: [n], title, text, category, subcategory, existing: null });
await page.route("**/ai-extract-requirements", (r) =>
  r.fulfill({
    json: {
      model: "예시 모델",
      items: [
        extracted(1, "해상 표적 탐지", "체계는 해상 표적을 탐지하여야 한다.", "SFR", "FUNCTION"),
        extracted(2, "표적 표시 시간", "탐지한 표적은 2초 이내에 운용자 화면에 표시하여야 한다.", "SQR", "QUALITY"),
        extracted(5, "운용자 인증", "운용자는 계정과 암호로 인증하여야 한다.", "SSR", "SECURITY"),
      ],
    },
  })
);
await page.goto(`${BASE}/projects/${P}/requirements?tab=system`);
await page.getByRole("button", { name: "제안요청서·체계 규격에서 뽑기" }).click();
const extractDialog = page.getByRole("dialog", { name: "원문에서 요구사항 뽑기" });
await extractDialog.getByLabel("또는 글 붙여넣기").fill("2.1 탐지\n체계는 해상 표적을 탐지하여야 한다.\n탐지한 표적은 2초 이내에 운용자 화면에 표시하여야 한다.\n경보 이력은 1년간 보관할 것.\n3. 보안\n운용자는 계정과 암호로 인증하여야 한다.");
await extractDialog.getByRole("button", { name: "붙여넣은 글 읽기" }).click();
await extractDialog.getByLabel("출처(문서 이름)").fill("제안요청서");
await extractDialog.getByRole("button", { name: "요구사항 뽑기", exact: true }).click();
await extractDialog.getByLabel("2번째 문장의 요구사항 제목").waitFor();
await extractDialog.screenshot({ path: path.join(outDir, "49-extract-requirements.png") });
console.log("shot 49-extract-requirements");
await page.unroute("**/ai-extract-requirements");
await aiFeature("requirement-extract", false);
// SDD 함수설명: 소스 코드에서 채우기(표에 넣지 않는다)
page.once("dialog", (d) => d.accept());
await page.goto(`${BASE}/projects/${P}/documents/${sddId}?section=${sddSections.find((s) => s.title === "함수설명").id}`);
await page.getByRole("button", { name: /편집|수정/ }).filter({ hasNotText: "목차" }).last().click();
const codeRegion = page.getByRole("region", { name: "소스 코드에서 채우기" });
await codeRegion.locator("input[type=file]").setInputFiles([{ name: "track_fusion.cpp", mimeType: "text/plain", buffer: Buffer.from("// 레이다와 열상 장비의 표적 보고를 하나의 궤적으로 합친다.\nint FuseTracks(const Track* radar, const Track* thermal, Track* out) { return 0; }\n// 오래 갱신되지 않은 궤적을 지운다.\nvoid RemoveOldTracks(double now) {}\nbool IsSameTarget(const Track& a, const Track& b) { return false; }\n") }]);
await codeRegion.getByLabel("FuseTracks() 기능").waitFor();
await codeRegion.screenshot({ path: path.join(outDir, "50-code-functions.png") });
console.log("shot 50-code-functions");
// 일정 탭: 일정 아래 검토회의 준비도, 다음 회의(CDR)를 펼쳐 확인 항목과 발표자료 초안
await page.goto(`${BASE}/projects/${P}?tab=schedule`);
const readinessCard = page.locator("section", { has: page.getByRole("heading", { name: "검토회의 준비도" }) });
await readinessCard.getByRole("button", { name: /^CDR/ }).click();
await readinessCard.getByRole("button", { name: "발표자료(PPTX) 내려받기" }).waitFor();
await page.waitForTimeout(300);
await readinessCard.screenshot({ path: path.join(outDir, "42-review-readiness.png") });
console.log("shot 42-review-readiness");

// 구성·요구사항 탭의 탑재 SW 목록: 디바이스 정보와 외부 라이브러리(데모는 CDR 준비 중이라 산출 파일은 아직 없다).
await page.goto(`${BASE}/projects/${P}?tab=config`);
const swCard = page.locator("section", { has: page.getByRole("heading", { name: "탑재 SW 목록" }) });
await swCard.getByRole("row", { name: /실시간 운영체제/ }).waitFor();
await page.waitForTimeout(300);
await swCard.screenshot({ path: path.join(outDir, "43-installed-software.png") });
console.log("shot 43-installed-software");

// 프로젝트 찾기: 머리의 찾기 창에서 데모 자료에 많이 나오는 낱말을 찾은 결과.
await page.goto(`${BASE}/projects/${P}`);
await page.getByRole("button", { name: "찾기", exact: true }).click();
const searchDialog = page.getByRole("dialog", { name: "프로젝트에서 찾기" });
await searchDialog.getByRole("searchbox").fill("표적");
await searchDialog.getByRole("button", { name: "찾기", exact: true }).click();
await searchDialog.locator(".search-results").waitFor();
await page.waitForTimeout(300);
await searchDialog.screenshot({ path: path.join(outDir, "44-search.png") });
console.log("shot 44-search");
await page.keyboard.press("Escape");

// 사용자 관리: 예시 계정을 만들고 관리 화면과 비밀번호 변경 창을 찍는다.
const post = (p, body) => fetch(`${BASE}/api/v1${p}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) }).then((r) => r.json());
const retired = await post("/users", { name: "박퇴직", email: "retired@example.com", role: "AUTHOR", password: "sample-pass-3", affiliation: "(주)가상전자", department: "체계개발팀", jobTitle: "연구원" });
await fetch(`${BASE}/api/v1/users/${retired.id}`, { method: "PATCH", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ active: false }) });
await page.goto(`${BASE}/admin/users`);
await page.getByRole("heading", { name: "사용자 관리" }).waitFor();
await page.getByRole("row", { name: /author@example.com/ }).waitFor();
await shot("19-users", { fullPage: true });
await page.getByRole("button", { name: "관리", exact: true }).click();
await page.getByRole("list", { name: "관리 메뉴" }).waitFor();
await page.screenshot({ path: path.join(outDir, "27-admin-menu.png"), clip: { x: 0, y: 0, width: 1360, height: 320 } });
console.log("shot 27-admin-menu");
await page.keyboard.press("Escape");
// LLM 설정: 저장하지 않은 입력 예시(가상의 내부 서버)
await page.goto(`${BASE}/admin/llm`);
await page.getByLabel("서버 주소(URL)").fill("https://llm.example/v1");
await page.getByLabel("API 키").fill("sample-key");
await page.getByRole("textbox", { name: /^모델/ }).fill("lab-model");
await page.getByLabel("내용이 이 서버로 전송되는 것을 확인했습니다.").check();
await shot("46-llm-settings", { fullPage: true });
page.once("dialog", (d) => d.accept());
await page.goto(`${BASE}/admin/users`);
await page.locator("header").getByRole("button", { name: /내 정보 메뉴/ }).click();
await page.screenshot({ path: path.join(outDir, "45-account-menu.png"), clip: { x: 760, y: 0, width: 600, height: 420 } });
console.log("shot 45-account-menu");
await page.locator("header").getByRole("button", { name: /^내 정보 수정/ }).click();
await page.getByLabel(/^현재 비밀번호/).waitFor();
await shot("20-account");

await browser.close();
cleanup();
console.log("done");
process.exit(0);
