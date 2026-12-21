import { expect, test } from "@playwright/test";
import { PROJECT_NAME, openTab, sharedPage } from "./common";

// e2e 01-start: 처음 사용: 로그인·도움말·프로젝트 만들기·정보·일정·산출물 선택·적용 규정.
// 파일은 이름 순서로 하나씩 돌고(workers 1), 같은 서버·DB를 이어 쓴다(앞 파일이 만든 "E2E 체계" 프로젝트를 쓴다).
test.describe.configure({ mode: "serial" });

// 로그인 화면부터 시작한다(로그인하지 않은 페이지).
const page = sharedPage({ login: false });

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
