import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { openProject, openTab, sharedPage } from "./common";

// e2e 06-a11y: 주요 화면을 axe(WCAG 2.1 A·AA 규칙)로 검사한다. KRDS 접근성 규칙(docs/design/krds-compliance.md)을 자동으로 확인하는 보조 수단이다.
// 앞 파일들이 만든 프로젝트·문서를 쓴다.
test.describe.configure({ mode: "serial" });

const page = sharedPage();

async function expectNoViolations(p: Page, where: string) {
  // 버튼 색이 바뀌는 중(예: 비활성 → 활성)에 재면 대비가 낮게 나오므로 끝나기를 기다린다.
  await p.waitForFunction(() => document.getAnimations().every((a) => !(a instanceof CSSTransition) || a.playState === "finished"));
  const result = await new AxeBuilder({ page: p }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const found = result.violations.map((v) => `${v.id}(${v.impact}): ${v.help} — ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(", ")}`);
  expect(found, `${where}의 접근성 위반`).toEqual([]);
}

test("접근성(axe): 로그인·프로젝트 목록·새 프로젝트", async ({ browser }) => {
  const ctx = await browser.newContext();
  const anon = await ctx.newPage();
  await anon.goto("/login");
  await expect(anon.getByLabel("이메일")).toBeVisible();
  await expectNoViolations(anon, "로그인");
  await ctx.close();

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "프로젝트", exact: true })).toBeVisible();
  await expectNoViolations(page, "프로젝트 목록");
  await page.getByRole("link", { name: "+ 새 프로젝트" }).click();
  await expect(page.getByLabel("사업명")).toBeVisible();
  await expectNoViolations(page, "새 프로젝트");
});

test("접근성(axe): 프로젝트 홈의 탭마다", async () => {
  await openProject(page);
  for (const tab of ["개요", "일정", "문서", "구성·요구사항", "도식", "설정"]) {
    await openTab(page, tab);
    await expect(page.getByRole("tab", { name: new RegExp(`^${tab}`) })).toHaveAttribute("aria-selected", "true");
    await page.waitForLoadState("networkidle");
    await expectNoViolations(page, `프로젝트 홈 ${tab} 탭`);
  }
});

test("접근성(axe): 문서 편집기·요구사항", async () => {
  await openProject(page);
  await openTab(page, "문서");
  await page.getByRole("row", { name: /^SDD / }).getByRole("link", { name: "편집기 열기" }).first().click();
  await expect(page.getByRole("heading", { name: /SDD 문서 편집기/ })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expectNoViolations(page, "문서 편집기");
  await page.locator(".section-tree-item", { hasText: /^2\.1 / }).click();
  await page.getByRole("button", { name: "TEXT 블록 이전 내용" }).first().click();
  await expect(page.getByRole("dialog", { name: "이전 내용" }).getByRole("button", { name: "이 내용으로 되돌리기" })).toBeEnabled();
  await expectNoViolations(page, "이전 내용 창");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "미리보기 · 내보내기" }).click();
  await page.getByRole("button", { name: "일반보고서(HWPX) 내보내기" }).click();
  await expect(page.getByRole("dialog", { name: "일반보고서로 내보내기" }).getByText(/확인할 곳 \d+곳/)).toBeVisible();
  await expectNoViolations(page, "일반보고서 창");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  await openProject(page);
  await openTab(page, "구성·요구사항");
  await page.getByRole("link", { name: "요구사항 열기" }).click();
  await expect(page.getByRole("heading", { name: "요구사항", level: 1 })).toBeVisible();
  for (const tab of ["overview", "system", "software", "design", "test", "trace"]) {
    await page.goto(`${page.url().split("?")[0]}?tab=${tab}`);
    await page.waitForLoadState("networkidle");
    await expectNoViolations(page, `요구사항 ${tab} 탭`);
  }
});
