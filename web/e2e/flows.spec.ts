import http from "node:http";
import type { AddressInfo } from "node:net";
import { expect, Page, test } from "@playwright/test";

// 사용자가 실제로 밟는 흐름을 처음부터 끝까지 한 번에 확인한다(하나의 프로젝트를 이어서 사용하므로 직렬 실행).
test.describe.configure({ mode: "serial" });

const PROJECT_NAME = "E2E 체계";
let page: Page;

// 프로젝트 홈은 탭(개요·문서·구성·요구사항·도식·일정·설정)으로 나뉜다. 탭 이름은 요약 배지가 붙어 있어 앞부분으로 찾는다.
const openTab = (p: Page, name: string) => p.getByRole("tab", { name: new RegExp(`^${name}`) }).click();

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
});
test.afterAll(async () => {
  await page.close();
});

test("로그인 화면(KRDS): 빈 입력은 필드별로 안내하고, 비밀번호 보기/가리기·건너뛰기 링크가 동작하며, 잠금 안내가 보인다", async () => {
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "로그인", level: 1 })).toBeVisible();
  await expect(page).toHaveTitle("로그인 | 기술문서 자동생성/버전관리");

  // 키보드: 처음 Tab → 건너뛰기 링크
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "본문 바로가기" })).toBeFocused();

  // 빈 입력으로 제출 → 요약 알림(포커스 이동)과 필드별 오류
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("입력한 내용을 확인해 주세요.");
  await expect(alert).toBeFocused();
  await expect(page.getByText("이메일을 입력해 주세요.")).toBeVisible();
  await expect(page.getByText("비밀번호를 입력해 주세요.")).toBeVisible();
  await expect(page.getByLabel("이메일")).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByLabel("이메일")).toHaveAttribute("aria-describedby", /.+/);

  // 비밀번호 보기/가리기
  const password = page.getByLabel("비밀번호");
  await password.fill("secret-value");
  await expect(password).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "입력한 비밀번호 보기" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "입력한 비밀번호 가리기" }).click();
  await expect(password).toHaveAttribute("type", "password");

  // 선명한 화면 모드(KRDS 고대비): 켜면 html에 표시되고 새로고침해도 유지된다
  const toggle = page.getByRole("button", { name: "선명한 화면" });
  await toggle.click();
  await expect(page.locator("html")).toHaveAttribute("data-krds-mode", "high-contrast");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-krds-mode", "high-contrast");
  await page.getByRole("button", { name: "선명한 화면" }).click();
  await expect(page.locator("html")).not.toHaveAttribute("data-krds-mode", /.+/);
  await page.getByLabel("이메일").fill("");
  await page.getByLabel("비밀번호").fill("secret-value");

  // 잠금(429) 응답은 서버의 안내 문구를 그대로 보여 준다
  await page.route("**/api/v1/auth/login", (route) =>
    route.fulfill({ status: 429, contentType: "application/json", body: JSON.stringify({ title: "Too Many Requests", status: 429, detail: "로그인 실패가 반복되어 계정이 잠겼습니다. 15분 뒤에 다시 시도하거나 관리자에게 문의하세요." }) })
  );
  await page.getByLabel("이메일").fill("dev@autodocsgen.local");
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("계정이 잠겼습니다");
  await page.unroute("**/api/v1/auth/login");
});

test("잘못된 비밀번호는 오류를 보여 주고, 올바른 계정은 프로젝트 목록으로 간다", async () => {
  await page.goto("/login");
  await page.getByLabel("이메일").fill("dev@autodocsgen.local");
  await page.getByLabel("비밀번호").fill("wrong-password");
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("이메일 또는 비밀번호가 올바르지 않습니다");
  await expect(page.getByText("비밀번호를 다시 확인해 주세요.")).toBeVisible();
  await expect(page).toHaveURL(/\/login/);

  await page.getByLabel("비밀번호").fill("dev1234");
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await expect(page.getByRole("heading", { name: "프로젝트", exact: true })).toBeVisible();
  await expect(page).toHaveTitle("프로젝트 목록 | 기술문서 자동생성/버전관리"); // 화면마다 고유한 제목(영문 코드명 대신 한글 이름)
  await expect(page.getByRole("contentinfo")).toContainText("방위사업청"); // 푸터
});

test("KRDS 도움 패널: 도움말 버튼으로 열고, 탭을 오가며, Esc·접어두기로 닫으면 버튼으로 포커스가 돌아온다", async () => {
  await page.goto("/");
  const opener = page.getByRole("button", { name: "도움말" });
  await opener.click();
  const panel = page.getByRole("complementary", { name: "프로젝트 목록 도움말" });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("heading", { name: "프로젝트 목록", level: 2 })).toBeFocused();
  await expect(panel.getByRole("tab", { name: "도움" })).toHaveAttribute("aria-selected", "true");
  await panel.getByRole("tab", { name: "따라하기" }).click();
  await expect(panel.getByText("Task 1: 새 사업 시작하기")).toBeVisible();
  await panel.getByText("전체 4단계").click();
  await expect(panel.getByText("산출물 현황의 편집기 열기로 문서를 작성합니다.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole("button", { name: "도움말" })).toBeFocused();
  // 접어두기 버튼으로도 닫힌다
  await page.getByRole("button", { name: "도움말" }).click();
  await page.getByRole("button", { name: /접어두기/ }).click();
  await expect(page.getByRole("complementary")).toHaveCount(0);
});

test("새 프로젝트를 만들면 프로젝트 홈에 산출물 현황이 나온다", async () => {
  await page.getByRole("link", { name: "+ 새 프로젝트" }).click();
  await page.getByLabel("사업명").fill(PROJECT_NAME);
  await page.getByLabel("모델번호").fill("E2E-1");
  await page.getByRole("button", { name: "프로젝트 생성" }).click();

  await expect(page.getByRole("heading", { name: PROJECT_NAME })).toBeVisible();
  // 개요 탭이 먼저 열리고, 구성·문서가 비어 있는 새 프로젝트에는 시작 안내가 나온다.
  await expect(page.getByRole("tab", { name: /^개요/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("heading", { name: "시작하기" })).toBeVisible();
  await openTab(page, "문서");
  await expect(page.locator("#card-docs").getByRole("row", { name: /SDD/ })).toBeVisible();
  // 문서는 개발 단계별로 묶이고 상태로 거를 수 있다.
  await expect(page.getByRole("region", { name: "요구·설계 문서" })).toBeVisible();
  // 거르기 목록에는 지금 있는 상태만 나온다(새 프로젝트는 모두 "계획").
  await expect(page.getByLabel("상태로 거르기").locator("option")).toHaveText([/^전체 \(\d+\)$/, /^계획 \(\d+\)$/]);
  await page.getByLabel("상태로 거르기").selectOption("PLANNED");
  await expect(page.locator("#card-docs").getByRole("row", { name: /SDD/ })).toBeVisible();
  await page.getByLabel("상태로 거르기").selectOption("ALL");

  // KRDS 메뉴: 주 메뉴는 현재 위치를 aria-current로 알리고, 탭은 선택 상태를 알린다.
  await expect(page.getByRole("navigation", { name: "주 메뉴" }).getByRole("link", { name: "프로젝트" })).toHaveAttribute("aria-current", "page");
  // 화면 상단을 줄이려고 브레드크럼은 없다(주 메뉴의 "프로젝트"으로 돌아가고, 추적표·편집기에는 "홈" 링크가 있다).
  await expect(page.getByRole("navigation", { name: "현재 위치" })).toHaveCount(0);
  await expect(page.getByRole("tablist", { name: "프로젝트 홈 구역" }).getByRole("tab", { selected: true })).toHaveCount(1);
  // 탭은 화살표 키로 옮기고, 선택한 탭은 주소에 남아 새로고침해도 유지된다.
  await page.getByRole("tab", { name: /^문서/ }).press("ArrowRight");
  await expect(page.getByRole("tab", { name: /^구성/ })).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/tab=config/);
  await page.reload();
  await expect(page.getByRole("tab", { name: /^구성/ })).toHaveAttribute("aria-selected", "true");
});

test("프로젝트 정보를 수정할 수 있다", async () => {
  // 프로젝트 정보·개념도·용어(문서 1장에 공통으로 들어가는 것)는 개요 탭에 모여 있다
  await openTab(page, "개요");
  await expect(page.getByRole("heading", { name: "프로젝트 개념도" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "용어 및 약어" })).toBeVisible();
  // 현황의 "점검 오류 문서" 칸을 누르면 문서 탭이 점검 오류가 있는 문서만으로 열린다
  await page.getByRole("button", { name: /^점검 오류 문서/ }).click();
  await expect(page).toHaveURL(/tab=docs&issues=1/);
  await expect(page.getByLabel(/점검 오류가 있는 문서만/)).toBeChecked();
  await openTab(page, "개요");
  await page.getByRole("button", { name: "프로젝트 정보 편집" }).click();
  const form = page.locator(".edit-card", { has: page.locator("#pe-name") });
  await form.locator("input.input").first().fill(`${PROJECT_NAME} 수정`);
  await form.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page.getByRole("heading", { name: `${PROJECT_NAME} 수정` })).toBeVisible();
});

test("프로젝트 일정: 작업과 마일스톤 회의를 편집 창에서 저장하면 타임라인이 보이고, 입력 오류는 안내한다", async () => {
  await openTab(page, "일정");
  const card = page.locator("#card-schedule");
  await expect(card.getByText("등록된 일정이 없습니다")).toBeVisible();
  await card.getByRole("button", { name: "프로젝트 일정 편집" }).click();
  await card.getByRole("button", { name: "+ 작업 추가" }).click();
  await card.getByRole("button", { name: "+ 마일스톤 회의 추가" }).click();
  // 비어 있으면 저장되지 않고 이유를 알려 준다.
  await card.getByRole("button", { name: "저장", exact: true }).click();
  await expect(card.getByRole("alert")).toContainText("이름이 비어 있는");
  await card.getByLabel("1번째 작업 구분").fill("빌드1");
  await card.getByLabel("1번째 작업 이름").fill("요구사항 분석");
  await card.getByLabel("1번째 작업 시작일").fill("2026-03-02");
  await card.getByLabel("1번째 작업 종료일").fill("2026-02-01");
  await card.getByLabel("2번째 마일스톤 이름").fill("PDR 설계검토회");
  await card.getByLabel("2번째 마일스톤 날짜").fill("2026-04-15");
  await card.getByRole("button", { name: "저장", exact: true }).click();
  await expect(card.getByRole("alert")).toContainText("종료일이 시작일보다 빠릅니다");
  await card.getByLabel("1번째 작업 종료일").fill("2026-04-30");
  await card.getByRole("button", { name: "저장", exact: true }).click();
  await expect(card.getByRole("row", { name: /요구사항 분석/ })).toBeVisible();
  await expect(card.getByRole("row", { name: /설계검토회.*2026\.04\.15/ })).toBeVisible();
  await expect(card.locator(".gantt-bar")).toHaveCount(1);
  await expect(card.locator(".gantt-milestone")).toHaveCount(1);
  // 같은 탭의 검토회의 준비도에 회의 약어(PDR)로 날짜가 붙는다
  const readiness = page.locator("section", { has: page.getByRole("heading", { name: "검토회의 준비도" }) });
  await expect(readiness.getByRole("button", { name: /^PDR/ })).toContainText("2026-04-15");
  // 회의를 펼치면 그 회의의 발표자료 초안(PPTX)을 받을 수 있다
  await readiness.getByRole("button", { name: /^PDR/ }).click();
  const [deck] = await Promise.all([page.waitForEvent("download"), readiness.getByRole("button", { name: "발표자료(PPTX) 내려받기" }).click()]);
  expect(deck.suggestedFilename()).toBe("PDR_발표자료_초안.pptx");
  const deckBytes = await (await import("node:fs/promises")).readFile((await deck.path())!);
  expect(deckBytes.subarray(0, 2).toString()).toBe("PK"); // zip(.pptx)

  // 새로고침해도 남고, 삭제하면 사라진다.
  await page.reload();
  await expect(card.getByRole("row", { name: /설계검토회/ })).toBeVisible();
  await card.getByRole("button", { name: "프로젝트 일정 편집" }).click();
  await card.getByRole("button", { name: "2번째 마일스톤 삭제" }).click();
  await card.getByRole("button", { name: "저장", exact: true }).click();
  await expect(card.getByRole("button", { name: "프로젝트 일정 편집" })).toBeVisible(); // 저장이 끝나 편집이 닫혔다
  await expect(card.getByRole("row", { name: /설계검토회/ })).toHaveCount(0);
  await expect(card.locator(".gantt-milestone")).toHaveCount(0);
});

test("산출물 선택: 필수 규격화 대상·기본 작성 대상은 사유가 있어야 제외된다(작성 여부는 사용자가 정한다)", async () => {
  await openTab(page, "문서");
  await page.getByRole("button", { name: "산출물 현황 편집" }).click();

  // SRS(필수 규격화): 규정상 표시이고 제외할 수 있다(사유 필수). IDD는 SDD에 포함할 수도 있다.
  await expect(page.getByLabel("SRS 적용", { exact: true }).locator("option")).toHaveText(["작성", "제외"]);
  await expect(page.getByLabel("IDD 적용", { exact: true }).locator("option")).toHaveText(["작성", "제외", "SDD에 포함"]);
  await page.getByLabel("SRS 적용", { exact: true }).selectOption("EXCLUDE");
  await expect(page.getByText("규정상 필수 문서를 제외·포함하려면 사유를 입력하세요.")).toBeVisible();
  await page.getByLabel("SRS 적용", { exact: true }).selectOption("WRITE");

  // SDP(기본 작성, 필수 규격화 아님): 제외로 바꾸면 사유가 필요하고, 사유가 없으면 저장할 수 없다.
  await page.getByLabel("SDP 적용", { exact: true }).selectOption("EXCLUDE");
  const save = page.locator(".card", { hasText: "산출물 현황" }).getByRole("button", { name: "저장", exact: true });
  await expect(save).toBeDisabled();
  await expect(page.getByText("기본 작성 대상을 제외·포함하려면 사유를 입력하세요.")).toBeVisible();
  await page.getByLabel("SDP 사유", { exact: true }).fill("체계개발실행계획서로 대체");
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.locator("#card-docs").getByRole("row", { name: /SDP/ })).toHaveCount(0);

  // 다시 작성 대상으로 되돌린다.
  await page.getByRole("button", { name: "산출물 현황 편집" }).click();
  await page.getByLabel("SDP 적용", { exact: true }).selectOption("WRITE");
  await page.locator(".card", { hasText: "산출물 현황" }).getByRole("button", { name: "저장", exact: true }).click();
  // 편집 창 안에도 SDP 행이 있으므로, 저장이 끝나 편집이 닫힌 뒤에 확인한다.
  await expect(page.getByRole("button", { name: "산출물 현황 편집" })).toBeVisible();
  await expect(page.locator("#card-docs").getByRole("row", { name: /SDP/ })).toBeVisible();
});

test("유연 프로젝트: 사업 유형으로 수준이 정해지고, SRS·SDD·STD만 기본 작성(필수)이며, 열지 않는 회의를 뺀다", async () => {
  const home = page.url();
  await page.getByRole("navigation", { name: "주 메뉴" }).getByRole("link", { name: "프로젝트" }).click();
  await page.getByRole("link", { name: "+ 새 프로젝트" }).click();
  await page.getByLabel("사업명").fill("E2E 유연 사업");
  // 핵심기술을 고르면 수준이 유연이 되고, 산출물 선택이 유연 규칙으로 바뀐다.
  await page.getByLabel("사업 유형").selectOption("CORE_TECH");
  await expect(page.getByLabel("절차 적용 수준")).toHaveValue("FLEXIBLE");
  await expect(page.getByLabel("SRS 적용", { exact: true })).toHaveValue("WRITE");
  await expect(page.getByLabel("SPS 적용", { exact: true })).toHaveValue("EXCLUDE");
  await page.getByLabel("SDP 적용", { exact: true }).selectOption("EXCLUDE");
  // 기본 수준과 다르게 정하면 사유가 있어야 만들 수 있다.
  await page.getByLabel("절차 적용 수준").selectOption("STRICT");
  await expect(page.getByRole("button", { name: "프로젝트 생성" })).toBeDisabled();
  await page.getByLabel("절차 적용 수준").selectOption("FLEXIBLE");
  await page.getByLabel("SDP 적용", { exact: true }).selectOption("EXCLUDE");
  await page.getByRole("button", { name: "프로젝트 생성" }).click();
  await expect(page.getByRole("heading", { name: "E2E 유연 사업" })).toBeVisible();
  await expect(page.getByText(/핵심기술\(시험개발\) · 절차 유연/)).toBeVisible();

  // 일정 탭: 열지 않는 회의를 고르면 준비도에서 빠진다.
  await openTab(page, "일정");
  const readiness = page.getByRole("group", { name: "검토회의" });
  await expect(readiness.getByRole("button", { name: /^SRR/ })).toBeVisible();
  await page.getByRole("group", { name: "열지 않는 검토회의" }).getByLabel(/^SRR/).check();
  await expect(readiness.getByRole("button", { name: /^SRR/ })).toHaveCount(0);
  await expect(readiness.getByRole("button", { name: /^SSR/ })).toBeVisible();

  await page.goto(home);
  await openTab(page, "문서");
});

test("적용 규정: 2022-6호를 고르면 시험 문서가 STP·STD·STR 3종이고 SDP도 기본 작성이며, 문서는 2022 서식으로 만들어진다", async () => {
  const home = page.url();
  await page.getByRole("navigation", { name: "주 메뉴" }).getByRole("link", { name: "프로젝트" }).click();
  await page.getByRole("link", { name: "+ 새 프로젝트" }).click();
  await page.getByLabel("사업명").fill("E2E 2022 사업");
  await expect(page.getByLabel("적용 규정")).toHaveValue("2024-12-26");
  await expect(page.getByLabel("STP 적용", { exact: true })).toHaveCount(0);
  await page.getByLabel("적용 규정").selectOption("2022-12-02");
  await expect(page.getByLabel("STP 적용", { exact: true })).toHaveValue("WRITE");
  await expect(page.getByLabel("STR 적용", { exact: true })).toHaveValue("WRITE");
  await expect(page.getByLabel("SDP 적용", { exact: true })).toHaveValue("WRITE"); // 2022는 SDP도 필수 규격화 대상(기본 작성)
  await page.getByRole("button", { name: "프로젝트 생성" }).click();
  await expect(page.getByRole("heading", { name: "E2E 2022 사업" })).toBeVisible();
  await expect(page.getByText(/2022-6호\(2022\.12\.2\.\) · 체계개발 · 절차 엄격/)).toBeVisible();
  await openTab(page, "문서");
  await expect(page.getByText("소프트웨어통합시험계획서", { exact: false }).first()).toBeVisible();
  await page.goto(home);
  await openTab(page, "문서");
});

test("문서 편집기에서 텍스트 블록을 저장하면 새로고침해도 남아 있다", async () => {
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
  await viewBlock.getByRole("button", { name: /PNG로 내려받기/ }).click();
  expect((await png).suggestedFilename()).toMatch(/^SDD_3\.1_.+\.png$/);
  const svg = page.waitForEvent("download");
  await viewBlock.getByRole("button", { name: /SVG로 내려받기/ }).click();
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
  await expect(page.getByRole("heading", { name: "E2E 이전 사본" })).toBeVisible();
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
  await expect(page.locator("#card-transfer").getByText("이전 파일을 합쳤습니다.")).toBeVisible();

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

test("요구사항·설계·시험을 등록해 연결하면 추적표에 '연결됨'으로 나온다", async () => {
  await page.locator(".back-link").click(); // 편집기에서 프로젝트 홈으로
  await openTab(page, "구성·요구사항"); // 구성(CSCI/CSC/CSU)과 요구사항은 한 탭
  await page.getByRole("link", { name: "요구사항 열기" }).click();
  await expect(page.getByRole("heading", { name: "요구사항", level: 1 })).toBeVisible();
  await expect(page.getByRole("tab", { name: /^개요/ })).toHaveAttribute("aria-selected", "true");

  // 요구사항은 관리 탭의 [편집]으로 여는 창에서 등록한다. 기능구분을 고르면 식별자 규칙대로 식별자가 자동으로 붙는다.
  await openTab(page, "관리");
  await page.getByRole("button", { name: "요구사항 식별자 편집" }).click();
  const reqDialog = page.getByRole("dialog", { name: "요구사항 식별자 관리" });
  await reqDialog.getByLabel("새 요구사항 기능구분").selectOption("SFR");
  await expect(reqDialog.getByLabel("새 요구사항 다음 식별자")).toHaveText(/^R-[A-Z0-9]+-SFR-001$/);
  await reqDialog.getByLabel("새 요구사항명").fill("E2E 요구사항");
  await reqDialog.getByRole("button", { name: "+ 추가" }).click();
  const reqRow = reqDialog.getByRole("row", { name: /E2E 요구사항/ });
  await expect(reqRow).toBeVisible();
  const reqId = (await reqRow.locator("td").first().innerText()).trim();
  expect(reqId).toMatch(/^R-[A-Z0-9]+-SFR-001$/);
  await expect(reqDialog.getByLabel("새 요구사항 다음 식별자")).toHaveText(/-SFR-002$/); // 다음 번호가 이어진다
  await reqDialog.getByRole("button", { name: "닫기" }).click();

  await page.getByRole("button", { name: "설계 식별자 편집" }).click();
  const designDialog = page.getByRole("dialog", { name: "설계 식별자 관리" });
  await expect(designDialog.getByLabel("새 설계 다음 식별자")).toHaveText(/^D-[A-Z0-9]+-SFR-\d{3}$/);
  await designDialog.getByRole("button", { name: "+ 추가" }).click();
  await expect(designDialog.getByRole("row", { name: /구조/ }).last()).toContainText(/D-[A-Z0-9]+-SFR-\d{3}/);
  const designIds = await designDialog.locator("tbody tr td:first-child").allInnerTexts();
  const designId = designIds[designIds.length - 1].trim();
  await designDialog.getByRole("button", { name: "닫기" }).click();

  await page.getByRole("button", { name: "시험 식별자 편집" }).click();
  const testDialog = page.getByRole("dialog", { name: "시험 식별자 관리" });
  await expect(testDialog.getByLabel("시험 상태")).toHaveCount(0); // 시험에는 상태가 없다
  await testDialog.getByRole("button", { name: "+ 추가" }).click();
  await expect(testDialog.locator("tbody tr").first()).toContainText(/T-[A-Z0-9]+-SFR-\d{3}/);
  const testIds = await testDialog.locator("tbody tr td:first-child").allInnerTexts();
  const testId = testIds[testIds.length - 1].trim();
  await testDialog.getByRole("button", { name: "닫기" }).click();

  // 요구사항 식별자는 아래 "시험 케이스" 목록에도 보이므로 추적표 카드 안에서 찾는다.
  await openTab(page, "추적표");
  const traceCard = page.locator(".card", { has: page.getByRole("heading", { name: "추적표", exact: true }) });
  const row = traceCard.getByRole("row", { name: new RegExp(reqId) });
  await expect(row).toContainText("E2E 요구사항");
  await expect(row).toContainText("갭"); // 아직 연결 전

  // 명세 창에서 본문을 적는다. 추적표에는 이 요구사항이 들어갈 문서의 절이 보인다.
  await row.getByRole("button", { name: `${reqId} 명세` }).click();
  const specDialog = page.getByRole("dialog", { name: new RegExp(`요구사항 명세.*${reqId}`) });
  await expect(specDialog.getByLabel("요구사항 제목")).toHaveValue("E2E 요구사항");
  await specDialog.getByLabel("요구사항 본문").fill("E2E 요구사항의 본문");
  await specDialog.getByLabel("출처", { exact: true }).fill("체계개발실행계획서");
  await specDialog.getByLabel("출처 항목").fill("3.2.1");
  const verifySection = specDialog.locator("section", { has: page.getByRole("heading", { name: "검증 방법" }) });
  await verifySection.getByLabel("시험", { exact: true }).check();
  await verifySection.getByLabel("데모", { exact: true }).check();
  await expect(row).toContainText("미작성"); // 설계 결정사항을 아직 적지 않았다
  await specDialog.getByLabel("구현 개요").fill("E2E 모듈로 구현한다.");
  await specDialog.getByLabel("설계결정사항", { exact: true }).fill("결정 하나\n결정 둘");
  await specDialog.getByRole("button", { name: "저장" }).click();
  await expect(specDialog).toHaveCount(0);
  await expect(row).toContainText(/S?SRS \d/);
  await expect(row).toContainText("작성");
  await expect(row).not.toContainText("미작성");
  // 다시 열면 검증 방법·출처 항목이 남아 있다.
  await row.getByRole("button", { name: `${reqId} 명세` }).click();
  await expect(specDialog.getByLabel("출처 항목")).toHaveValue("3.2.1");
  await expect(verifySection.getByLabel("시험", { exact: true })).toBeChecked();
  await expect(verifySection.getByLabel("분석", { exact: true })).not.toBeChecked();
  await specDialog.getByRole("button", { name: "취소" }).click();

  await openTab(page, "관리");
  await page.getByRole("button", { name: "추적 연결 편집" }).click();
  const linkDialog = page.getByRole("dialog", { name: "추적 연결 관리" });
  await linkDialog.getByLabel("새 연결 요구사항").selectOption(reqId);
  await linkDialog.getByLabel("새 연결 설계 식별자").selectOption(designId);
  await linkDialog.getByLabel("새 연결 시험 식별자").selectOption(testId);
  await linkDialog.getByRole("button", { name: "+ 연결 추가" }).click();
  await expect(linkDialog.getByRole("row", { name: new RegExp(reqId) })).toContainText(testId);
  await linkDialog.getByRole("button", { name: "닫기" }).click();
  await expect(page.getByText("규칙 위반 없음")).toBeVisible(); // 규칙대로 부여한 식별자
  await openTab(page, "추적표");
  await expect(row).toContainText("연결됨");

  // 검토회의 준비도(개요 탭): 회의를 누르면 그 회의의 확인 항목과 매뉴얼 근거가 펼쳐진다.
  await openTab(page, "개요");
  const readiness = page.locator("section", { has: page.getByRole("heading", { name: "검토회의 준비도" }) });
  await readiness.getByRole("button", { name: /^PDR/ }).click();
  await expect(readiness.getByRole("button", { name: /^PDR/ })).toHaveAttribute("aria-pressed", "true");
  await expect(readiness).toContainText("기본설계검토회의");
  await readiness.getByRole("button", { name: /^SSR/ }).click();
  await expect(readiness).toContainText("소프트웨어요구사항검토회의");
  await expect(readiness).toContainText("근거: 매뉴얼"); // 이 흐름의 요구사항은 상위 체계 요구사항이 없다

  // 시험 명세: 추적표 탭 시험 케이스 목록의 [명세]에서 시험명·절차·결과를 적으면 상태가 정해진다.
  await openTab(page, "추적표");
  const testCard = page.locator(".card", { has: page.getByRole("heading", { name: "시험 케이스" }) });
  const testRow = testCard.getByRole("row", { name: new RegExp(testId) });
  await expect(testRow).toContainText("시험 전");
  await expect(testRow).toContainText(reqId); // 위에서 연결한 요구사항
  await testRow.getByRole("button", { name: `${testId} 시험 명세` }).click();
  const testSpec = page.getByRole("dialog", { name: new RegExp(`시험 명세.*${testId}`) });
  await testSpec.getByLabel("시험명").fill("E2E 시험");
  await testSpec.getByLabel("통제 인자, 또는 초기자료 조건").fill("전원 인가");
  await testSpec.getByRole("button", { name: "+ 단계 추가", exact: true }).click();
  await testSpec.getByLabel("1단계 시험절차", { exact: true }).fill("프로그램을 실행한다.");
  await testSpec.getByRole("button", { name: "+ 가지 단계 추가" }).click();
  await expect(testSpec.getByLabel("1-1단계 시험절차", { exact: true })).toBeVisible(); // 가지 단계의 순번
  await testSpec.getByLabel("1-1단계 시험절차", { exact: true }).fill("실행에 실패한 경우");
  await testSpec.getByLabel("1단계 결과", { exact: true }).selectOption("PASS");
  await testSpec.getByLabel("1-1단계 결과", { exact: true }).selectOption("FAIL");
  await testSpec.getByRole("button", { name: "저장" }).click();
  await expect(testSpec).toHaveCount(0);
  await expect(testRow).toContainText("E2E 시험");
  await expect(testRow).toContainText("2단계");
  await expect(testRow).toContainText("불량");

  // 엑셀(관리 탭): 지금 내용을 내려받아 그대로 올리면 바뀌는 것이 없다고 미리 알려 주고, [반영]을 눌러야 저장한다.
  await openTab(page, "관리");
  const excelCard = page.locator(".card", { has: page.getByRole("heading", { name: "한꺼번에 넣기 · 내려받기" }) });
  const [xlsx] = await Promise.all([page.waitForEvent("download"), excelCard.getByRole("button", { name: "지금 내용 내려받기" }).click()]);
  expect(xlsx.suggestedFilename()).toMatch(/\.xlsx$/);
  // 범위를 고르면 그 검토회의까지의 시트만 담은 파일 이름이 된다
  await excelCard.getByLabel("내려받을 범위").selectOption("SSR");
  const [scoped] = await Promise.all([page.waitForEvent("download"), excelCard.getByRole("button", { name: "빈 양식 내려받기" }).click()]);
  expect(scoped.suggestedFilename()).toBe("요구사항-설계-시험-SSR까지-양식.xlsx");
  await excelCard.getByLabel("내려받을 범위").selectOption("");
  const xlsxPath = await xlsx.path();
  await excelCard.locator('input[type="file"]').setInputFiles({ name: "requirements.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: (await import("node:fs")).readFileSync(xlsxPath) });
  const excelDialog = page.getByRole("dialog", { name: /엑셀 올리기/ });
  await expect(excelDialog.getByRole("row", { name: /^요구사항/ })).toContainText("새로 0건 · 수정 0건 · 그대로 1건");
  await expect(excelDialog.getByRole("row", { name: /^설계/ })).toContainText("수정 0건");
  await expect(excelDialog.getByRole("row", { name: /^시험/ })).toContainText("그대로 1건");
  await excelDialog.getByRole("button", { name: "반영" }).click();
  await expect(excelCard.getByRole("status")).toContainText("엑셀을 반영했습니다");

  // 문서의 표에서 읽어 들이기: 손으로 고쳐 쓴 표가 없으면 읽을 것이 없다고 알려 준다.
  await excelCard.getByRole("button", { name: "문서의 표에서 읽어 들이기" }).click();
  const harvestDialog = page.getByRole("dialog", { name: "문서의 표에서 읽어 들이기" });
  await expect(harvestDialog.getByText(/읽을 표가 없습니다|읽은 표 \d+개/)).toBeVisible();
  await harvestDialog.getByRole("button", { name: "닫기" }).last().click();

  // Use Case: 등록하면 식별자가 자동으로 붙고, 요구사항의 명세 창에서 연결한다.
  await page.getByRole("button", { name: "Use Case 편집" }).click();
  const ucDialog = page.getByRole("dialog", { name: "Use Case 관리" });
  await expect(ucDialog.getByLabel("새 Use Case 다음 식별자")).toHaveText(/^UC-[A-Z0-9]+-SFR-001$/);
  await ucDialog.getByLabel("새 Use Case명").fill("E2E Use Case");
  await ucDialog.getByRole("button", { name: "+ 추가" }).click();
  await expect(ucDialog.getByRole("row", { name: /E2E Use Case/ })).toContainText("미연결");
  await ucDialog.getByRole("button", { name: "닫기" }).click();
  await openTab(page, "추적표");
  await row.getByRole("button", { name: `${reqId} 명세` }).click();
  await specDialog.getByRole("checkbox", { name: /E2E Use Case/ }).check();
  await specDialog.getByRole("button", { name: "저장" }).click();
  await expect(specDialog).toHaveCount(0);
  await openTab(page, "관리");
  await page.getByRole("button", { name: "Use Case 편집" }).click();
  await expect(ucDialog.getByRole("row", { name: /E2E Use Case/ })).toContainText(reqId);
  await ucDialog.getByRole("button", { name: "닫기" }).click();

  // 식별자를 직접 고치면 연결이 따라가고, 식별자 규칙 점검이 위반으로 알려 주며, 일괄 재부여가 규칙에 맞게 되돌린다.
  await page.getByRole("button", { name: "요구사항 식별자 편집" }).click();
  await reqDialog.getByRole("button", { name: `${reqId} 수정` }).click();
  await reqDialog.getByLabel(`${reqId} 식별자 수정`).fill("R-E2E-002");
  await reqDialog.getByRole("button", { name: `${reqId} 저장` }).click();
  await expect(reqDialog.getByRole("row", { name: /R-E2E-002/ })).toBeVisible();
  await reqDialog.getByRole("button", { name: "닫기" }).click();
  await expect(page.getByText(/규칙 위반 \d+건/)).toBeVisible();
  await page.getByRole("button", { name: "식별자 규칙 규칙·점검" }).click();
  const rulesDialog = page.getByRole("dialog", { name: /식별자 규칙/ });
  await expect(rulesDialog.getByRole("row", { name: /R-E2E-002/ })).toContainText("형식");
  await rulesDialog.getByRole("button", { name: "미리보기" }).click();
  await expect(rulesDialog.getByRole("row", { name: new RegExp(`R-E2E-002.*${reqId}`) })).toBeVisible(); // 현재 → 새 식별자
  page.once("dialog", (d) => void d.accept());
  await rulesDialog.getByRole("button", { name: "재부여 실행" }).click();
  await expect(rulesDialog.getByText("식별자를 규칙대로 다시 부여했습니다.")).toBeVisible();
  await rulesDialog.getByRole("button", { name: "닫기" }).click();
  await openTab(page, "추적표");
  await expect(traceCard.getByRole("row", { name: new RegExp(reqId) })).toContainText("연결됨"); // 연결도 따라갔다

  // 삭제는 영향을 알린 뒤 한다.
  await openTab(page, "관리");
  await page.getByRole("button", { name: "요구사항 식별자 편집" }).click();
  const dialogs: string[] = [];
  page.on("dialog", (d) => { dialogs.push(d.message()); void d.accept(); });
  await reqDialog.getByRole("button", { name: `${reqId} 삭제` }).click();
  await expect(reqDialog.getByRole("row", { name: new RegExp(`${reqId}\\b`) })).toHaveCount(0);
  expect(dialogs.some((m) => m.includes("추적 연결 1건"))).toBe(true);
  page.removeAllListeners("dialog");
  await reqDialog.getByRole("button", { name: "닫기" }).click();
});

test("요구사항: 체계 요구사항 → SW 요구사항 → 할당 → 시험을 단계 탭에서 이어서 작성한다", async () => {
  const projectId = page.url().match(/projects\/([^/?]+)/)![1];
  await page.goto(`/projects/${projectId}/requirements?tab=system`);
  await expect(page.getByRole("heading", { name: "요구사항", level: 1 })).toBeVisible();
  await expect(page.getByRole("tab", { name: /^체계 요구사항/ })).toHaveAttribute("aria-selected", "true");
  const rowOf = (title: string) => page.locator("tbody tr", { has: page.locator(`input[value="${title}"]`) });
  const idOf = async (row: ReturnType<typeof rowOf>) => (await row.locator("td").first().innerText()).replace(/명세\s*$/, "").trim();

  // 체계 요구사항: 추가하고 표에서 바로 출처·검증 방법을 고친다(고르는 즉시 저장)
  await page.getByLabel("새 체계 요구사항 제목").fill("E2E 체계 요구사항");
  await page.getByRole("button", { name: "+ 체계 요구사항 추가" }).click();
  const sysRow = rowOf("E2E 체계 요구사항");
  await expect(sysRow).toContainText("미할당");
  const sysId = await idOf(sysRow);
  await sysRow.getByLabel(`${sysId} 출처`, { exact: true }).fill("제안요청서");
  await sysRow.getByLabel(`${sysId} 출처`, { exact: true }).press("Enter");
  await sysRow.getByRole("group", { name: `${sysId} 검증 방법` }).getByLabel("시험").check();
  await expect(sysRow.getByRole("group", { name: `${sysId} 검증 방법` }).getByLabel("시험")).toBeChecked();
  await expect(sysRow.getByLabel(`${sysId} 출처`, { exact: true })).toHaveValue("제안요청서");

  // SW 요구사항: CSCI와 상위 체계 요구사항을 골라 추가하면 체계 요구사항이 할당된 것으로 바뀐다
  await page.getByRole("tab", { name: /^SW 요구사항/ }).click();
  await page.getByLabel("새 SW 요구사항 CSCI").selectOption("HDEV-E2E");
  await page.getByLabel("새 SW 요구사항 제목").fill("E2E SW 요구사항");
  await page.getByLabel("새 SW 요구사항 상위 체계 요구사항").selectOption(sysId);
  await page.getByRole("button", { name: "+ SW 요구사항 추가" }).click();
  const swRow = rowOf("E2E SW 요구사항");
  await expect(swRow).toContainText(sysId);
  const swId = await idOf(swRow);
  await swRow.getByRole("group", { name: `${swId} 검증 방법` }).getByLabel("시험").check();
  await expect(swRow.getByRole("group", { name: `${swId} 검증 방법` }).getByLabel("시험")).toBeChecked();
  await page.getByRole("tab", { name: /^체계 요구사항/ }).click();
  await expect(rowOf("E2E 체계 요구사항")).toContainText(swId);

  // 설계: CSC에 할당
  await page.getByRole("tab", { name: /^설계 결정/ }).click();
  const designRow = page.locator("tbody tr", { hasText: swId });
  await designRow.getByRole("button", { name: `${swId} 할당 편집` }).click();
  await designRow.getByLabel(/E2E 제어 CSC/).check();
  await expect(designRow).toContainText("CSC E2E 제어 CSC");
  await expect(designRow).not.toContainText("미할당");

  // 시험: 검증 방법이 시험인데 시험이 없으면 표시되고, + 시험으로 만들면 시험 명세 창이 열린다
  await page.getByRole("tab", { name: /^시험/ }).click();
  const testRow = page.locator("tbody tr", { hasText: swId });
  await expect(testRow).toContainText("시험 없음");
  await testRow.getByRole("button", { name: `${swId}에 시험 추가` }).click();
  await expect(page.getByRole("dialog", { name: /시험 명세/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(testRow).not.toContainText("시험 없음");
  await expect(testRow.getByRole("button", { name: /시험 명세$/ })).toContainText("시험 전");

  // 기준선(개요 탭): 지금 내용을 고정한 뒤 제목을 고치면, 표에 "기준선 후 변경"이 붙고 비교에 바뀐 칸이 보인다
  await page.getByRole("tab", { name: /^개요/ }).click();
  const baselineCard = page.locator("section", { has: page.getByRole("heading", { name: "요구사항 기준선" }) });
  await baselineCard.getByLabel("검토회의").selectOption("SFR");
  await baselineCard.getByRole("button", { name: "지금 내용으로 고정" }).click();
  await expect(baselineCard.getByRole("button", { name: "SFR 기준선" })).toBeVisible();
  await expect(baselineCard.getByRole("status")).toHaveText("추가 0건 · 삭제 0건 · 변경 0건");
  await page.getByRole("tab", { name: /^체계 요구사항/ }).click();
  const sysRow2 = rowOf("E2E 체계 요구사항");
  await sysRow2.getByLabel(`${sysId} 제목`).fill("E2E 체계 요구사항 수정");
  await sysRow2.getByLabel(`${sysId} 제목`).press("Enter");
  const editedRow = rowOf("E2E 체계 요구사항 수정");
  await expect(editedRow).toContainText("기준선 후 변경");
  await page.getByRole("tab", { name: /^개요/ }).click();
  await expect(baselineCard.getByRole("status")).toHaveText("추가 0건 · 삭제 0건 · 변경 1건");
  await expect(baselineCard.locator("tbody tr", { hasText: sysId })).toContainText("E2E 체계 요구사항 수정");
});

test("요구사항 AI 검토(선택): 제안을 하나씩 적용하면 창의 칸만 채워지고 저장해야 남으며, 끄면 보이지 않는다", async () => {
  const projectId = page.url().match(/projects\/([^/?]+)/)![1];
  const headers = { Authorization: `Bearer ${await page.evaluate(() => localStorage.getItem("autodocsgen_token"))}` };
  const base = `/api/v1/projects/${projectId}/requirements`;
  const made = await page.request.post(base, { headers, data: { category: "SFR", title: "AI 검토 대상", description: "표적을 신속하게 표시하여야 한다.", deviceId: "HDEV-E2E" } });
  const id = (await made.json()).id as string;
  const saved = async () => ((await (await page.request.get(base, { headers })).json()) as { id: string; description: string; verificationMethods: string[] }[]).find((r) => r.id === id)!;
  const answer = {
    issues: [{ kind: "AMBIGUOUS", quote: "신속하게", reason: "기준이 없습니다.", replacement: "〔응답시간〕 이내에" }],
    duplicates: [],
    subcategory: { code: "-", reason: "" },
    methods: { codes: ["DEMO"], reason: "화면으로 확인합니다." },
  };
  const fake = http.createServer((req, res) => {
    req.resume();
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }));
  });
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
  try {
    await page.request.put("/api/v1/llm-settings", { headers, data: { baseUrl: `http://127.0.0.1:${(fake.address() as AddressInfo).port}/v1`, model: "fake" } });
    await page.goto(`/projects/${projectId}/requirements?tab=software`);
    await page.getByRole("button", { name: `${id} 명세` }).click();
    const dialog = page.getByRole("dialog", { name: /요구사항 명세/ });
    // 기능은 처음에 꺼져 있고, 켠 기능의 버튼만 나온다
    await expect(dialog.getByRole("switch", { name: "AI 문장·분류 검토" })).not.toBeChecked();
    await expect(dialog.getByRole("button", { name: "문장·분류 검토" })).toHaveCount(0);
    await dialog.getByText("AI 문장·분류 검토").click();
    await expect(dialog.getByRole("switch", { name: "AI 문장·분류 검토" })).toBeChecked();
    await expect(dialog.getByRole("button", { name: "추적 후보 찾기" })).toHaveCount(0);
    await dialog.getByRole("button", { name: "문장·분류 검토" }).click();
    await expect(dialog.getByRole("list", { name: "AI 제안" }).getByRole("listitem")).toHaveCount(2);
    await dialog.getByRole("button", { name: /^모호한 표현 제안 적용/ }).click();
    await dialog.getByRole("button", { name: /^검증 방법 제안 넘기기/ }).click();
    await expect(dialog.getByLabel("요구사항 본문")).toHaveValue("표적을 〔응답시간〕 이내에 표시하여야 한다.");
    await expect(dialog.getByLabel("데모")).not.toBeChecked();
    expect((await saved()).description).toBe("표적을 신속하게 표시하여야 한다."); // 아직 저장 전
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(await saved()).toMatchObject({ description: "표적을 〔응답시간〕 이내에 표시하여야 한다.", verificationMethods: [] });

    // 관리자가 끄면 구역이 사라지고 명세는 그대로 쓴다
    await page.goto("/admin/llm");
    await page.getByLabel("이 서버에서 AI 기능 허용").click();
    await expect(page.getByLabel("이 서버에서 AI 기능 허용")).not.toBeChecked();
    await page.goto(`/projects/${projectId}/requirements?tab=software`);
    const off = page.waitForResponse((r) => r.url().endsWith("/llm-status"));
    await page.getByRole("button", { name: `${id} 명세` }).click();
    await off;
    await expect(dialog.getByLabel("요구사항 본문")).toBeVisible();
    await expect(dialog.getByRole("switch")).toHaveCount(0);
    await page.keyboard.press("Escape");
  } finally {
    fake.close();
    await page.request.put("/api/v1/llm-settings/enabled", { headers, data: { enabled: true } });
    await page.request.put("/api/v1/llm-status/features", { headers, data: { feature: "requirement-quality", enabled: false } });
    await page.request.delete("/api/v1/llm-settings", { headers });
    await page.request.delete(`${base}/${encodeURIComponent(id)}?confirm=true`, { headers });
  }
});

test("장비의 상위 장비를 지정하면 SCS 하드웨어 패밀리 트리도에 계층이 반영된다", async () => {
  const projectId = page.url().match(/projects\/([^/]+)\//)![1];
  const token = await page.evaluate(() => localStorage.getItem("autodocsgen_token"));
  const call = async (method: "get" | "post" | "put", path: string, data?: object) => {
    const res = await page.request[method](`/api/v1${path}`, { headers: { authorization: `Bearer ${token}` }, data });
    expect(res.ok(), `${method} ${path}`).toBeTruthy();
    return res.json();
  };
  await call("post", `/projects/${projectId}/devices`, { id: "HW-TOP", name: "HW 상위" });
  await call("post", `/projects/${projectId}/devices`, { id: "HW-SUB", name: "HW 하위" });
  await call("put", `/projects/${projectId}/documents`, [{ documentTypeCode: "SCS", status: "PLANNED" }]);

  // 화면에서 상위 장비를 지정한다.
  await page.goto(`/projects/${projectId}?tab=config`);
  await page.getByRole("button", { name: "CSCI/장비 목록 편집" }).click();
  await page.getByLabel("HW-SUB 상위 장비").selectOption("HW-TOP");
  await expect(page.getByLabel("HW-SUB 상위 장비")).toHaveValue("HW-TOP");

  await page.goto(`/projects/${projectId}`);
  const docs = (await call("get", `/projects/${projectId}/documents`)) as { id: string; documentTypeCode: string }[];
  await page.goto(`/projects/${projectId}/documents/${docs.find((d) => d.documentTypeCode === "SCS")!.id}`);
  await page.locator(".section-tree-item", { hasText: /^3\.1 / }).click();
  const block = page.locator(".block-card", { has: page.locator(".diagram-view") }).first();
  await expect(block.getByText("자동 생성 · 장비 계층 기반")).toBeVisible();
  await expect(block.locator(".diagram-view svg")).toContainText("HW 상위");
  await expect(block.locator(".diagram-view svg")).toContainText("HW 하위");
});

// 구성·요구사항 탭의 CSCI/장비 목록 카드(같은 탭의 탑재 SW 목록에도 디바이스 행이 있다)
const devCard = (p: Page) => p.locator(".card", { has: p.getByRole("heading", { name: "CSCI/장비 목록" }) }).last();

test("잘못 등록한 CSCI/장비를 삭제할 수 있다(딸린 데이터가 있으면 확인을 거친다)", async () => {
  const projectId = page.url().match(/projects\/([^/]+)\//)![1];
  const token = await page.evaluate(() => localStorage.getItem("autodocsgen_token"));
  const res = await page.request.post(`/api/v1/projects/${projectId}/devices`, { headers: { authorization: `Bearer ${token}` }, data: { id: "WRONG-1", name: "잘못 입력" } });
  expect(res.ok()).toBeTruthy();
  await page.request.post(`/api/v1/projects/${projectId}/devices/WRONG-1/units`, { headers: { authorization: `Bearer ${token}` }, data: { level: "CSC", name: "딸린 CSC" } });

  await page.goto(`/projects/${projectId}?tab=config`);
  await page.getByRole("button", { name: "CSCI/장비 목록 편집" }).click();
  const row = devCard(page).getByRole("row", { name: /WRONG-1/ });
  await expect(row).toBeVisible();
  const dialogs: string[] = [];
  page.on("dialog", (d) => { dialogs.push(d.message()); void d.accept(); });
  await page.getByRole("button", { name: "WRONG-1 삭제" }).click();
  await expect(row).toHaveCount(0);
  expect(dialogs).toHaveLength(2); // 삭제 확인 → 딸린 데이터 영향 확인
  expect(dialogs[1]).toContain("CSC/CSU 1개");
  page.removeAllListeners("dialog");
});

test("CSCI 식별자·이름과 CSC/CSU를 수정하고 삭제할 수 있다", async () => {
  const projectId = page.url().match(/projects\/([^/?]+)/)![1];
  const token = await page.evaluate(() => localStorage.getItem("autodocsgen_token"));
  const headers = { authorization: `Bearer ${token}` };
  await page.request.post(`/api/v1/projects/${projectId}/devices`, { headers, data: { id: "TYPO-1", name: "오타 장비" } });
  await page.goto(`/projects/${projectId}?tab=config`);

  // CSCI 수정: 카드의 [편집]을 눌러 편집 상태로 바꾼 뒤 식별자와 이름을 고친다
  await page.getByRole("button", { name: "CSCI/장비 목록 편집" }).click();
  await page.getByRole("button", { name: "TYPO-1 수정" }).click();
  await page.getByLabel("TYPO-1 식별자 수정").fill("HDEV-FIX");
  await page.getByLabel("TYPO-1 이름 수정").fill("바로잡은 장비");
  await devCard(page).getByRole("row", { name: /TYPO-1/ }).getByRole("button", { name: "저장", exact: true }).click();
  const row = devCard(page).getByRole("row", { name: /HDEV-FIX/ });
  await expect(row).toContainText("바로잡은 장비");
  await expect(devCard(page).getByRole("row", { name: /TYPO-1/ })).toHaveCount(0);

  // CSC/CSU 등록 → 수정 → 삭제
  await row.getByRole("button", { name: "CSC/CSU 구성" }).click();
  await page.getByPlaceholder("CSC 이름").fill("오타 CSC");
  await page.getByRole("button", { name: "+ CSC 추가" }).click();
  await expect(page.locator(".sunken").getByText("CSC · 오타 CSC")).toBeVisible();
  await page.getByPlaceholder("CSU 이름").fill("오타 CSU");
  await page.getByRole("button", { name: "+ CSU 추가" }).click();
  await expect(page.locator(".sunken").getByText("CSU · 오타 CSU")).toBeVisible();

  await page.getByRole("button", { name: "오타 CSU 수정" }).click();
  await page.getByLabel("오타 CSU 이름 수정").fill("바른 CSU");
  await page.getByLabel("오타 CSU 설계식별자 수정").fill("D-FIX-001");
  await page.locator(".row", { has: page.getByLabel("오타 CSU 이름 수정") }).getByRole("button", { name: "저장", exact: true }).click();
  await expect(page.locator(".sunken").getByText("CSU · 바른 CSU")).toBeVisible();
  await expect(page.locator(".sunken").getByText("(D-FIX-001)")).toBeVisible();

  const dialogs: string[] = [];
  page.on("dialog", (d) => { dialogs.push(d.message()); void d.accept(); });
  await page.getByRole("button", { name: "오타 CSC 삭제" }).click(); // 하위 CSU가 있어 영향 확인을 한 번 더 거친다
  await expect(page.locator(".sunken").getByText("CSC · 오타 CSC")).toHaveCount(0);
  expect(dialogs.some((m) => m.includes("CSU 1개"))).toBe(true);
  page.removeAllListeners("dialog");
  await page.request.delete(`/api/v1/projects/${projectId}/devices/HDEV-FIX?confirm=true`, { headers });
});

test("문서·검토회의 AI 도우미(선택): 기능마다 켜야 버튼이 나오고, 본문 초안은 넣어야 저장된다", async () => {
  const token = await page.evaluate(() => localStorage.getItem("autodocsgen_token"));
  const headers = { Authorization: `Bearer ${token}` };
  const projectId = (await (await page.request.post("/api/v1/projects", { headers, data: { name: "E2E AI 도우미" } })).json()).id as string;
  const base = `/api/v1/projects/${projectId}`;
  const answers: unknown[] = [];
  const fake = http.createServer((req, res) => {
    req.resume();
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answers.shift() ?? {}) } }] }));
  });
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
  try {
    await page.request.put("/api/v1/llm-settings", { headers, data: { baseUrl: `http://127.0.0.1:${(fake.address() as AddressInfo).port}/v1`, model: "fake" } });
    await page.request.post(`${base}/requirements`, { headers, data: { category: "SFR", title: "표적 탐지", description: "표적을 탐지하여야 한다." } });
    await page.request.put(`${base}/documents`, { headers, data: [{ documentTypeCode: "SDP", status: "PLANNED" }] });
    const doc = ((await (await page.request.get(`${base}/documents`, { headers })).json()) as { id: string; documentTypeCode: string }[]).find((d) => d.documentTypeCode === "SDP")!.id;
    const sections = async () => (await (await page.request.get(`${base}/documents/${doc}`, { headers })).json()).sections as { id: string; contentLock: string | null; guidance: string | null; blocks: unknown[] }[];
    const section = (await sections()).find((s) => (!s.contentLock || s.contentLock === "NONE") && s.guidance)!;

    // 본문 초안
    await page.goto(`/projects/${projectId}/documents/${doc}?section=${section.id}`);
    const region = page.getByRole("region", { name: "이 절의 AI 도우미" });
    await expect(region.getByRole("switch")).toHaveCount(2);
    await expect(region.getByRole("button")).toHaveCount(0);
    await region.getByText("AI 본문 초안").click();
    answers.push({ markdown: "주기는 77초로 한다.", used: [] });
    await region.getByRole("button", { name: "본문 초안 만들기" }).click();
    const draft = region.getByLabel(/^AI 초안/);
    await expect(draft).toHaveValue("주기는 〔값〕초로 한다.");
    expect((await sections()).find((s) => s.id === section.id)!.blocks.length).toBe(section.blocks.length); // 아직 저장 전
    await draft.fill("주기는 협의하여 정한다.");
    await region.getByRole("button", { name: "새 텍스트 블록으로 넣기" }).click();
    await expect(page.getByText("초안을 새 텍스트 블록으로 넣었습니다.")).toBeVisible();
    await expect(page.getByText("주기는 협의하여 정한다.").first()).toBeVisible();
    // 켠 상태는 다시 열어도 남는다
    await page.reload();
    await expect(region.getByRole("switch", { name: "AI 본문 초안" })).toBeChecked();
    await expect(region.getByRole("switch", { name: "AI 절 내용 점검" })).not.toBeChecked();

    // 문서 간 모순: 견줄 문장이 없으면 부르지 않고 알려 준다
    await page.goto(`/projects/${projectId}?tab=docs`);
    await page.getByText("AI 문서 간 모순 찾기").click();
    await page.getByRole("button", { name: "모순 찾기", exact: true }).click();
    await expect(page.getByText(/비슷한 문장 0쌍을 견주어 0건/)).toBeVisible();

    // 검토회의 예상 질문
    await page.goto(`/projects/${projectId}?tab=schedule`);
    await page.getByRole("button", { name: /^SRR/ }).click();
    await page.getByText("AI 예상 질문·발표 요약").click();
    answers.push({ summary: ["표적을 탐지한다."], questions: [{ ref: "M1", question: "탐지 기준은 무엇인가?", prepare: "기준 자료" }] });
    await page.getByRole("button", { name: "SRR 예상 질문 만들기" }).click();
    await expect(page.getByRole("list", { name: "AI 예상 질문" })).toContainText("탐지 기준은 무엇인가?");
  } finally {
    fake.close();
    for (const feature of ["section-draft", "consistency", "review-questions"]) await page.request.put("/api/v1/llm-status/features", { headers, data: { feature, enabled: false } });
    await page.request.delete("/api/v1/llm-settings", { headers });
  }
});

test("작성을 돕는 AI(선택): 원문 뽑기·SW 도출·시험 초안·함수 설명·묻기는 고르고 저장해야 남는다", async () => {
  const token = await page.evaluate(() => localStorage.getItem("autodocsgen_token"));
  const headers = { Authorization: `Bearer ${token}` };
  const projectId = (await (await page.request.post("/api/v1/projects", { headers, data: { name: "E2E AI 작성" } })).json()).id as string;
  const base = `/api/v1/projects/${projectId}`;
  const list = async (path: string) => (await (await page.request.get(`${base}/${path}`, { headers })).json()) as Record<string, any>[];
  const answers: unknown[] = [];
  const fake = http.createServer((req, res) => {
    req.resume();
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answers.shift() ?? {}) } }] }));
  });
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
  const features = ["requirement-extract", "requirement-derive", "test-draft", "function-desc", "ask-docs", "caption-draft", "reason-draft", "glossary-draft"];
  try {
    await page.request.put("/api/v1/llm-settings", { headers, data: { baseUrl: `http://127.0.0.1:${(fake.address() as AddressInfo).port}/v1`, model: "fake" } });
    await page.request.post(`${base}/devices`, { headers, data: { id: "HDEV-AIW", name: "작성 서버" } });

    // 원문에서 요구사항 뽑기: 원문과 나란히 보고, 빠진 문장은 직접 고르고, 추가를 눌러야 저장된다
    await page.goto(`/projects/${projectId}/requirements?tab=system`);
    await page.getByText("AI 원문에서 요구사항 뽑기").click();
    await page.getByRole("button", { name: "제안요청서·체계 규격에서 뽑기" }).click();
    const dialog = page.getByRole("dialog", { name: "원문에서 요구사항 뽑기" });
    await dialog.getByLabel("또는 글 붙여넣기").fill("3.1 성능\n표적을 2초 이내에 표시하여야 한다.\n경보를 소리로 알려야 한다.");
    await dialog.getByRole("button", { name: "붙여넣은 글 읽기" }).click();
    await dialog.getByLabel("출처(문서 이름)").fill("제안요청서");
    answers.push({ items: [{ from: "L2", to: "L2", title: "표적 표시", kind: "FUNCTION" }] });
    await dialog.getByRole("button", { name: "요구사항 뽑기", exact: true }).click();
    await expect(dialog.getByLabel("2번째 문장의 요구사항 제목")).toHaveValue("표적 표시");
    await dialog.getByRole("button", { name: "3번째 문장을 요구사항으로" }).click();
    await dialog.getByLabel("3번째 문장의 요구사항 제목").fill("경보 알림");
    expect(await list("requirements")).toHaveLength(0);
    await dialog.getByRole("button", { name: "고른 2건을 체계 요구사항으로 추가" }).click();
    await expect(dialog.getByText("체계 요구사항 2건을 추가했습니다.")).toBeVisible();
    await dialog.getByRole("button", { name: "닫기", exact: true }).last().click();
    const system = (await list("requirements")).find((r) => r.title === "표적 표시")!;
    expect(system).toMatchObject({ description: "표적을 2초 이내에 표시하여야 한다.", source: "제안요청서", sourceRef: "3.1" });

    // SW 요구사항 도출: 고른 것만 추가되고 상위로 이어진다
    await page.getByRole("button", { name: `${system.id} 명세` }).click();
    const spec = page.getByRole("dialog", { name: /요구사항 명세/ });
    await spec.getByText("AI SW 요구사항 도출").click();
    answers.push({ software: "yes", why: "", items: [{ csci: "C1", title: "표적 전송", description: "작성 서버는 표적을 전송하여야 한다.", kind: "FUNCTION", reason: "처리" }, { csci: "C1", title: "안 쓸 것", description: "x", kind: "FUNCTION", reason: "" }] });
    await spec.getByRole("button", { name: "CSCI마다 나누어 보기" }).click();
    await spec.getByRole("button", { name: "SW 요구사항으로 추가" }).first().click();
    await expect(spec.getByText(/추가했습니다: R-/)).toBeVisible();
    await page.keyboard.press("Escape");
    const software = (await list("requirements")).filter((r) => r.deviceId);
    expect(software).toHaveLength(1);
    expect(software[0]).toMatchObject({ title: "표적 전송", parentRequirementIds: [system.id] });

    // 시험 명세 초안: 이미 적은 칸은 두고 빈칸만 채우며, 저장해야 남는다
    const test = await (await page.request.post(`${base}/test-cases`, { headers, data: { category: "SFR", deviceId: "HDEV-AIW", description: "전송 시험", purpose: "사람이 쓴 목적" } })).json();
    await page.request.post("/api/v1/traceability-links", { headers, data: { requirementId: software[0].id, testId: test.id } });
    await page.goto(`/projects/${projectId}/requirements?tab=test`);
    await page.getByRole("button", { name: new RegExp(test.id) }).first().click();
    const testSpec = page.getByRole("dialog", { name: /시험 명세/ });
    await testSpec.getByText("AI 시험 명세 초안").click();
    answers.push({ purpose: "AI 목적", steps: [{ procedure: "표적을 넣는다.", expected: "전송된다." }], preconditions: [], inputs: [], expected: [{ row: "E1", content: "정상 전송" }], criteria: [] });
    await testSpec.getByRole("button", { name: "시험 명세 초안 만들기" }).click();
    await testSpec.getByRole("button", { name: "빈칸에 넣기" }).click();
    await expect(testSpec.getByLabel("개요 및 목적")).toHaveValue("사람이 쓴 목적");
    await expect(testSpec.getByLabel("1단계 시험절차")).toHaveValue("표적을 넣는다.");
    await expect(testSpec.getByLabel("1단계 결과", { exact: true })).toHaveValue("");
    expect((await list("test-cases"))[0].spec.steps).toHaveLength(0);
    await testSpec.getByRole("button", { name: "저장", exact: true }).click();
    await expect(testSpec).toHaveCount(0);
    expect((await list("test-cases"))[0].spec.steps).toHaveLength(1);

    // 함수설명 표: 이름·형식은 코드에서, 설명만 AI. 표에 넣어도 저장해야 남는다
    const csc = await (await page.request.post(`${base}/devices/HDEV-AIW/units`, { headers, data: { level: "CSC", name: "통신 CSC" } })).json();
    await page.request.post(`${base}/devices/HDEV-AIW/units`, { headers, data: { level: "CSU", name: "송신 CSU", parentUnitId: csc.id } });
    await page.request.put(`${base}/documents`, { headers, data: [{ documentTypeCode: "SDD", deviceId: "HDEV-AIW", status: "PLANNED" }] });
    const doc = (await list("documents")).find((d) => d.documentTypeCode === "SDD")!.id as string;
    const sections = (await (await page.request.get(`${base}/documents/${doc}`, { headers })).json()).sections as { id: string; title: string }[];
    await page.goto(`/projects/${projectId}/documents/${doc}?section=${sections.find((s) => s.title === "함수설명")!.id}`);
    await page.getByRole("button", { name: /편집|수정/ }).filter({ hasNotText: "목차" }).last().click();
    const code = page.getByRole("region", { name: "소스 코드에서 채우기" });
    await code.locator("input[type=file]").setInputFiles([{ name: "send.c", mimeType: "text/plain", buffer: Buffer.from("/* 보낸다 */\nint send_track(int id) { return id; }\nvoid stop(void) {}\n") }]);
    await expect(code.getByText("함수 2개, 변수 0개")).toBeVisible();
    await expect(code.getByLabel("send_track() 기능")).toHaveValue("보낸다");
    await code.getByText("AI 함수·변수 설명").click();
    answers.push({ items: [{ ref: "F1", text: "송신을 멈춘다." }] });
    await code.getByRole("button", { name: "빈 설명 1개 쓰기" }).click();
    await expect(code.getByLabel("stop() 기능")).toHaveValue("송신을 멈춘다.");
    await code.getByRole("button", { name: "고른 2개를 표에 넣기" }).click();
    await page.getByRole("button", { name: "표 내용 저장" }).click();
    await expect(page.getByRole("cell", { name: "송신을 멈춘다." }).or(page.locator('input[value="송신을 멈춘다."]')).first()).toBeVisible();

    // 문서에 묻기: 답과 근거, 근거를 누르면 그곳으로 간다
    await page.goto(`/projects/${projectId}`);
    await page.getByRole("button", { name: /찾기/ }).first().click();
    const search = page.getByRole("dialog", { name: "프로젝트에서 찾기" });
    await search.getByText("AI 문서에 묻기").click();
    answers.push({ answer: "2초 이내다.", sources: ["S1"] });
    await search.getByLabel("질문").fill("표적은 몇 초 안에 표시하나?");
    await search.getByRole("button", { name: "묻기", exact: true }).click();
    const answer = search.getByRole("region", { name: "AI 답" });
    await expect(answer).toContainText("2초 이내다.");
    await answer.getByRole("listitem").first().getByRole("button").click();
    await expect(search).toHaveCount(0);
  } finally {
    fake.close();
    for (const feature of features) await page.request.put("/api/v1/llm-status/features", { headers, data: { feature, enabled: false } });
    await page.request.delete("/api/v1/llm-settings", { headers });
  }
});

test("LLM 설정: 주소·키를 넣어 모델을 고르고 연결을 시험해 저장하며, 다른 컴퓨터의 주소는 전송 확인이 필요하다", async () => {
  // 가짜 OpenAI 호환 서버(이 시험 프로세스)
  const keys: (string | undefined)[] = [];
  const fake = http.createServer((req, res) => {
    keys.push(req.headers.authorization);
    req.resume();
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(req.url === "/v1/models" ? { data: [{ id: "lab-large" }, { id: "lab-small" }] } : { choices: [{ message: { content: '{"answer":"확인"}' } }] }));
  });
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
  try {
    await page.goto("/admin/llm");
    await expect(page).toHaveTitle(/LLM 설정/);
    await expect(page.getByText("아직 설정하지 않아 기본값인 로컬 Ollama를 씁니다")).toBeVisible();
    const save = page.getByRole("button", { name: "저장", exact: true });
    const url = page.getByLabel("서버 주소(URL)");

    await url.fill("https://llm.example/v1");
    await page.getByLabel("모델", { exact: false }).first().fill("x");
    await expect(page.getByText("이 컴퓨터가 아닌 주소입니다")).toBeVisible();
    await expect(save).toBeDisabled();
    await page.getByLabel("내용이 이 서버로 전송되는 것을 확인했습니다.").check();
    await expect(save).toBeEnabled();

    await url.fill(`http://127.0.0.1:${(fake.address() as AddressInfo).port}/v1`);
    await expect(page.getByText("이 컴퓨터가 아닌 주소입니다")).toHaveCount(0);
    await page.getByLabel("API 키").fill("e2e-key");
    await page.getByRole("button", { name: "모델 목록 불러오기" }).click();
    await page.getByLabel("불러온 모델").selectOption("lab-large");
    await page.getByRole("button", { name: "연결 시험" }).click();
    await expect(page.getByRole("status").filter({ hasText: "연결했습니다" })).toBeVisible();
    expect(keys.every((k) => k === "Bearer e2e-key")).toBe(true);
    await save.click();
    await expect(page.getByText("저장했습니다.")).toBeVisible();

    // 저장된 키는 화면으로 돌아오지 않는다
    await page.reload();
    await expect(page.getByText("지금 쓰는 LLM: lab-large")).toBeVisible();
    await expect(page.getByLabel("API 키")).toHaveValue("");
    await expect(page.getByText("저장된 키가 있습니다.")).toBeVisible();

    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "기본값으로 되돌리기" }).click();
    await expect(page.getByText("기본값으로 되돌렸습니다.")).toBeVisible();
  } finally {
    fake.close();
  }
});

test("사용자 관리: 관리자가 계정을 추가·초기화·비활성화하고, 일반 사용자는 관리 메뉴가 없으며 비밀번호를 바꿀 수 있다", async () => {
  await page.goto("/");
  // 관리자 전용 "관리" 메뉴: 열림 상태를 알리고, Esc로 닫히며, 하위에 사용자 관리·감사 로그·LLM 설정이 있다.
  const adminMenu = page.getByRole("button", { name: "관리", exact: true });
  await expect(adminMenu).toHaveAttribute("aria-expanded", "false");
  await adminMenu.click();
  await expect(adminMenu).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("list", { name: "관리 메뉴" }).getByRole("link")).toHaveText(["사용자 관리", "감사 로그", "LLM 설정"]);
  await page.keyboard.press("Escape");
  await expect(adminMenu).toHaveAttribute("aria-expanded", "false");
  await adminMenu.click();
  await page.getByRole("link", { name: "사용자 관리" }).click();
  await expect(page.getByRole("heading", { name: "사용자 관리" })).toBeVisible();
  await expect(adminMenu).toHaveAttribute("aria-current", "page");
  // 자기 줄에는 비밀번호 초기화 대신 "내 정보 수정"(초기화하면 로그인이 끊겨 임시 비밀번호를 잃는다)
  const selfRow = page.locator("main tbody tr", { has: page.getByRole("button", { name: "내 정보 수정" }) });
  await expect(selfRow).toHaveCount(1);
  await expect(selfRow.getByRole("button", { name: /비밀번호 초기화/ })).toHaveCount(0);
  await selfRow.getByRole("button", { name: "내 정보 수정" }).click();
  const selfDialog = page.getByRole("dialog", { name: "내 정보 수정" });
  await expect(selfDialog.getByLabel("이름")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(selfDialog).toHaveCount(0);

  // 추가
  const email = `e2e-user-${Date.now()}@example.com`;
  await page.getByLabel("새 사용자 이름").fill("이투이 사용자");
  await page.getByLabel("새 사용자 이메일").fill(email);
  await page.getByLabel("새 사용자 초기 비밀번호").fill("short");
  await expect(page.getByText("비밀번호는 8자 이상이어야 합니다.")).toBeVisible();
  await expect(page.getByRole("button", { name: "+ 추가" })).toBeDisabled();
  await page.getByLabel("새 사용자 초기 비밀번호").fill("first-pass-1234");
  await page.getByLabel("새 사용자 소속").fill("(주)이투이전자");
  await page.getByLabel("새 사용자 부서").fill("체계개발팀");
  await page.getByLabel("새 사용자 직책/직급").fill("책임연구원");
  await page.getByRole("button", { name: "+ 추가" }).click();
  const row = page.getByRole("row", { name: new RegExp(email) });
  await expect(row).toContainText("사용 중");
  await expect(row).toContainText("(주)이투이전자 · 체계개발팀 · 책임연구원"); // 서명란에 쓰는 프로필

  // 이름 수정 + 비밀번호 초기화(임시 비밀번호는 한 번만 보인다)
  await page.getByRole("button", { name: `${email} 수정` }).click();
  await page.getByLabel(`${email} 이름 수정`).fill("이름을 고침");
  await row.getByRole("button", { name: "저장", exact: true }).click();
  await expect(row).toContainText("이름을 고침");
  await page.getByRole("button", { name: `${email} 비밀번호 초기화` }).click();
  const resetDialog = page.getByRole("dialog", { name: "비밀번호 초기화" });
  await resetDialog.getByLabel("임시 비밀번호").fill("short");
  await resetDialog.getByRole("button", { name: "초기화", exact: true }).click();
  await expect(resetDialog.getByText("8자 이상 입력하거나 비워 두세요.")).toBeVisible();
  await resetDialog.getByLabel("임시 비밀번호").fill(""); // 비우면 서버가 만든다
  await resetDialog.getByRole("button", { name: "초기화", exact: true }).click();
  await expect(resetDialog).toHaveCount(0);
  const notice = page.locator(".banner-info", { hasText: "임시 비밀번호:" });
  await expect(notice).toBeVisible();
  const temp = (await notice.innerText()).match(/임시 비밀번호:\s*(\S+)/)![1];

  // 일반 사용자로 로그인: 관리 메뉴 없음, 변경 필요 표시, 관리 주소 직접 접근 불가, 비밀번호 변경
  const other = await page.context().browser()!.newContext();
  const p2 = await other.newPage();
  await p2.goto("/login");
  await p2.getByLabel("이메일").fill(email);
  await p2.getByLabel("비밀번호").fill(temp);
  await p2.getByRole("button", { name: "로그인", exact: true }).click();
  await expect(p2.getByRole("heading", { name: "프로젝트", exact: true })).toBeVisible();
  await expect(p2.getByRole("link", { name: "사용자 관리" })).toHaveCount(0);
  await expect(p2.getByRole("button", { name: "관리", exact: true })).toHaveCount(0);
  await p2.goto("/admin/users");
  await expect(p2.getByRole("heading", { name: "프로젝트", exact: true })).toBeVisible(); // 목록으로 돌려보냄
  // 헤더(KRDS 나의 메뉴)에는 이메일이 아니라 사용자 이름이 보이고, 이메일은 마우스를 올리면(title) 나온다.
  // 비밀번호를 바꿔야 하면 버튼 이름에 알린다. 펼치면 이름·이메일, "내 정보 수정", "로그아웃".
  const header = p2.locator("header");
  const myMenu = header.getByRole("button", { name: /내 정보 메뉴/ });
  await expect(myMenu).toContainText("이름을 고침");
  await expect(myMenu).toHaveAttribute("title", email);
  await expect(myMenu).toHaveAccessibleName(/비밀번호 변경 필요/);
  await expect(header).not.toContainText(email);
  await myMenu.click();
  await expect(myMenu).toHaveAttribute("aria-expanded", "true");
  await expect(header.getByText(email)).toBeVisible();
  await header.getByRole("button", { name: /^내 정보 수정/ }).click();
  // 내 정보(프로필)를 본인이 고친다
  await expect(p2.getByLabel("소속")).toHaveValue("(주)이투이전자");
  await p2.getByLabel("직책/직급").fill("수석연구원");
  await p2.getByRole("button", { name: "내 정보 저장" }).click();
  await expect(p2.getByText("내 정보를 저장했습니다.")).toBeVisible();
  await p2.getByLabel(/^현재 비밀번호/).fill(temp);
  await p2.getByLabel(/^새 비밀번호( 필수)?$/).fill("brand-new-pass-1");
  await p2.getByLabel(/^새 비밀번호 확인/).fill("brand-new-pass-1");
  await p2.getByRole("button", { name: "비밀번호 변경", exact: true }).click();
  await expect(p2.getByText("비밀번호를 바꿨습니다.")).toBeVisible();

  // 비활성화하면 이미 로그인한 화면도 끊긴다
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: `${email} 비활성화` }).click();
  await expect(row).toContainText("비활성");
  await p2.goto("/");
  await expect(p2).toHaveURL(/\/login/);
  await other.close();
});

test("한글 문서 가져오기: 내보낸 CSCI별 SDD(HWPX)에서 CSC/CSU를 읽어 미리보기 후 다른 CSCI에 반영한다(rhwp 설치 시)", async () => {
  await page.goto("/");
  const token = await page.evaluate(() => localStorage.getItem("autodocsgen_token"));
  const projects = (await (await page.request.get("/api/v1/projects", { headers: { authorization: `Bearer ${token}` } })).json()) as { id: string; name: string }[];
  const projectId = projects.find((p) => p.name.startsWith(PROJECT_NAME))!.id;
  const headers = { authorization: `Bearer ${token}` };
  const status = (await (await page.request.get(`/api/v1/projects/${projectId}/hwp-import/status`, { headers })).json()) as { available: boolean };
  test.skip(!status.available, "rhwp 도구가 설치되어 있지 않습니다(server/scripts/install_rhwp.sh).");

  const mk = async (path: string, data: object) => (await (await page.request.post(`/api/v1${path}`, { headers, data })).json()) as { id: string };
  const src = await mk(`/projects/${projectId}/devices`, { id: "HWPSRC-E2E", name: "한글원본 CSCI" });
  const csc = await mk(`/projects/${projectId}/devices/${src.id}/units`, { level: "CSC", name: "한글가져오기 CSC" });
  await mk(`/projects/${projectId}/devices/${src.id}/units`, { level: "CSU", name: "한글가져오기 CSU", parentUnitId: csc.id });
  await mk(`/projects/${projectId}/devices`, { id: "HWPDST-E2E", name: "한글대상 CSCI" });
  await mk(`/projects/${projectId}/documents/instances`, { documentTypeCode: "SDD", deviceId: src.id });
  const docs = (await (await page.request.get(`/api/v1/projects/${projectId}/documents`, { headers })).json()) as { id: string; documentTypeCode: string; deviceId: string | null }[];
  const sdd = docs.find((d) => d.documentTypeCode === "SDD" && d.deviceId === src.id)!;
  const hwpx = await (await page.request.get(`/api/v1/documents/${sdd.id}/hwpx`, { headers })).body();

  await page.goto(`/projects/${projectId}?tab=config`);
  const card = page.locator("#card-hwp-import");
  await card.getByLabel("CSC/CSU를 넣을 CSCI").selectOption("HWPDST-E2E");
  await card.locator("input[type=file]").setInputFiles({ name: "sdd.hwpx", mimeType: "application/octet-stream", buffer: hwpx });
  await expect(card.getByRole("row", { name: /CSC.*한글가져오기 CSC.*추가/ })).toBeVisible();
  await expect(card.getByRole("row", { name: /CSU.*한글가져오기 CSU.*추가/ })).toBeVisible();
  await card.getByRole("button", { name: /^반영/ }).click();
  // 미리보기 요약("구성 2건 … 찾았습니다")이 아니라 반영이 끝난 뒤의 결과 문구를 기다린다(요약만 보고 넘어가면 반영 전에 조회한다).
  await expect(card.getByText(/구성 2건.*추가했습니다/)).toBeVisible();
  const units = (await (await page.request.get(`/api/v1/projects/${projectId}/devices/HWPDST-E2E/units`, { headers })).json()) as { name: string }[];
  expect(units.map((u) => u.name).sort()).toEqual(["한글가져오기 CSC", "한글가져오기 CSU"]);
});

test("접근 통제: 참여자만 프로젝트를 보고, 검토자는 읽기 전용이며, 소유자가 참여자를 관리하고, 감사 로그에 남는다", async () => {
  const token = await page.evaluate(() => localStorage.getItem("autodocsgen_token"));
  const headers = { authorization: `Bearer ${token}` };
  const projects = (await (await page.request.get("/api/v1/projects", { headers })).json()) as { id: string; name: string }[];
  const project = projects.find((p) => p.name.startsWith(PROJECT_NAME))!;
  const email = `e2e-reviewer-${Date.now()}@example.com`;
  const created = await (await page.request.post("/api/v1/users", { headers, data: { name: "이투이 검토자", email, role: "REVIEWER", password: "reviewer-pass-1", affiliation: "방위사업청", department: "사업관리팀", jobTitle: "사무관" } })).json();

  // 참여자가 아니면 프로젝트 목록에 없고 직접 주소로 들어가도 볼 수 없다.
  const other = await page.context().browser()!.newContext();
  const p2 = await other.newPage();
  await p2.goto("/login");
  await p2.getByLabel("이메일").fill(email);
  await p2.getByLabel("비밀번호").fill("reviewer-pass-1");
  await p2.getByRole("button", { name: "로그인", exact: true }).click();
  await expect(p2.getByRole("heading", { name: "프로젝트", exact: true })).toBeVisible();
  await expect(p2.getByText("참여 중인 프로젝트가 없습니다")).toBeVisible();
  await expect(p2.getByRole("link", { name: "+ 새 프로젝트" })).toHaveCount(0); // 검토자는 프로젝트를 만들 수 없다

  // 관리자(소유자)가 화면에서 참여자로 추가한다.
  await page.goto(`/projects/${project.id}?tab=settings`);
  await page.getByRole("button", { name: "프로젝트 참여자 편집" }).click();
  await page.getByLabel("추가할 사용자", { exact: true }).selectOption(created.id);
  await page.locator(".card", { has: page.getByRole("heading", { name: "프로젝트 참여자" }) }).getByRole("button", { name: "+ 추가", exact: true }).click();
  await expect(page.getByRole("row", { name: new RegExp(email) })).toBeVisible();

  // 참여자가 되면 보이지만 읽기 전용이다.
  await p2.reload();
  await p2.getByRole("link", { name: new RegExp(PROJECT_NAME) }).first().click();
  await expect(p2.getByText("읽기 전용입니다")).toBeVisible();
  await openTab(p2, "개요");
  await expect(p2.getByRole("button", { name: "프로젝트 정보 편집" })).toBeDisabled();
  await openTab(p2, "설정");
  await expect(p2.getByRole("button", { name: "프로젝트 삭제" })).toBeDisabled();
  await expect(p2.getByLabel("추가할 사용자", { exact: true })).toHaveCount(0); // 참여자 관리는 소유자만
  // 도식 내려받기는 읽기 권한만으로 쓸 수 있다.
  await openTab(p2, "도식");
  await expect(p2.getByRole("button", { name: /한 번에 내려받기\(zip\)/ })).toBeEnabled();
  await openTab(p2, "문서");

  // 편집기: 읽기 전용 안내, 블록 추가·절 관리 없음
  await p2.getByRole("row", { name: /SDD/ }).first().getByRole("link", { name: "편집기 열기" }).click();
  await expect(p2.getByText("읽기 전용입니다")).toBeVisible();
  await p2.locator(".section-tree-item", { hasText: /^2\.1 / }).click();
  await expect(p2.getByRole("button", { name: "+ 텍스트" })).toBeDisabled();
  await expect(p2.getByRole("button", { name: /목차에 절 추가/ })).toHaveCount(0);
  await p2.locator(".section-tree-item", { hasText: /^3\.2 / }).click();
  await expect(p2.getByRole("button", { name: "DIAGRAM 블록 편집" }).first()).toBeDisabled();
  await expect(p2.getByRole("button", { name: '도식 "E2E 시퀀스" PNG로 내려받기' })).toBeEnabled();
  await other.close();

  // 서명자 입력: 참여자를 고르면 소속·부서·직책/직급·이름이 채워진다
  await page.goto(`/projects/${project.id}?tab=docs`);
  await page.getByRole("row", { name: /SDD/ }).first().getByRole("link", { name: "편집기 열기" }).click();
  await page.getByRole("button", { name: "작성자 · 검토자 · 승인자 관리" }).click();
  await page.getByLabel("검토자 참여자에서 불러오기").selectOption({ label: "이투이 검토자 사무관 (방위사업청)" });
  const reviewerColumn = page.locator(".signer-column").filter({ has: page.getByRole("heading", { name: "검토자", exact: true }) });
  await expect(reviewerColumn.getByPlaceholder("소속")).toHaveValue("방위사업청");
  await expect(reviewerColumn.getByPlaceholder("부서")).toHaveValue("사업관리팀");
  await expect(reviewerColumn.getByPlaceholder("직책/직급")).toHaveValue("사무관");
  await expect(reviewerColumn.getByPlaceholder("성명")).toHaveValue("이투이 검토자");
  await page.locator(".modal-panel").getByRole("button", { name: "닫기" }).click();

  // 감사 로그
  await page.goto("/");
  await page.getByRole("button", { name: "관리", exact: true }).click();
  await page.getByRole("link", { name: "감사 로그" }).click();
  await expect(page.getByRole("heading", { name: "감사 로그" })).toBeVisible();
  await expect(page.getByRole("row", { name: /참여자 추가/ }).first()).toBeVisible();
  await page.getByLabel("동작 종류").selectOption("MEMBER_ADDED");
  await page.getByRole("button", { name: "조회" }).click();
  await expect(page.getByRole("row", { name: /로그인/ })).toHaveCount(0);
  await expect(page.getByRole("row", { name: /참여자 추가/ }).first()).toBeVisible();
});

test("탑재 SW 목록: 디바이스 정보와 외부 라이브러리·산출 파일을 화면에서 적으면 SPS 표가 만들어지고, 별첨1-17 엑셀을 받는다", async () => {
  // 준비(API): SPS를 고르고 디바이스 둘
  await page.goto("/");
  const token = await page.evaluate(() => localStorage.getItem("autodocsgen_token"));
  const headers = { authorization: `Bearer ${token}` };
  const call = async (method: "post" | "put", path: string, data: unknown) => (await page.request[method](`/api/v1${path}`, { headers, data })).json();
  const project = (await call("post", "/projects", { name: "E2E 탑재SW 사업" })) as { id: string };
  await call("put", `/projects/${project.id}/documents`, [{ documentTypeCode: "SPS", status: "PLANNED" }]);
  const devA = `E2E-SRV-${Date.now()}`;
  const devB = `E2E-CON-${Date.now()}`;
  await call("post", `/projects/${project.id}/devices`, { id: devA, name: "E2E 운용 서버" });
  await call("post", `/projects/${project.id}/devices`, { id: devB, name: "E2E 운용 콘솔" });

  await page.goto(`/projects/${project.id}?tab=config`);
  const card = page.locator("section", { has: page.getByRole("heading", { name: "탑재 SW 목록" }) });
  await expect(card).toBeVisible();

  // 디바이스 정보(용도·도면번호·부품번호)
  await card.getByLabel("E2E 운용 서버 용도").fill("표적 처리");
  await card.getByLabel("E2E 운용 서버 도면번호").fill("D-100");
  await card.getByRole("button", { name: "디바이스 정보 저장" }).click();
  await expect(card.getByRole("status").filter({ hasText: "디바이스 1개의 정보를 저장했습니다." })).toBeVisible();

  // 외부 라이브러리 하나를 두 디바이스에 적용
  await card.getByRole("button", { name: "+ 외부 라이브러리" }).click();
  const libDialog = page.getByRole("dialog", { name: "외부 라이브러리 추가" });
  await libDialog.getByLabel("소프트웨어명 (필수)").fill("E2E RTOS");
  await libDialog.getByLabel("버전", { exact: true }).fill("7.1");
  await libDialog.getByLabel("외산구분").selectOption("FOREIGN");
  await libDialog.getByRole("checkbox", { name: /E2E 운용 서버/ }).check();
  await libDialog.getByRole("checkbox", { name: /E2E 운용 콘솔/ }).check();
  await libDialog.getByRole("button", { name: "저장" }).click();
  const libRow = card.getByRole("row", { name: /E2E RTOS/ });
  await expect(libRow).toContainText("lib-001");
  await expect(libRow).toContainText(devA);
  await expect(libRow).toContainText(devB);

  // 산출 파일 한 줄(실행 파일)
  await card.getByLabel("디바이스", { exact: true }).selectOption(devA);
  await card.getByRole("button", { name: "+ 파일" }).click();
  const fileDialog = page.getByRole("dialog", { name: "파일 추가" });
  await fileDialog.getByLabel("파일명 (필수)").fill("e2e_app.exe");
  await fileDialog.getByLabel("크기(Byte)").fill("12x");
  await expect(fileDialog.getByRole("button", { name: "저장" })).toBeDisabled();
  await fileDialog.getByLabel("크기(Byte)").fill("2048");
  await fileDialog.getByRole("button", { name: "저장" }).click();
  await expect(card.getByRole("row", { name: /e2e_app\.exe/ })).toContainText("2,048");
  // 파일 저장(그 뒤 표 갱신)이 끝난 뒤 문서로 간다: 목록이 다시 읽혀 행이 보이면 끝난 것이다.

  // 별첨1-17 엑셀
  const [xlsx] = await Promise.all([page.waitForEvent("download"), card.getByRole("button", { name: /체계 탑재 SW 목록\(별첨1-17\) 엑셀/ }).click()]);
  expect(xlsx.suggestedFilename()).toMatch(/\.xlsx$/);

  // SPS 2장·2.1에 자동 생성 표
  const docs = (await (await page.request.get(`/api/v1/projects/${project.id}/documents`, { headers })).json()) as { id: string; documentTypeCode: string }[];
  await page.goto(`/projects/${project.id}/documents/${docs.find((d) => d.documentTypeCode === "SPS")!.id}`);
  await page.locator(".section-tree-item", { hasText: /^2 / }).first().click();
  await expect(page.getByRole("cell", { name: "표적 처리" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "E2E RTOS" })).toBeVisible();
  await page.locator(".section-tree-item", { hasText: /^2\.1 / }).click();
  await expect(page.getByRole("cell", { name: "e2e_app.exe" })).toBeVisible();
});

test("로그아웃하면 로그인 화면으로 돌아가고, 보호된 화면은 접근할 수 없다", async () => {
  // 로그아웃은 헤더의 나의 메뉴(KRDS my 드롭다운) 아래쪽에 있다. Esc로 닫힌다.
  const myMenu = page.locator("header").getByRole("button", { name: /내 정보 메뉴/ });
  await myMenu.click();
  await page.keyboard.press("Escape");
  await expect(myMenu).toHaveAttribute("aria-expanded", "false");
  await expect(myMenu).toBeFocused();
  await myMenu.click();
  await page.getByRole("button", { name: "로그아웃" }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login/);
});
