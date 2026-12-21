# main 개선 작업 지시문 (기준: main `6d10bb1`, 0.15.4)

> 진행 상태: 작업 1~3·4-1·4-3 완료(0.15.5~0.15.6), 4-2 보류, 작업 5와 남은 일은 0.16에서 진행. 결과는 `status/history.md` 2026-12-21.

> 맥북의 Claude Code에서 `main` 브랜치에 반영할 작업이다.
> 이 파일을 통째로 붙여 넣고 "작업 1부터 진행해 줘"처럼 한 묶음씩 맡긴다.
> 항목 번호(A-1~A-12)는 2026-12-20 검토에서 지적한 번호다.

## 검토 판단 (2026-12-21, 코드와 대조)

- 지적의 사실관계는 확인했다(포터블 표현, 운영 의존성 11건·높음 4, `/health`, 서버 lint·CI 없음, 세 인덱스 없음, 반영 실패 `console.warn`, 시스템 글꼴, Mermaid 정적 import).
  "외래 키 63개 중 35개"는 아직 세어 보지 않았다.
- 진행 순서: 작업 1 → 작업 3 → 작업 2(e2e 제외) → 4-3 → 4-1(범위 질문 후). 4-2는 보류.
- 수용: 1-1·1-2·1-3, 2-1, 3, 4-3.
- 고쳐서 수용:
  - 1-1: `docs/plans/windows-standalone.md`는 `docs/README.md`가 "현재 상태와 남은 일"로 소개하는 문서라 기록으로 둘 수 없다. 설치판 기준으로 고치거나 지난 내용을 history로 옮긴다(`docs/README.md:62` 설명도).
  - 2-2: 저장소가 비공개라 Actions 시간이 계정 한도에서 빠진다. PR·main 푸시에는 타입·lint·KRDS·서버 시험까지만, e2e는 `workflow_dispatch`(손으로)나 주 1회로 돌린다. CI에는 `reference/`가 없어 일부 시험이 건너뛰어진다는 것을 문서에 적는다.
  - 3: `schemaParity.test.ts:41`이 이미 두 스키마의 인덱스 이름을 비교하므로 그 확인은 필요 없다. 나머지 외래 키는 쓰이는 것만, 목록은 짧게.
  - 4-1: 실패 기록은 메모리에만 둔다(서버 하나, 다시 반영하면 되는 성격). 다시 반영 버튼은 문서 탭.
- 보류: 4-2 PDF 글꼴 내장. 실제 운영(Windows·한컴 글꼴 PC)에는 글꼴이 있고, CI는 `fonts-noto-cjk` 설치로 충분하다. 내장하면 저장소·설치판이 커지고 2,350자 서브셋은 그 밖의 글자가 다른 서체로 섞인다. Linux 서버 운영이 정해지면 다시 본다.
- 빠진 것(progress.md 남은 일로 관리):
  - 한글에서만 확인되는 것: 표·그림 목록, 꼬리말 쪽번호 위치, 표 칸 글자 잘림.
  - 이미 만든 문서의 옛 시험 구성도 캡션을 다시 만들지 — 처리함(다음 자료 반영 때 고침).
  - 일괄 내려받기 한도 결정 — 모두 내려받기(zip, 한도 1회)로 처리함. 간헐적 도식 500 — 원인을 찾아 고침(쉬는 브라우저 닫기와 새 렌더링이 겹침). 1.0 전 사용자 확인 — 남음.

## 공통 규칙 (모든 작업에 적용)

- `CLAUDE.md`의 작업 방식을 따른다: 기능 하나는 커밋 하나, 큰 기능은 계획 모드에서 범위를 질문으로 정한 뒤 구현한다.
- 각 작업이 끝나면 `./verify.sh`(화면을 건드리지 않았으면 `--quick`)를 돌리고, 실패는 숨기지 않고 그대로 보고한다.
- 끝나면 `/docs-sync`로 문서를 맞추고, `docs/status/history.md`에 날짜별로 적고, `docs/status/progress.md`에는 지금 상태만 남긴다.
- 버전: 작업 1만 끝나면 0.15.5(수), 작업 2~4까지 끝나면 0.16.0(부). 맞출 파일은 `docs/status/release-notes.md` 머리를 본다.
- `windows` 브랜치와 `.github/workflows/windows-installer.yml`은 건드리지 않는다(Windows 쪽 반영은 따로 한다).
- 커밋·푸시는 내가 요청할 때만 한다.

---

## 작업 1. 바로 끝나는 정리 (0.15.5)

### 1-1. 오래된 표현 고치기 (A-12)
- 지금 Windows판은 "포터블 데모"가 아니라 설치판(Inno Setup 설치 파일, GitHub Release 배포)이다.
- 고칠 곳: `CLAUDE.md:25`("SQLite는 Windows 포터블 데모용" → "Windows 설치판용"), `docs/status/progress.md:72`("Windows 포터블 데모" → "Windows 설치판"), 그 밖에 `git grep -n 포터블 -- '*.md'`로 찾은 README.md·docs/README.md·docs/manual/manual.md·docs/sharing/claude-code-workflow.md.
- `docs/status/history.md`와 `docs/plans/windows-standalone.md`(지난 계획)는 기록이므로 고치지 않는다.
- 매뉴얼 본문을 고쳤으면 매뉴얼 PDF도 다시 만든다.

### 1-2. 의존성 취약점 (A-6)
- `cd server && npm audit --omit=dev`가 11건(높음 4건)을 보고한다.
- 먼저 `npm audit fix`(`--force` 없이)로 깨지지 않는 것만 고친다(jsonwebtoken·rimraf·zip-stream 아래 semver 등).
- 남는 것(pptxgenjs → image-size, exceljs → unzipper·uuid·archiver·glob)은 상위 패키지의 새 버전으로 풀리는지 확인한다.
  풀리지 않으면 `overrides`로 올려도 시험(PPTX·엑셀 시험 포함)이 통과하는지 보고, 통과하지 않으면 그대로 두고 `docs/security/security-review.md`의 남은 위험에 "어떤 경로로 쓰이고 왜 위험이 낮은지"를 적는다.
- `cd web && npm audit`는 0건이므로 그대로 둔다.

### 1-3. `/health`가 DB를 확인하게 (A-9 일부)
- `server/src/app.ts:45`의 `/health`가 DB에 `SELECT 1`을 해 보고, 실패하면 503과 `{ status: "unavailable" }`를 돌려준다(원문 오류는 싣지 않는다, 로그에만).
- 성공 응답은 지금처럼 200 + `{ status: "ok" }`를 유지한다. Windows 런처·설치 확인(`launcher.js`, `smoke.mjs`, `build.mjs`)과 `web/playwright.config.ts`, `manual-screenshots.mjs`가 이 응답을 기다린다.
- 시험: `server/test/security.test.ts:143`의 `/health` 시험에 더해 DB 연결이 실패하면 503을 주는 시험을 넣는다(두 DB 모두).

---

## 작업 2. 저장소 CI (A-1, A-8)

### 2-1. 서버 lint (A-8)
- 웹과 같은 oxlint를 서버에도 넣는다: `server/package.json`에 `"lint": "oxlint src test scripts"`.
- 처음 돌려서 나온 경고는 고치거나, 규칙을 끌 때는 이유를 설정 파일에 적는다.
- `verify.sh`에 "서버 lint" 단계를 더한다.

### 2-2. GitHub Actions CI (A-1)
- 새 파일 `.github/workflows/ci.yml` (main 푸시와 main 대상 PR에서 실행, `concurrency`로 같은 브랜치의 이전 실행 취소).
- 작업(ubuntu-latest):
  1. Node는 Windows 설치판과 같은 24.x로 맞춘다(`setup-node`, npm 캐시).
  2. `server`·`web`에서 `npm ci`.
  3. 타입 검사(서버·웹), lint(서버·웹), `cd web && npm run check:krds`.
  4. 서버 시험: `services: postgres`(16)를 띄우고 `TEST_PG_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres`로 `cd server && npm test`(PostgreSQL·SQLite 모두).
     `pdf.test.ts`가 한글 글꼴을 쓰므로 `sudo apt-get install -y fonts-noto-cjk`를 먼저 한다(작업 4의 글꼴 내장이 끝나면 이 줄을 뺀다).
  5. e2e: `npx playwright install --with-deps chromium` 후 `cd web && npm run test:e2e`. `playwright.config.ts`의 `channel`(설치된 Chrome)이 CI에서 문제가 되면 환경 변수로 끌 수 있게 고친다.
- Artifacts는 실패했을 때만 Playwright 보고서를 `retention-days: 3`으로 올린다(계정의 Artifacts 저장 한도를 이미 한 번 넘겼다).
- 끝나면 `CLAUDE.md`의 "테스트"와 `docs/sharing/claude-code-workflow.md`에 CI가 무엇을 돌리는지 한 줄씩 적는다.

---

## 작업 3. DB 인덱스 (A-2)

- 새 마이그레이션 `db/migrations/020_fk_indexes.postgres.sql`과 `db/schema.sql`·`db/schema.sqlite.sql`을 함께 고친다(`BEGIN`/`COMMIT` 쓰지 않음, `CONCURRENTLY` 쓰지 않음 — 마이그레이션은 파일마다 한 트랜잭션이다).
  SQLite 파일은 `sqliteUpgrade.ts`가 빠진 인덱스를 열 때 더하므로 스키마 파일만 고치면 된다.
- 반드시 넣을 것(접근 검사·버전 조회가 매 요청마다 타는 경로):
  - `section_block_bindings(block_id)` — `server/src/access.ts:34`의 블록 → 프로젝트 조회. 지금 PK가 `(section_id, block_id)`라 `block_id`만으로는 전체를 훑는다.
  - `document_version_snapshots(block_id)`, `document_version_snapshots(block_revision_id)` — PK가 `(document_version_id, section_id, block_id)`.
  - `project_members(user_id)` — "내 프로젝트 목록". PK가 `(project_id, user_id)`.
- 나머지: 외래 키 63개 중 35개가 앞자리 인덱스가 없다.
  카탈로그 질의로 목록을 뽑고(`pg_constraint` contype='f'와 `pg_index`를 비교), WHERE·JOIN에 쓰이거나 부모 행 삭제(ON DELETE CASCADE/SET NULL)로 훑이는 것만 더한다. 넣지 않은 것은 이유를 마이그레이션 머리 주석에 적는다.
- 이름은 기존 규칙 `idx_<표>_<칸>`을 따른다.
- 시험: `test/schemaParity.test.ts`가 두 스키마의 인덱스 일치를 보는지 확인하고, 안 보면 인덱스도 비교하게 한다.
- 확인: 데모 프로젝트(`npm run seed:demo`)에서 `EXPLAIN`으로 위 세 질의가 인덱스를 타는지 보고 history에 적는다.

---

## 작업 4. 사용자에게 보이는 개선 (계획 모드로 범위부터 정한다)

### 4-1. 요구사항 → 문서 반영 실패를 드러내기 (A-3)
- 지금: `server/src/services/requirementDocs.ts`의 `refreshRequirementDocs`가 문서를 하나씩 트랜잭션 없이 고치고, 실패하면 `console.warn`만 남긴다(507행). 라우트 19곳이 부른다.
  한 문서에서 실패하면 그 뒤 문서는 반영되지 않고, 사용자는 모른다. 같은 프로젝트에 저장이 동시에 오면 두 반영이 엇갈릴 수 있다.
- 바꿀 것:
  1. 문서마다 트랜잭션으로 묶고, 한 문서가 실패해도 나머지는 계속한다.
  2. 같은 프로젝트의 반영은 한 번에 하나만 돌고, 돌고 있는 동안 온 요청은 끝난 뒤 한 번으로 합친다(프로젝트별 줄 세우기).
  3. 실패하면 어떤 문서가 왜 실패했는지 남기고, 화면에 보인다. 개요 탭의 점검 요약(`checks-summary`)이나 문서 탭에 "자료 반영 실패 — 다시 반영"과 다시 반영 버튼(새 라우트: `access.ts` RULES·`routes/index.ts`·`api/openapi.yaml`에 등록, EDIT 권한).
- 질문으로 정할 것: 실패 기록을 DB 표에 둘지(그러면 스키마 세 곳·이전 `SPECS` 검토), 메모리에만 둘지. 다시 반영 버튼을 어느 탭에 둘지.
- 시험: 한 문서의 반영을 일부러 실패시켜 나머지 문서는 반영되고 실패가 요약에 보이는지, 동시 저장 두 건의 결과가 차례대로 반영한 것과 같은지.

### 4-2. PDF 글꼴을 서버에 넣기 (A-4)
- 지금: `server/src/render/styles.ts`의 `BODY_FONT`·`HEADING_FONT`가 설치된 시스템 글꼴에 기대므로, 한글 글꼴이 없는 서버(Linux 컨테이너 등)에서는 글자 폭이 달라지고 `pdf.test.ts` 2건이 실패한다("AAA 체계" 띄어쓰기, 머리말·꼬리말의 "AAC-601K" 하이픈).
- 바꿀 것: OFL 글꼴(본문 명조 계열 Noto Serif KR 또는 나눔명조, 제목 고딕 계열 Noto Sans KR)을 `server/assets/fonts/`에 넣고 PDF HTML에 `@font-face`(data: — 문서 CSP가 이미 `font-src data:`를 허용)로 넣는다.
  글꼴 순서는 한컴 서체(HY신명조 등)가 있으면 그것을 먼저 쓰고, 그다음 내장 글꼴, 그다음 시스템 글꼴이다.
  글꼴을 base64로 바꾼 문자열은 한 번만 만들어 둔다(PDF를 만들 때마다 읽지 않게). 크기가 크면 KS X 1001 한글 2,350자 + 기호로 서브셋을 만들고 만드는 스크립트를 `server/scripts/`에 둔다.
- 라이선스 파일(OFL.txt)을 같은 폴더에 두고 `docs/security/security-review.md`의 의존성·라이선스 목록에 적는다.
- 확인: 한글 글꼴이 없는 환경(Docker `node:24` 등)에서 `pdf.test.ts`가 모두 통과. 이 작업이 끝나면 CI의 `fonts-noto-cjk` 설치 줄을 뺀다.

### 4-3. 웹 첫 화면을 가볍게 (A-5)
- 지금: 빌드하면 첫 덩어리가 863kB(gzip 247kB)이고 629kB 덩어리가 하나 더 있다. `web/src/components/MermaidDiagram.tsx`가 `import mermaid from "mermaid"`로 바로 불러오고, `React.lazy`를 쓰는 곳이 없다.
- 바꿀 것:
  1. Mermaid는 도식을 그릴 때 `await import("mermaid")`로 불러온다.
  2. 화면 단위로 `React.lazy` + `Suspense`: 관리 화면(`/admin/*`), 요구사항 화면, 문서 편집기처럼 무거운 화면부터. 기다리는 동안의 표시는 KRDS 규칙대로 `role="status"`.
- 확인: 빌드 결과의 덩어리 크기를 고치기 전·후로 history에 적고, e2e가 모두 통과한다(도식·편집기 흐름).

---

## 작업 5. 다음으로 미뤄도 되는 것 (지금은 progress.md에 남은 일로만 적는다)

- A-7 규칙·타입 중복: `web/src/lib/identifiers.ts`가 서버의 `deviceCode`·`FUNCTION_CODES`를 그대로 베껴 두었고, `web/src/api/types.ts`(472줄)를 손으로 쓴다. — 처리함: 식별자 규칙은 서버가 내려 주고, API 타입은 `api/openapi.yaml`에서 만든다(`npm run gen:api`, 실제 응답 대조 `test/apiSchemas.test.ts`).
  할 일: 식별자 규칙은 서버가 내려 주거나 공용 파일로 합치고, 타입은 `api/openapi.yaml`에서 만든다(openapi-typescript 등). 그 전에 명세가 응답 모양까지 담고 있는지부터 확인한다.
- A-9 나머지(로그): `console.*`를 수준·요청 id가 있는 구조화 로그(JSON 한 줄)로 바꾼다. 비밀값·토큰을 로그에 싣지 않는 시험을 함께 둔다. — 처리함(`server/src/logger.ts`).
- A-10 시험 보강: 웹 단위 시험(Vitest + Testing Library)을 `lib/` 순수 함수부터 시작한다. 1,628줄짜리 e2e 파일을 화면별로 나누고, 주요 화면에 axe 접근성 검사를 넣는다. 오래 걸리는 서버 시험(전체 약 17분)의 상위 10개를 재서 줄인다. — 웹 단위 시험·e2e 나누기·axe·느린 서버 시험 줄이기 모두 처리함(`web/src/lib/lib.test.ts`, `web/e2e/01-start`~`06-a11y`, 데모 시험 224초 → 112초).
- A-11 도구 버전: 서버의 TypeScript 5.5를 웹과 같은 6.0으로, `ts-node-dev`를 `tsx`로, Express 4 → 5는 별도 작업으로(라우트 경로 문법·오류 처리가 바뀐다). — TypeScript 6·tsx는 처리함(ts-node를 모두 tsx로, `moduleResolution`은 `bundler`).

---

## 끝났을 때 알려 줄 것

- 작업별 커밋 해시와 `./verify.sh` 결과 표(그대로 붙여서).
- 바뀐 버전과 release-notes 한 줄.
- Windows 쪽에서 해야 할 일이 생겼으면(예: 글꼴 폴더를 설치판에 넣어야 함, `/health` 응답이 바뀜) 따로 적어 준다. 그건 내가 `windows` 브랜치에서 맞춘다.
