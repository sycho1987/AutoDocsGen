import http from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { devCard, openProject, openTab, sharedPage } from "./common";

// e2e 03-requirements: 요구사항·구성: 추적·단계 탭·AI 검토·장비·CSCI.
// 파일은 이름 순서로 하나씩 돌고(workers 1), 같은 서버·DB를 이어 쓴다(앞 파일이 만든 "E2E 체계" 프로젝트를 쓴다).
test.describe.configure({ mode: "serial" });

const page = sharedPage();

test("요구사항·설계·시험을 등록해 연결하면 추적표에 '연결됨'으로 나온다", async () => {
  await openProject(page);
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
