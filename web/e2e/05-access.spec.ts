import { expect, test } from "@playwright/test";
import { PROJECT_NAME, openTab, sharedPage } from "./common";

// e2e 05-access: 접근 통제·탑재 SW·로그아웃.
// 파일은 이름 순서로 하나씩 돌고(workers 1), 같은 서버·DB를 이어 쓴다(앞 파일이 만든 "E2E 체계" 프로젝트를 쓴다).
test.describe.configure({ mode: "serial" });

const page = sharedPage();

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
  await expect(p2.getByRole("button", { name: 'PNG 내려받기: 도식 "E2E 시퀀스"' })).toBeEnabled();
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
