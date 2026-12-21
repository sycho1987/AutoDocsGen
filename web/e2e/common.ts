import { expect, type Page, test } from "@playwright/test";

// e2e 파일들이 함께 쓰는 것. 파일은 이름 순서로 하나씩 돌고(workers 1), 같은 서버·DB를 이어 쓴다.

/** 01-start가 만들고 뒤 파일들이 이어 쓰는 프로젝트(정보 수정 시험이 이름 뒤에 글을 붙일 수 있어 앞부분으로 찾는다) */
export const PROJECT_NAME = "E2E 체계";

// 프로젝트 홈은 탭(개요·문서·구성·요구사항·도식·일정·설정)으로 나뉜다. 탭 이름은 요약 배지가 붙어 있어 앞부분으로 찾는다.
export const openTab = (p: Page, name: string) => p.getByRole("tab", { name: new RegExp(`^${name}`) }).click();

export const devCard = (p: Page) => p.locator(".card", { has: p.getByRole("heading", { name: "CSCI/장비 목록" }) }).last();

export async function login(p: Page, email = "dev@autodocsgen.local", password = "dev1234") {
  await p.goto("/login");
  await p.getByLabel("이메일").fill(email);
  await p.getByLabel("비밀번호").fill(password);
  await p.getByRole("button", { name: "로그인", exact: true }).click();
  await expect(p.getByRole("heading", { name: "프로젝트", exact: true })).toBeVisible();
}

/** 프로젝트 목록에서 공통 시험 프로젝트를 연다(카드 링크 이름은 진도 숫자로 시작한다) */
export async function openProject(p: Page) {
  await p.goto("/");
  await p.getByRole("link", { name: new RegExp(PROJECT_NAME) }).first().click();
  await expect(p.getByRole("heading", { name: new RegExp(`^${PROJECT_NAME}`) })).toBeVisible();
}

/**
 * 파일 하나가 처음부터 끝까지 쓰는 페이지(시험들이 화면 상태를 이어 쓴다). beforeAll에서 열고(기본은 로그인까지) afterAll에서 닫는다.
 * 모듈을 읽을 때는 아직 페이지가 없으므로, 열린 페이지로 넘겨 주는 대리 객체를 돌려준다.
 */
export function sharedPage({ login: doLogin = true }: { login?: boolean } = {}): Page {
  let real: Page | undefined;
  test.beforeAll(async ({ browser }) => {
    // axe(AxeBuilder)는 browser.newContext()로 연 페이지를 요구한다.
    real = await (await browser.newContext()).newPage();
    if (doLogin) await login(real);
  });
  test.afterAll(async () => {
    await real?.context().close();
  });
  return new Proxy({} as Page, {
    get(_target, key) {
      if (!real) throw new Error("페이지가 아직 열리지 않았습니다(시험 안에서만 쓴다).");
      const v = Reflect.get(real, key, real) as unknown;
      return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(real) : v;
    },
  });
}
