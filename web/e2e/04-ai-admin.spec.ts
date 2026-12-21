import http from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { PROJECT_NAME, sharedPage } from "./common";

// e2e 04-ai-admin: AI 도우미·LLM 설정·사용자 관리·한글 가져오기.
// 파일은 이름 순서로 하나씩 돌고(workers 1), 같은 서버·DB를 이어 쓴다(앞 파일이 만든 "E2E 체계" 프로젝트를 쓴다).
test.describe.configure({ mode: "serial" });

const page = sharedPage();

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
