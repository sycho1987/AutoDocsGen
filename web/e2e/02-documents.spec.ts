import { expect, test } from "@playwright/test";
import { openProject, openTab, sharedPage } from "./common";

// e2e 02-documents: 문서 작성: 편집기·찾기·블록·이미지·절 규칙·도식·내보내기·이전·작성자 명단.
// 파일은 이름 순서로 하나씩 돌고(workers 1), 같은 서버·DB를 이어 쓴다(앞 파일이 만든 "E2E 체계" 프로젝트를 쓴다).
test.describe.configure({ mode: "serial" });

const page = sharedPage();

test("문서 편집기에서 텍스트 블록을 저장하면 새로고침해도 남아 있다", async () => {
  await openProject(page);
  await openTab(page, "문서");
  await page.getByRole("row", { name: /SDD/ }).getByRole("link", { name: "편집기 열기" }).click();
  await expect(page.getByRole("heading", { name: /SDD 문서 편집기/ })).toBeVisible();

  await page.locator(".section-tree-item", { hasText: /^2\.1 / }).click();
  // 목차는 키보드로 쓸 수 있는 버튼이고 현재 절을 aria-current로 알린다.
  await expect(page.getByRole("navigation", { name: "문서 목차" }).getByRole("button", { name: /^2\.1 / })).toHaveAttribute("aria-current", "true");
  // 도움 패널에는 지금 보는 절의 작성 가이드가 맨 앞에 나온다
  await page.getByRole("button", { name: "이 절의 작성 가이드 도움말 열기" }).click();
  await expect(page.getByRole("complementary", { name: "문서 편집기 도움말" }).getByRole("heading", { name: /^2\.1 .* 작성 가이드$/ })).toBeVisible();
  await page.getByRole("button", { name: /접어두기/ }).click();
  await page.getByRole("button", { name: "+ 텍스트" }).click();
  const textBlock = page.locator(".block-card", { has: page.locator("textarea") });
  await textBlock.locator("textarea").fill("E2E로 입력한 본문입니다.");
  await textBlock.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page.getByText("저장했습니다.")).toBeVisible();

  await page.reload();
  await page.locator(".section-tree-item", { hasText: /^2\.1 / }).click();
  // 읽기 화면에는 저장한 내용이 보이고, [편집]을 누르면 입력 칸으로 바뀐다.
  const saved = page.locator(".block-card", { hasText: "E2E로 입력한 본문입니다." });
  await expect(saved).toBeVisible();
  await expect(saved.locator("textarea")).toHaveCount(0);
  await saved.getByRole("button", { name: "TEXT 블록 편집" }).click();
  await expect(saved.locator("textarea")).toHaveValue("E2E로 입력한 본문입니다.");
  await saved.getByRole("button", { name: "편집 닫기" }).click();
  await expect(saved.locator("textarea")).toHaveCount(0);
});

test("저장하지 않은 입력: 고친 채 다른 화면으로 가려 하면 확인하고, 머무르면 입력이 그대로 남는다", async () => {
  const block = page.locator(".block-card", { hasText: "E2E로 입력한 본문입니다." });
  await block.getByRole("button", { name: "TEXT 블록 편집" }).click();
  const box = page.locator(".block-card textarea");
  await box.fill("저장하지 않은 고침");
  const back = page.locator("a.back-link"); // "<프로젝트 이름> 홈"
  const confirm = page.getByRole("dialog", { name: "저장하지 않은 내용이 있습니다" });
  await back.click();
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "머무르기" }).click();
  await expect(confirm).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /SDD 문서 편집기/ })).toBeVisible();
  await expect(box).toHaveValue("저장하지 않은 고침");
  // 같은 화면 안에서 다른 절을 골라도 묻는다(취소하면 그 절에 머문다)
  page.once("dialog", (d) => void d.dismiss());
  await page.locator(".section-tree-item", { hasText: /^2\.5 / }).click();
  await expect(box).toHaveValue("저장하지 않은 고침");

  await back.click();
  await confirm.getByRole("button", { name: "저장하지 않고 이동" }).click();
  await expect(page).toHaveURL(/\/projects\/[^/]+(\?.*)?$/);
  // 고친 것이 없으면 묻지 않는다(뒤로 가기로 편집기에 돌아온다), 저장하지 않은 고침은 남지 않는다
  await page.goBack();
  await expect(page.getByRole("heading", { name: /SDD 문서 편집기/ })).toBeVisible();
  await page.locator(".section-tree-item", { hasText: /^2\.1 / }).click();
  await expect(page.locator(".block-card", { hasText: "E2E로 입력한 본문입니다." })).toBeVisible();
  await expect(confirm).toHaveCount(0);
});

test("이전 내용: 잘못 저장한 글을 지금 내용과 비교해 보고 되돌리면, 되돌리기 전 내용도 이력에 남는다", async () => {
  const card = page.locator(".block-card", { hasText: "입력한 본문입니다." });
  await expect(card.getByRole("button", { name: "TEXT 블록 이전 내용" })).toHaveCount(0); // 한 번만 저장한 블록에는 이전 내용이 없다
  await card.getByRole("button", { name: "TEXT 블록 편집" }).click();
  await page.locator(".block-card textarea").fill("잘못 입력한 본문입니다.");
  await page.locator(".block-card", { has: page.locator("textarea") }).getByRole("button", { name: "저장", exact: true }).click();
  await expect(card).toContainText("잘못 입력한 본문입니다.");

  await card.getByRole("button", { name: "TEXT 블록 이전 내용" }).click();
  const dialog = page.getByRole("dialog", { name: "이전 내용" });
  // 바로 앞 내용이 골라져 있고, 되돌리면 생기는 것(ins)과 없어지는 것(del)이 표시된다
  const content = dialog.getByRole("region", { name: "고른 이전 내용" });
  await expect(content.locator(".block-view ins")).toHaveText("E2E로");
  await expect(content.locator(".block-view del")).toHaveText("잘못");
  await content.getByLabel("지금 내용과 비교").uncheck();
  await expect(content.locator(".block-view")).toHaveText("E2E로 입력한 본문입니다.");
  await dialog.getByRole("button", { name: "이 내용으로 되돌리기" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(/의 내용으로 되돌렸습니다/)).toBeVisible();
  await expect(card).toContainText("E2E로 입력한 본문입니다.");

  await card.getByRole("button", { name: "TEXT 블록 이전 내용" }).click();
  await expect(dialog.getByRole("navigation", { name: "저장한 때" }).getByRole("button")).toHaveCount(2);
  await dialog.getByRole("button", { name: "닫기" }).click();
});

test("찾기: 프로젝트 홈에서 찾은 곳을 누르면 그 문서의 절로 가서 글자를 칠하고, 편집기에서는 그 문서 안에서 찾는다", async () => {
  await page.locator("a.back-link").click();
  await page.getByRole("button", { name: "찾기", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "프로젝트에서 찾기" });
  await dialog.getByRole("searchbox", { name: /찾을 글자/ }).fill("E2E로 입력한");
  await dialog.getByRole("button", { name: "찾기", exact: true }).click();
  const hit = dialog.getByRole("button", { name: /2\.1 .*본문/ });
  await expect(hit).toBeVisible();
  await expect(dialog.getByText(/E2E로 입력한 본문입니다/)).toBeVisible();
  await hit.click();

  await expect(page).toHaveURL(/\/documents\/[^?]+\?section=[^&]+&find=/);
  await expect(page.getByRole("heading", { name: /SDD 문서 편집기/ })).toBeVisible();
  await expect(page.locator(".block-card", { hasText: "E2E로 입력한 본문입니다." })).toBeVisible();
  await expect.poll(() => page.evaluate(() => (CSS as unknown as { highlights: Map<string, { size: number }> }).highlights.get("find-hit")?.size ?? 0)).toBeGreaterThan(0);

  // 편집기의 "이 문서에서 찾기": 다른 절에 있는 글자를 찾아 그 절로 간다
  const nav = page.getByRole("navigation", { name: "문서 목차" });
  const item25 = nav.locator("button:not(.search-hit)", { hasText: /^2\.5 / }).first(); // 목차 항목(찾기 결과 버튼 제외)
  const title25 = (await item25.innerText()).replace(/^2\.5\s*/, "").split("\n")[0].replace(/[●◐○🔒🔄]/gu, "").trim(); // 진행·잠금 표시는 뺀다
  const box = page.getByRole("searchbox", { name: "이 문서에서 찾기" });
  await box.fill(title25);
  await page.getByRole("search").getByRole("button", { name: "찾기", exact: true }).click();
  await page.locator(".search-results").getByRole("button", { name: new RegExp(`^2\\.5 .*절 제목`) }).first().click();
  await expect(item25).toHaveAttribute("aria-current", "true");
});

test("블록 삭제: 편집기에서 블록을 지우면 새로고침해도 없다", async () => {
  await page.locator(".section-tree-item", { hasText: /^2\.5 / }).click();
  const base = await page.locator(".block-card").count();
  await page.getByRole("button", { name: "+ 텍스트" }).click();
  await expect(page.locator(".block-card")).toHaveCount(base + 1);
  const before = base + 1;
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "TEXT 블록 삭제" }).last().click();
  await expect(page.locator(".block-card")).toHaveCount(before - 1);
  await page.reload();
  await page.locator(".section-tree-item", { hasText: /^2\.5 / }).click();
  await expect(page.locator(".block-card")).toHaveCount(before - 1);

  // 양식 예시 다시 가져오기: 2.5의 예시 문장을 지웠다가 되살린다.
  const sampleCount = await page.locator(".block-card").count();
  expect(sampleCount).toBeGreaterThan(0);
  page.on("dialog", (d) => void d.accept());
  while ((await page.locator(".block-card").count()) > 0) {
    const n = await page.locator(".block-card").count();
    await page.getByRole("button", { name: /블록 편집/ }).first().click(); // 지우기는 편집 상태에서만
    await page.getByRole("button", { name: /블록 삭제/ }).first().click();
    await expect(page.locator(".block-card")).toHaveCount(n - 1);
  }
  page.removeAllListeners("dialog");
  await page.getByRole("button", { name: "양식 예시 다시 가져오기" }).click();
  await expect(page.getByText(/양식 예시 \d+개를 다시 가져왔습니다/)).toBeVisible();
  await expect(page.locator(".block-card")).toHaveCount(sampleCount);
});

test("내용 제한: 표준 문안 절은 편집·블록 추가·삭제 버튼이 없고, 구분용 절은 내용을 넣지 않는다", async () => {
  await page.locator(".section-tree-item", { hasText: /^1\.2\.1 / }).click();
  await expect(page.getByText("표준 문안·고정 형식 절입니다")).toBeVisible();
  await expect(page.locator(".block-card").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /블록 편집/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "+ 텍스트" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "양식 예시 다시 가져오기" })).toBeVisible();
  await page.locator(".section-tree-item", { hasText: /^1 / }).first().click();
  await expect(page.getByText("구분용 절이라 내용을 추가하지 않습니다")).toBeVisible();
});

test("이미지: 업로드한 그림은 로그인 토큰으로 받아 보이고, 이미지가 아닌 파일은 거절되며, 보안 정책(CSP) 위반이 없다", async () => {
  const violations: string[] = [];
  page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && violations.push(m.text()));
  await page.locator(".section-tree-item", { hasText: /^2\.4 / }).click();
  const base = await page.locator(".block-card").count();
  await page.getByRole("button", { name: "+ 이미지" }).click();
  await expect(page.locator(".block-card")).toHaveCount(base + 1);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const input = page.locator(".block-card").last().locator('input[type="file"]');

  // 스크립트가 든 SVG를 .png 이름으로 올려도 거절한다
  await input.setInputFiles({ name: "evil.png", mimeType: "image/png", buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>') });
  await expect(page.getByText("PNG, JPEG, GIF, WEBP 이미지만 올릴 수 있습니다.")).toBeVisible();

  await input.setInputFiles({ name: "ok.png", mimeType: "image/png", buffer: png });
  const img = page.locator(".block-card").last().locator("img");
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1);
  expect(await img.getAttribute("src")).toMatch(/^blob:/); // 공개 주소가 아니라 토큰으로 받은 blob
  expect(violations).toEqual([]);
  page.removeAllListeners("console");

  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "IMAGE 블록 편집" }).click();
  await page.getByRole("button", { name: "IMAGE 블록 삭제" }).click();
  await expect(page.locator(".block-card")).toHaveCount(base);
});

test("절 규칙: 필수 절은 삭제할 수 없고, 조건부 절은 사유와 함께 삭제·복원, 필수 절도 사유를 남기면 해당없음", async () => {
  const item = (no: string) => page.locator(".section-tree-item", { hasText: new RegExp(`^${no.replace(/\./g, "\\.")} `) });

  // 필수 절(1.1): 삭제 버튼 대신 '필수 절' 표시가 나온다.
  await item("1.1").click();
  await expect(page.getByText("필수 절", { exact: true })).toBeVisible();
  const tree = page.locator(".section-tree");
  await expect(tree.getByRole("button", { name: "삭제", exact: true })).toHaveCount(0);

  // 조건부 절(4.3): 조건이 보이고 사유가 있어야 삭제할 수 있다.
  await item("4.3").click();
  await tree.getByRole("button", { name: "삭제", exact: true }).click();
  await expect(page.getByText(/조건: DBDD를 별도로 작성하는 경우/)).toBeVisible();
  const confirmDelete = page.locator(".sunken").getByRole("button", { name: "삭제", exact: true });
  await expect(confirmDelete).toBeDisabled();
  await page.getByPlaceholder("삭제 사유 (필수)").fill("DBDD를 별도로 작성한다");
  await confirmDelete.click();
  await expect(item("4.3")).toHaveCount(0);
  await expect(page.getByText("제외한 절 (1)")).toBeVisible();

  // 복원
  await page.getByText("제외한 절 (1)").click();
  await expect(page.getByText("사유: DBDD를 별도로 작성한다")).toBeVisible();
  await page.getByRole("button", { name: "복원" }).click();
  await expect(page.getByText("4.3 절을 복원했습니다.")).toBeVisible();
  await expect(item("4.3")).toBeVisible();

  // 필수 절(2.2 상태와 모드)도 사유를 남기면 '해당없음'으로 표시할 수 있다(절은 유지).
  await item("2.2").click();
  await tree.getByRole("button", { name: "해당없음", exact: true }).click();
  const markNa = page.getByRole("button", { name: "해당없음으로 표시" });
  await expect(markNa).toBeDisabled();
  await page.getByPlaceholder("사유 (필수)").fill("상태와 모드가 요구되지 않음");
  await markNa.click();
  await expect(item("2.2").locator(".badge", { hasText: "해당없음" })).toBeVisible();
  await expect(page.getByText(/사유: 상태와 모드가 요구되지 않음/)).toBeVisible();
});

test("다이어그램: 유형 선택 → 시작 코드 → 수정·저장(서버가 SVG로 저장), 문법 오류는 저장되지 않는다", async () => {
  await page.locator(".section-tree-item", { hasText: /^3\.2 / }).click();
  const diagramBlocks = page.locator(".block-card", { has: page.getByLabel("도식 유형") });
  const before = await diagramBlocks.count();
  await page.getByRole("button", { name: "+ 다이어그램" }).click();
  await expect(diagramBlocks).toHaveCount(before + 1); // 새 블록이 생길 때까지 기다린 뒤, 새로 생긴(마지막) 블록을 쓴다
  const block = diagramBlocks.nth(before);
  const code = block.getByLabel("다이어그램 코드");

  // 유형 목록은 서버가 알려 준다. 유스케이스는 Mermaid가 직접 지원하지 않아 근사 안내가 나온다.
  await block.getByLabel("도식 유형").selectOption("usecase");
  await expect(block.getByText(/순서도\(flowchart\)로 근사합니다/)).toBeVisible();

  // 시퀀스 뼈대를 만들고 실시간 미리보기가 그려진다.
  await block.getByLabel("도식 유형").selectOption("sequence");
  await block.getByPlaceholder("다이어그램으로 표현할 내용을 설명하세요").fill("장비 실행 개념");
  await block.getByRole("button", { name: "시작 코드 생성" }).click();
  await expect(code).toHaveValue(/^sequenceDiagram/);
  await expect(block.locator(".mermaid-diagram svg")).toBeVisible();

  // 코드를 고치고 캡션을 넣어 저장 → 서버가 검증·렌더링해 저장하고, 저장된 도식이 표시된다.
  await code.fill("sequenceDiagram\n  participant A as EA CSC01\n  participant B as A11 CSU\n  A->>B: 안녕E2E");
  await block.getByPlaceholder("그림 캡션 (예: 장비 실행 개념도)").fill("E2E 시퀀스");
  await block.getByRole("button", { name: "도식 저장" }).click();
  await expect(page.getByText("도식을 저장했습니다.")).toBeVisible();
  // 저장하면 읽기 화면으로 돌아가고, 저장된 도식(서버가 만든 SVG)이 보인다.
  const savedBlock = page.locator(".block-card", { has: page.locator(".diagram-view svg", { hasText: "안녕E2E" }) });
  await expect(savedBlock).toBeVisible();
  await expect(savedBlock.getByLabel("다이어그램 코드")).toHaveCount(0);

  // 문법 오류는 서버가 422로 거부하고, 직전에 저장한 도식은 그대로 남는다.
  await savedBlock.getByRole("button", { name: "DIAGRAM 블록 편집" }).click();
  const editing = page.locator(".block-card", { has: page.getByLabel("다이어그램 코드") }).first();
  await editing.getByLabel("다이어그램 코드").fill("sequenceDiagram\n  A->>");
  await editing.getByRole("button", { name: "도식 저장" }).click();
  await expect(page.getByText(/다이어그램 코드에 오류가 있습니다/)).toBeVisible();
  await page.reload();
  await page.locator(".section-tree-item", { hasText: /^3\.2 / }).click();
  await expect(page.locator(".diagram-view svg", { hasText: "안녕E2E" })).toBeVisible();
});

test("구조도 자동 생성: CSC/CSU를 등록하면 SDD 3.1에 구조도가 생기고 구성이 바뀌면 갱신되며, 직접 수정하면 멈추고 '다시 생성'으로 되돌린다", async () => {
  const projectId = page.url().match(/projects\/([^/]+)\//)![1];
  const token = await page.evaluate(() => localStorage.getItem("autodocsgen_token"));
  const api = async (method: "post" | "delete", path: string, data?: object) => {
    const res = await page.request[method](`/api/v1${path}`, { headers: { authorization: `Bearer ${token}` }, data });
    expect(res.ok(), `${method} ${path}`).toBeTruthy();
    return res.status() === 204 ? null : res.json();
  };
  const openSection31 = async () => {
    await page.reload();
    await page.locator(".section-tree-item", { hasText: /^3\.1 / }).click();
  };
  const viewBlock = () => page.locator(".block-card", { has: page.locator(".diagram-view") }).first();
  const editBlock = () => page.locator(".block-card", { has: page.getByLabel("도식 유형") }).first();
  const startEdit = () => viewBlock().getByRole("button", { name: "DIAGRAM 블록 편집" }).click();

  // 구성 등록(CSCI → CSC → CSU) 후 편집기를 다시 열면 자동 생성된 구조도가 있다.
  await api("post", `/projects/${projectId}/devices`, { id: "HDEV-E2E", name: "E2E 장비" });
  const csc = await api("post", `/projects/${projectId}/devices/HDEV-E2E/units`, { level: "CSC", name: "E2E 제어 CSC" });
  await api("post", `/projects/${projectId}/devices/HDEV-E2E/units`, { level: "CSU", name: "E2E 입력 CSU", parentUnitId: csc.id });
  await openSection31();
  await expect(viewBlock().getByText("자동 생성 · CSCI/CSC/CSU 구성 기반")).toBeVisible();
  await expect(viewBlock().locator(".diagram-view svg")).toContainText("E2E 제어 CSC");
  await expect(viewBlock().locator(".diagram-view svg")).toContainText("E2E 입력 CSU");

  // 구성을 바꾸면 자동으로 갱신된다.
  await api("post", `/projects/${projectId}/devices/HDEV-E2E/units`, { level: "CSC", name: "E2E 통신 CSC" });
  await openSection31();
  await expect(viewBlock().locator(".diagram-view svg")).toContainText("E2E 통신 CSC");

  // 코드를 직접 고쳐 저장하면 자동 갱신이 멈춘다.
  await startEdit();
  await editBlock().getByLabel("다이어그램 코드").fill('flowchart TD\n  X["직접 그린 구조"] --> Y["끝"]');
  await editBlock().getByRole("button", { name: "도식 저장" }).click();
  await expect(page.getByText("도식을 저장했습니다.")).toBeVisible();
  await startEdit();
  await expect(editBlock().getByText("직접 수정한 도식입니다")).toBeVisible();
  await editBlock().getByRole("button", { name: "편집 닫기" }).click();
  await api("post", `/projects/${projectId}/devices/HDEV-E2E/units`, { level: "CSC", name: "E2E 나중 CSC" });
  await openSection31();
  await expect(viewBlock().locator(".diagram-view svg")).toContainText("직접 그린 구조");
  await expect(viewBlock().locator(".diagram-view svg")).not.toContainText("E2E 나중 CSC");

  // '구성에서 다시 생성'으로 자동 생성 상태로 되돌린다.
  page.once("dialog", (dialog) => dialog.accept());
  await startEdit();
  await editBlock().getByRole("button", { name: "구성에서 다시 생성" }).click();
  await expect(page.getByText("원천 데이터에서 다시 생성했습니다.")).toBeVisible();
  await expect(viewBlock().getByText("자동 생성 · CSCI/CSC/CSU 구성 기반")).toBeVisible();
  await expect(viewBlock().locator(".diagram-view svg")).toContainText("E2E 나중 CSC");
});

test("도식 내보내기: 블록마다 SVG·PNG로 받고, 프로젝트 홈의 도식 카드에서 zip으로 한 번에 받으며, 편집기의 그 절로 갈 수 있다", async () => {
  // 편집기(직전 시험의 SDD 3.1): 저장된 도식의 읽기 화면에 내려받기 버튼이 있다. 파일 이름은 "문서_장절_캡션".
  const viewBlock = page.locator(".block-card", { has: page.locator(".diagram-view") }).first();
  const png = page.waitForEvent("download");
  await viewBlock.getByRole("button", { name: /^PNG 내려받기/ }).click();
  expect((await png).suggestedFilename()).toMatch(/^SDD_3\.1_.+\.png$/);
  const svg = page.waitForEvent("download");
  await viewBlock.getByRole("button", { name: /^SVG 내려받기/ }).click();
  expect((await svg).suggestedFilename()).toMatch(/^SDD_3\.1_.+\.svg$/);

  // 프로젝트 홈의 도식 카드: 직접 그린 도식과 자동 생성 도식이 모이고, 양식 예시는 고를 때만 보인다.
  const projectId = page.url().match(/projects\/([^/]+)\//)![1];
  await page.goto(`/projects/${projectId}?tab=diagrams`);
  const card = page.locator("#card-diagrams");
  await expect(card.getByRole("row", { name: /E2E 시퀀스/ })).toBeVisible();
  await expect(card.getByRole("row", { name: /자동 생성/ }).first()).toBeVisible();
  const rows = card.locator("tbody tr");
  const before = await rows.count();
  await card.getByLabel(/양식 예시 그대로인 도식도 포함/).check();
  await expect.poll(() => rows.count()).toBeGreaterThan(before);
  await card.getByLabel(/양식 예시 그대로인 도식도 포함/).uncheck();
  await expect(rows).toHaveCount(before);

  const zip = page.waitForEvent("download");
  await card.getByRole("button", { name: new RegExp(`${before}개 한 번에 내려받기\\(zip\\)`) }).click();
  expect((await zip).suggestedFilename()).toMatch(/_도식_\d{8}\.zip$/);

  // "편집기에서 보기 →"는 그 도식이 있는 절을 연다.
  await card.getByRole("row", { name: /E2E 시퀀스/ }).getByRole("link", { name: "편집기에서 보기" }).click();
  await expect(page.locator(".diagram-view svg", { hasText: "안녕E2E" })).toBeVisible();
});

test("프로젝트 이전: 소유자가 이전 파일을 내려받아 새 프로젝트로 가져오고, 같은 프로젝트에서 나온 사본에 합칠 수 있다", async () => {
  const backTo = page.url(); // 다음 시험이 이어서 쓰는 편집기 화면
  const projectId = page.url().match(/projects\/([^/]+)/)![1];
  await page.goto(`/projects/${projectId}?tab=settings`);
  const card = page.locator("#card-transfer");
  const download = page.waitForEvent("download");
  await card.getByRole("button", { name: "이전 파일 내보내기(zip)" }).click();
  const pkg = await download;
  expect(pkg.suggestedFilename()).toMatch(/_이전파일_\d{8}\.zip$/);
  const file = await pkg.path();

  // 새 프로젝트로 가져오기: 미리보기(저장 안 함) → 가져오기 → 새 프로젝트 홈
  await page.goto("/");
  await page.getByRole("button", { name: "이전 파일 가져오기" }).click();
  const dialog = page.getByRole("dialog", { name: /이전 파일 가져오기/ });
  await dialog.locator("input[type=file]").setInputFiles(file);
  await dialog.getByLabel(/새 프로젝트 이름/).fill("E2E 이전 사본");
  await expect(dialog.getByRole("button", { name: "가져오기", exact: true })).toBeDisabled(); // 미리보기 전에는 실행할 수 없다
  await dialog.getByRole("button", { name: "미리보기" }).click();
  await expect(dialog.getByText(/미리보기입니다\(아직 저장하지 않았습니다\)/)).toBeVisible();
  await expect(dialog.getByRole("row", { name: /^문서/ })).toBeVisible();
  await dialog.getByRole("button", { name: "가져오기", exact: true }).click();
  // 가져오기·합치기는 저장 전에 도식을 모두 다시 그려, 느린 컴퓨터(CI)에서는 기본 시간(15초)을 넘긴다.
  await expect(page.getByRole("heading", { name: "E2E 이전 사본" })).toBeVisible({ timeout: 60_000 });
  await openTab(page, "문서");
  await expect(page.locator("#card-docs").getByRole("row", { name: /SDD/ }).first()).toBeVisible();

  // 같은 프로젝트에서 나온 사본에 합치기: 바뀐 것이 없으면 충돌이 없다
  await openTab(page, "설정");
  const merge = page.locator("#card-transfer");
  await merge.getByRole("button", { name: "이전 파일 합치기" }).click();
  const mergeDialog = page.getByRole("dialog", { name: /이전 파일 합치기/ });
  await mergeDialog.locator("input[type=file]").setInputFiles(file);
  await mergeDialog.getByLabel("같은 항목이 서로 다르면").selectOption("newer");
  await mergeDialog.getByRole("button", { name: "미리보기" }).click();
  await expect(mergeDialog.getByText(/추가 또는 변경되는 항목/)).toBeVisible();
  // 사본의 이름("E2E 이전 사본")이 원본과 다르고 사본이 더 나중에 만들어졌으므로, 프로젝트 정보는 이 서버(사본) 내용을 유지한다.
  await expect(mergeDialog.getByRole("row", { name: /프로젝트 정보.*이름.*이 서버 내용/ })).toBeVisible();
  await mergeDialog.getByRole("button", { name: "합치기", exact: true }).click();
  await expect(page.locator("#card-transfer").getByText("이전 파일을 합쳤습니다.")).toBeVisible({ timeout: 60_000 });

  // 정리: 사본 삭제
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "프로젝트 삭제" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("link", { name: /E2E 이전 사본/ })).toHaveCount(0);
  await page.goto(backTo);
});

test("확정 전에도 작성 중인 문서를 미리보기·PDF·한글로 내보낼 수 있다", async () => {
  await page.getByRole("button", { name: "미리보기 · 내보내기" }).click();
  const dialog = page.getByRole("dialog", { name: "미리보기 · 내보내기" });
  // 확정한 버전이 없어도 막히지 않고, 기본 대상은 "지금 작성 중인 내용"이다.
  await expect(dialog.getByLabel("내보낼 내용")).toHaveValue("draft");
  await dialog.getByRole("button", { name: "작성 중 HTML 미리보기" }).click();
  const preview = page.frameLocator("iframe.preview-frame");
  await expect(preview.getByText("작성 중(미확정)").first()).toBeVisible();
  await expect(preview.getByText("소프트웨어설계기술서").first()).toBeVisible();
  await page.locator(".modal-overlay").last().getByRole("button", { name: "닫기" }).click();

  await dialog.getByRole("button", { name: "PDF로 내보내기" }).click();
  const [pdf] = await Promise.all([page.waitForEvent("download", { timeout: 60_000 }), dialog.getByRole("button", { name: "PDF 다운로드" }).click({ timeout: 60_000 })]);
  expect(pdf.suggestedFilename()).toMatch(/작성중\.pdf$/);
  const [hwpx] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "한글(HWPX) 내보내기" }).click()]);
  expect(hwpx.suggestedFilename()).toMatch(/작성중\.hwpx$/);

  // 일반보고서: 채울 빈칸과 확인할 번호를 먼저 보여 주고 내려받는다.
  await dialog.getByRole("button", { name: "일반보고서(HWPX) 내보내기" }).click();
  const reportDialog = page.getByRole("dialog", { name: "일반보고서로 내보내기" });
  await expect(reportDialog.getByText("보고서 번호", { exact: true })).toBeVisible();
  await expect(reportDialog.getByText(/새 번호로 바꾸는 곳 \d+곳, 확인할 곳 \d+곳/)).toBeVisible();
  const [report] = await Promise.all([page.waitForEvent("download"), reportDialog.getByRole("button", { name: "일반보고서 내려받기" }).click()]);
  expect(report.suggestedFilename()).toMatch(/_일반보고서\.hwpx$/);
  await reportDialog.getByRole("button", { name: "닫기" }).click();
  await dialog.getByRole("button", { name: "닫기" }).click();
});

test("작성자·검토자·승인자는 문서마다 적고, 버전을 확정하면 그 버전에 고정된다(승인·서명 절차 없음)", async () => {
  // 명단은 확정 전에도 적는다. 서명 버튼은 없다.
  await page.getByRole("button", { name: "작성자 · 검토자 · 승인자 관리" }).click();
  const authorColumn = page.locator(".signer-column", { hasText: "작성자" });
  await authorColumn.getByPlaceholder("성명").fill("홍길동");
  await authorColumn.getByRole("button", { name: "+ 추가" }).click();
  await expect(authorColumn.getByText("홍길동")).toBeVisible();
  await expect(page.locator(".modal-panel").getByRole("button", { name: "서명" })).toHaveCount(0);
  await page.locator(".modal-panel").getByRole("button", { name: "닫기" }).click();

  // 점검 오류가 있어도 확정할 수 있고, 승인 단계는 없다.
  await page.getByRole("button", { name: "제개정 관리" }).click();
  await expect(page.locator(".modal-panel").getByText("작성 중인 내용 점검")).toBeVisible();
  await expect(page.locator(".modal-panel").getByText(/작성관리기관명이 비어 있습니다/)).toBeVisible();
  await page.locator(".modal-panel input.input").first().fill("E2E 신규 제정");
  await page.getByRole("button", { name: "버전 확정", exact: true }).click();
  await expect(page.getByText("새 버전을 확정했습니다.")).toBeVisible();
  await expect(page.locator(".modal-panel").getByText("Ver 1.0")).toBeVisible();
  await expect(page.locator(".modal-panel").getByRole("button", { name: /승인/ })).toHaveCount(0);
  await page.locator(".modal-panel").getByRole("button", { name: "닫기" }).click();
});

test("HTML 미리보기와 PDF 내보내기가 동작한다", async () => {
  await page.getByRole("button", { name: "미리보기 · 내보내기" }).click();
  await page.getByRole("button", { name: /HTML 미리보기/ }).click();
  const preview = page.frameLocator("iframe.preview-frame");
  await expect(preview.getByText("소프트웨어설계기술서").first()).toBeVisible();
  await expect(preview.getByText("홍길동").first()).toBeVisible();
  await expect(preview.locator(".diagram svg", { hasText: "안녕E2E" })).toHaveCount(1); // 저장된 도식이 미리보기에도 들어간다
  await page.locator(".modal-overlay").last().getByRole("button", { name: "닫기" }).click();

  await page.getByRole("button", { name: "PDF로 내보내기" }).click();
  await expect(page.getByRole("button", { name: "PDF 다운로드" })).toBeVisible({ timeout: 60_000 });
  // 내려받기는 로그인 토큰으로 요청한다(공개 주소가 없다)
  const [pdf] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "PDF 다운로드" }).click()]);
  const bytes = await (await import("node:fs/promises")).readFile((await pdf.path())!);
  expect(bytes.subarray(0, 4).toString()).toBe("%PDF");

  // 발표자료는 문서가 아니라 검토회의별로 만든다(일정 탭) — 편집기에는 없다
  await expect(page.locator(".modal-panel").getByRole("button", { name: /발표자료\(PPTX\)/ })).toHaveCount(0);
  await page.locator(".modal-panel").getByRole("button", { name: "닫기" }).click();
});
