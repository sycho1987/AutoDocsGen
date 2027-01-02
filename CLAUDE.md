# 프로젝트
국방 소프트웨어 산출문서 (기술문서) 작성 도구 제작

## 작업 방식 (Claude Code)
- 기능 하나는 하나의 커밋(가능하면 브랜치)으로.
  커밋·푸시는 요청받았을 때만 한다.
- 큰 기능은 구현 전에 범위를 질문으로 확정하고(계획 모드), 끝나면 검사(`./verify.sh` — 타입 검사·API 타입 최신·lint·KRDS·웹 단위 시험·서버 시험 두 DB·e2e를 한 번에, `--quick`은 e2e 제외)와 화면 확인을 거친다.
  실패는 숨기지 말고 그대로 보고한다.
- 완료 정의: 테스트 통과 → 화면 확인 → 문서 동기화(`/docs-sync`) → 새 눈 검토(`/code-review`, `security-reviewer`) → 출시(`/ship`).
- 버전은 `주.부.수`: 기능 묶음이 끝나면 부, 수정·정리·문서만 쌓이면 수를 올린다(1.0은 운영 전 할 일과 사용자 확인이 끝난 뒤).
  규칙과 올릴 때 맞출 파일은 `docs/status/release-notes.md` 머리.
- 공유 설정: `.claude/commands/`(`/docs-sync`, `/ship`), `.claude/agents/`(`security-reviewer`, `docs-sync-checker`, `test-triager`), `.claude/settings.json`(허용·거부 명령).
  자세한 방법과 이유는 `docs/sharing/claude-code-workflow.md`.
- 기능이 끝나면 남은 일을 `docs/status/progress.md`(지금 상태만)에, 날짜별 변경·바뀐 결정·해결한 이슈를 `docs/status/history.md`에 적고 새 대화로 넘어간다(긴 대화는 요약되어 결정의 이유가 사라진다).

## 문서 작성 규칙
- md 파일은 한 문장을 한 줄로 쓴다(표·코드 블록·제목은 그대로). diff가 문장 단위로 보이고 렌더링은 같다.
  스크립트가 만드는 `docs/rules/standard-toc-review.md`·`docs/rules/section-classification.csv`는 직접 고치지 않는다.
- `docs/`는 종류별 폴더다(`manual/` 매뉴얼, `status/` 현황·이력, `rules/` 양식 규칙·분석, `design/` 설계·기능별 기술 문서, `security/` 보안, `plans/` 계획·인계, `sharing/` 발표·공유 자료). 목록은 `docs/README.md`.
  지난 일·바뀐 결정·해결한 이슈는 `docs/status/history.md`(버전 요약은 `release-notes.md`)에만 쓰고, 다른 문서에는 지금 상태만 쓴다("예전에는 …", "…을 없앴다", 줄 그은 해결 항목을 남기지 않는다).

## 실행
- PostgreSQL의 DATE 칸은 `'YYYY-MM-DD'` 문자열로 받는다(`db.ts`의 타입 변환, SQLite와 같다).
  Date로 받으면 한국 시각에서 JSON으로 하루 앞당겨진다.
- DB는 PostgreSQL이 메인이다. SQLite는 Windows 설치판용이고 PostgreSQL과 같은 구조·동작을 유지한다(`db/schema.sql` ↔ `db/schema.sqlite.sql`, 시험 `test/schemaParity.test.ts`).
  스키마를 바꾸면 두 파일과 PostgreSQL 마이그레이션(`db/migrations/NNN_이름.postgres.sql`)을 함께 고친다.
  새 외래 키 칸으로 찾거나(WHERE·JOIN) 부모 삭제가 그 칸을 훑으면 인덱스(`idx_<표>_<칸>`)도 만든다(고르는 기준은 `020_fk_indexes`의 머리 주석).
- PostgreSQL 마이그레이션은 `cd server && npm run migrate`로 적용한다(적용 전 백업, 파일마다 한 트랜잭션, 기록은 `schema_migrations`, 구현 `src/migrations.ts`·`src/migrate.ts`).
  마이그레이션 파일에 `BEGIN`/`COMMIT`을 쓰지 않는다(시험이 검사).
  서버는 시작할 때 적용하지 않은 것이 있으면 시작하지 않는다. 빈 DB는 `npm run migrate`가 `db/schema.sql`을 넣고 모두 적용한 것으로 적는다(시험 임시 DB도 같은 길, `scripts/test_db.js`).
  백업·복구는 `npm run backup`·`npm run restore`(`src/backup.ts`), 운영 절차는 `docs/manual/operations.md`.
- 한 번에 실행: `./start.sh`(의존성·빌드는 필요할 때만, `DB=sqlite`·`PORT`·`--rebuild` 지원).
  빌드 없이 바로 띄우려면 `./run-dev.sh`.
  Windows(PowerShell) 개발 PC는 같은 역할의 `.\start.ps1`(`-Rebuild`) / `.\run-dev.ps1`(`$env:DB="sqlite"`, `$env:PORT`, `$env:HOST`)을 쓴다. 두 스크립트를 고치면 `.sh`와 같은 동작(무작위 JWT 비밀키, `HOST` 기본 127.0.0.1)을 유지한다.
  쓰는 사람에게 주는 것은 설치 파일이다(아래 "Windows 설치판").

## 문서 안내
- 사용 매뉴얼·진행 현황·규칙·다이어그램 가이드는 `docs/README.md`에서 시작한다.

## 참고 자료 (`reference/`, 저장소 제외)
- `reference/format/2024-6/`·`2022-6/`: 국방 사업 SW 산출물 양식(매뉴얼 판별, `.hwp`·`.hwpx`와 변환한 `.pdf`).
- `reference/guide/2024-6/`·`2022-6/`: 「무기체계 소프트웨어 개발 및 관리 매뉴얼」 본문·부록(2024-6호 개정안, 2022-6호 원안). 규칙의 근거는 여기서 찾는다.
- `reference/ci/`: 기관 로고 원본(화면에 쓰는 로고는 `web/public`에 따로 있다), `reference/samples/`: 양식으로 작성해 본 문서.
- 서버 실행에는 필요 없고, 서식 조각·표준 목차 재생성 스크립트와 일부 시험(없으면 건너뜀)만 쓴다.
  목록과 쓰는 곳은 `reference/README.md`(이 파일만 저장소에 올린다).

## 목적
- 해당 문서를 작성함에 있어 문서 자체를 작성하기보다 한글 포맷에 맞추는 과정에 많은 노력이 소모됨.
- 이는 문서의 내용보다 문서의 양식(스타일, 포맷 등)을 맞추는 데 더 많은 시간을 소모함.
- 그리고 문서는 목적에 따라 쓰거나 쓰지 않을 수 있으며, 문서의 구조 또한 테일러링할 수 있음.
- 각종 산출물 뒤에 붙는 요구사항 추적표는 한 번에 관리할 필요성이 있음.
- 모든 산출문서의 1장 개요 부분은 각 문서에 대한 설명을 제외하고는 공유됨.
  하나의 내용이 바뀌면 모든 내용을 일일이 수정하여 반영해야 함.
- 문서를 수정하면 문서의 버전을 남겨야 하는데, 이 또한 문서 내에서 관리하기 매우 어려움

## 아이디어
- 웹페이지를 이용하여 문서를 작성하고, 문서 작성 결과는 PDF 포맷으로 렌더링하여 배포 가능.
- 프로젝트를 시작하면 프로젝트에서 어떤 산출물을 쓸 것인지 선택하고, 산출물을 선택하면 기본 템플릿을 불러옴.
- 표의 경우는 엑셀 형태로 작성해서 업로드하면, 표의 내용이 반영될 수 있음.
- 그림의 경우는 파일을 업로드하면 해당 위치에 그림의 크기가 적절히 반영되어 표현될 수 있도록 함.
- 다이어그램을 넣을 경우, 프롬프트를 입력하면 로컬 LLM이 원하는 다이어그램 (예. 유스케이스 다이어그램, 시퀀스 다이어그램, 클래스 다이어그램 등)을 생성하여 넣을 수 있으면 좋겠음.

## 테스트
- 서버 (`server/`): `npm test` — Vitest를 PostgreSQL(`--mode pg`)과 SQLite(`--mode sqlite`)에서 차례로 돌린다(하나만: `npm run test:pg`·`test:sqlite`).
  실행마다 임시 DB를 만들고 지운다(`scripts/test_db.js`). 강제 종료로 남은 임시 DB·파일·업로드 폴더(이름 끝의 프로세스 번호가 끝난 것)는 다음 실행이 시작할 때 `sweep`으로 지운다. PostgreSQL 임시 DB는 관리자 연결(`TEST_PG_ADMIN_URL`, 기본 `postgres://localhost:5432/postgres`)로 만든다(앱 계정에는 DB 생성 권한이 없다).
  시험의 SQL은 두 DB에서 같게 쓴다: 불리언은 파라미터(`active = $1`, `[true]`)로, `COUNT(*)`는 `Number()`로 감싼다(PostgreSQL은 문자열로 준다), 정렬이 NULL에 따라 달라지면 `NULLS FIRST/LAST`를 적는다.
  감사 기록은 응답을 보낸 뒤에 쓰이므로(`auditTrail`) 바로 조회하는 시험은 `expect.poll`로 기다린다.
  + `test/api.test.ts` API 통합 테스트(supertest), `test/render.test.ts` PDF/미리보기 조립 단위 테스트, `test/pdf.test.ts` 실제 Chrome으로 PDF를 만들어 쪽번호·목차 쪽번호·머리말/꼬리말·삭제한 문구를 확인(Chrome이 없으면 건너뜀).
  + `python3 scripts/smoke_test.py`는 실행 중인 서버(PostgreSQL/SQLite 모두)를 대상으로 하는 스모크 시험(`SMOKE_BASE`로 주소 지정).
- 시험·e2e·매뉴얼 캡처는 임시 DB와 임시 업로드 폴더(`UPLOAD_DIR`)를 써서 개발 DB·`server/uploads`를 건드리지 않는다.
- 테스트의 HTTP 요청은 `test/server.ts`의 단일 서버(127.0.0.1)를 쓴다.
  `request(app)`처럼 app을 직접 넘기면 요청마다 임시 서버가 뜨고, macOS에서 Chrome 디버깅 포트와 번호가 겹치면 "본문 없는 404"가 간헐적으로 난다.
- 웹 (`web/`): `npm test` — 순수 함수 단위 시험(Vitest, `src/**/*.test.ts`), `npm run test:e2e` — Playwright.
  웹·서버를 먼저 빌드한 뒤 임시 DB로 서버를 두 개(PostgreSQL 3101, SQLite 3103) 띄워 같은 화면 흐름을 프로젝트 `pg`·`sqlite`로 한 번씩 확인한다(하나만: `npx playwright test --project=pg`).
  시험 파일은 주제별(`web/e2e/01-start`~`06-a11y`)이고 이름 순서로 하나씩 돌며 앞 파일이 만든 프로젝트를 이어 쓴다(공통 도우미 `e2e/common.ts`). `06-a11y`는 주요 화면을 axe(WCAG 2.1 A·AA)로 검사한다.
- 매뉴얼 캡처(`web/scripts/manual-screenshots.mjs`)는 임시 PostgreSQL DB를 쓴다.
  설치된 Google Chrome을 사용하며, 없으면 `npx playwright install chromium` 후 `PW_CHANNEL=`(빈 값)으로 실행한다.
- lint는 서버·웹 모두 oxlint이고 경고도 실패로 본다(`npm run lint`, 서버 설정 `server/.oxlintrc.json`에 끈 규칙과 이유).
- CI(`.github/workflows/ci.yml`): main 푸시·PR에서 타입 검사·API 타입 최신·lint·KRDS·웹 단위 시험·서버 시험(PostgreSQL 17·SQLite, 나란히), e2e는 Run workflow나 매주 한 번(오래 걸리기 때문). CI에는 `reference/`가 없어 그 자료를 쓰는 시험은 건너뛴다.

## 테일러링 규칙 (필수/선택 · 엄격/유연)
- 현황(문서·절 단위 규칙, 작성 규칙 점검), 문서별 검토 결과, 확인이 필요한 판단, 남은 작업은 `docs/rules/tailoring-rules.md` 참고.
- 전 절 분류표(필수·조건부·선택·구분용·자동)는 `docs/rules/section-classification.md`·`.csv`, 생성은 `python3 -I server/scripts/section_classification.py`(절별 내용 제한 `server/src/seed-data/section-locks.json`도 이 스크립트가 만든다 — 직접 고치지 말고 스크립트의 분류 규칙을 고친다).
  내용 제한(`content_lock`: NO_CONTENT/FIXED/EDIT_ONLY)은 `services/sectionGuards.ts`가 블록 편집 라우트에서 409로 거부하고 편집기(`BlockEditor`의 `lock`)가 버튼을 숨긴다.
- 목차 구조(`services/sectionStructure.ts`): 표준 목차의 장절번호·제목은 고정(해당 없으면 "해당없음", 서식의 제목이 자리표시자인 절만 제목을 고친다 — `isPlaceholderTitle`), 지울 수 있는 것은 서식이 조건부·선택으로 적은 절뿐이다. 사람은 있는 장 아래의 절과 새 부록만 추가하고, 자료에서 만드는 절의 자리(`autoParentChapters`) 아래는 막는다.
  자동 생성 절의 새 자리를 만들면 `autoParentChapters`에도 넣는다. 바뀐 번호·제목은 `npm run seed`·가져오기가 서식대로 되돌린다(`restoreStandardSections`).
- 규칙 데이터: `server/src/seed-data/section-rules.json`(절), `server/src/services/manualVersions.ts`(문서, 적용 규정별).
  수정 후 `cd server && npm run seed`.
  시드 JSON은 `server/scripts/seed_json.py`의 형식으로 쓴다(생성 스크립트가 쓰고, 손으로 고친 `section-rules.json`은 `python3 -I server/scripts/seed_json.py <파일>`로 맞춘다).
- 기존 PostgreSQL DB에는 `cd server && npm run migrate`로 남은 마이그레이션(`db/migrations/`)을 적용한다.

## 적용 규정 (매뉴얼 2024-6호 · 2022-6호)
- 프로젝트는 만들 때 적용 규정(`projects.manual_version`: `2024-12-26` 기본, `2022-12-02`)을 정하고 바꿀 수 없다(복제해도 같다, 이전 파일의 합치기는 같은 규정끼리만).
  차이와 처리는 `docs/rules/manual-versions.md`.
- 규정별 문서 종류·이름·필수 규격화 대상·유연 필수 문서와 장절번호 변환은 `server/src/services/manualVersions.ts`.
  2022-6호는 시험 문서가 STP·STD(절차서)·STR 3종이고 모든 문서에 1.2 체계개요·2장 관련문서가 있어 장 번호가 다르다.
- 절 템플릿은 규정마다 있다(`section_templates.manual_version`, 마이그레이션 `017_manual_version`).
  2022 서식(`seed-data/format-sections-2022.json`)과 변환 규칙(`manual-2022-map.json`)은 `python3 -I server/scripts/build_manual_2022.py`가 2024 서식에서 만든다 — 직접 고치지 말고 스크립트를 고친다(이어서 `npm run seed`).
- 자동 생성 규칙(표·도식·자동 절)은 2024 서식의 (문서, 장절번호)로 적는다. `generatedBlocks.ts`의 `docChapter`·`defChapter`가 프로젝트의 규정에 맞게 바꾸고(2024 STD의 것은 2022 STP·STD·STR로 나뉜다), 이미 그 문서의 번호인 것은 `local`로 표시한다.
  문서 종류를 SQL로 고를 때는 `allDocsFor`로 STP·STR까지 넓힌다.
- 이미 있는 절의 번호·제목의 뜻을 바꾸거나 절을 더하면 `services/templateUpgrade.ts`의 `RESTRUCTURED`·`ADDED`에 넣는다: `npm run seed`가 기존 문서를 정리한다(손대지 않은 문서는 다시 만들고, 손댄 문서는 내용을 두고 맞지 않는 절만 직접 추가한 절로).
- 한글 서식 조각은 2022-6호가 `server/assets/hwpx/2022/<코드>/`.

## 사업 유형 · 절차 적용 수준 (엄격/유연)
- 프로젝트는 만들 때 사업 유형(`program_type`)과 절차 적용 수준(`control_level`: STRICT/FLEXIBLE)을 정하고 바꿀 수 없다(바꾸려면 복제).
  유형별 기본 수준과 유연일 때 필수 문서는 `server/src/services/programType.ts`(체계개발·성능개량=엄격, 기술연구 성격의 사업=유연, 근거 매뉴얼 1장 3.나·5.라).
  기본과 다른 수준은 사유(`control_level_reason`)를 남긴다.
- 필수 규격화 대상(유연이면 필수 문서)은 규정상 표시이고 작성 여부는 사용자가 정한다: 빼거나 포함할 때 사유만 받는다(`services/tailoring.ts`), 점검은 정보로만 알린다.
- 유연이면: SRS·SDD·STD(2022-6호는 SRS·SDD·STP·STD·STR)만 필수 문서(`effectiveDocRule`, 테일러링·점검이 이 규칙을 쓴다), 검토회의 준비도의 오류를 경고로 낮추고 열지 않는 회의(`skipped_milestones`)를 뺀다.
  절차의 엄격함이 다른 새 규칙을 만들면 `loadProjectControl`로 수준을 읽어 나눈다.
  마이그레이션 `013_program_type`.

## 승인 절차 없음 · 문서별 작성자 명단
- 도구의 목적(산출문서를 쉽게 쓰기)을 위해 승인·서명·형상관리(기준선·변경요청·심의회) 절차를 두지 않는다(규정의 절차는 도구 밖에서 한다).
  문서 상태는 제외·계획·작성중(`TAILORED_OUT`/`PLANNED`/`DRAFTING`)뿐이고, 확정 여부는 버전(`document_versions`)으로 본다.
  작성 규칙 점검은 알려 주기만 하고 확정을 막지 않는다.
- 작성자·검토자·승인자 명단은 문서마다(`document_signers`, `routes/signers.ts`: `/documents/:id/signers`, `/document-signers/:id`) 두고, 버전을 확정하면 `document_version_signers`로 복사해 그 버전에 고정한다(`services/documentVersions.ts`).
  서명란의 일자 칸은 비운다. 작성 중인 내용을 내보내면 문서의 지금 명단을 쓴다(`render/data.ts`).
- 마이그레이션 `014_simplify_approval`(명단 옮기기, 승인 상태·옛 역할을 바꾸고 형상관리 표를 지운다). SQLite는 `sqliteUpgrade.ts`의 `TABLE_BACKFILL`이 같은 일을 한다.

## 탑재 SW 목록 (SPS · SCS · 별첨1-17)
- 구성·요구사항 탭의 `pages/project-home/InstalledSoftwareCard.tsx`(세 부분은 `installed-software/`의 `DeviceInfo`·`Libraries`·`Files`): 디바이스 정보(용도·도면번호·부품번호), 외부 라이브러리(`external_libraries`, 여러 디바이스 `external_library_devices`), 디바이스·종류별 산출 파일(`artifact_files`, 엑셀로 통째로 바꾸기·한 줄 편집).
  라우트 `routes/artifacts.ts`, 규칙·표 생성·엑셀은 `services/installedSoftware.ts`(SPS 2·2.1~2.3, SCS 4장, trigger `software`의 `refreshSoftwareBlocks`).
  마이그레이션 `015_installed_software`.

## 기술문서 목록 22종 (별첨1-2)
- 별첨1-2 "5. 기술문서 목록" 22종 중 개별 서식 파일이 있는 11종(SDP·SRS·SDD·IDD·DBDD·STD·SIP·SIG·SVD·SPS·SCS)은 서식에서 절을 추출해 두었고, 나머지 11종(SSRS·SSDD·ICD·SUM·SCOM·STrP·OTESP·OTESR·SIR·COM·CPM)은 "6. 기술문서 표준서식"의 표준 목차에서 `python3 -I server/scripts/build_standard_toc.py`로 만든다(reference/format/2024-6/ 필요). 2022-6호는 STrP·SIR만 장 번호가 다르고(1.2 체계개요·2장 관련문서가 있다) 나머지는 같은 표준 목차를 쓴다.
  이 스크립트가 `format-sections.json`의 새 문서 11종과 SDD 보강 절을 다시 쓰고 대조 결과 `docs/rules/standard-toc-review.md`를 만든다 — 그 11종은 직접 고치지 말고 스크립트를 고친다.
  이어서 `python3 -I server/scripts/section_classification.py`, `cd server && npm run seed`.
- 새 문서는 기본 선택·필수 규격화 대상이 아니다(`services/manualVersions.ts`).
  한글(HWPX)은 문서별 조각이 없어 별첨1-2 "기술문서 작성서식 예"의 견본에서 뽑은 공통 조각(`server/assets/hwpx/COMMON`, `build_hwpx_templates.py`)에 문서 이름만 바꿔 쓴다(`hwpxTemplate.ts`).
  시험 `test/standardToc.test.ts`.

## 식별자 규칙 (요구사항·설계·시험)
- 형식 `{R|D|T}-{CSCI 약어}-{기능구분}-{NNN}`, 일련번호는 CSCI별 세 자리(백자리=CSC, 십·일자리=일련).
  규칙·번호 부여·점검·일괄 재부여는 `server/src/services/identifiers.ts`, SRS·SDD·STD의 식별자 형식 표는 `services/idRuleTables.ts`가 규칙에서 만든다.
  상세는 `docs/rules/identifier-rules.md`.
- 요구사항·설계·시험 항목을 새로 만드는 코드는 `id`를 생략할 수 있어야 하고(`nextId`, 번호 고르기~INSERT는 `assigningIds` 안에서 — 프로젝트마다 하나씩이라 동시에 만들어도 겹치지 않는다), 식별자를 바꿀 때는 `renameItem`(연결·하위 참조를 함께 옮긴다)을 쓴다.
  이 항목들을 가리키는 새 테이블이 생기면 `renameItem`의 참조 갱신에 넣는다.
  새 마이그레이션 `010_identifier_rules`.

## 요구사항 연계 (명세 · 설계 결정사항 · 시험 명세 → 문서 장절)
- 요구사항(제목·본문·출처·세부 구분·설계 결정사항)과 시험(시험 명세 `test_spec`)의 자료에서 문서의 장절을 만든다.
  세부 구분과 절 번호는 `server/src/services/requirementSections.ts`, 시험 명세의 고정 표·절차·상태 규칙은 `services/testSpec.ts`, 문서 반영은 `services/requirementDocs.ts`(`refreshRequirementDocs`, SRS 2장·3장, SDD 2.7.x·5장, STD 4.2·7장·9장, SSRS 3장·5장).
  상위 요구사항은 여러 개이며 `services/requirementParents.ts`(`setParents`)로만 바꾼다 — `parent_requirement_id` 열은 첫 상위 요구사항으로 맞춰 두는 호환용이다.
  요구사항·설계·시험·추적 연결을 바꾸는 라우트는 끝에 `refreshRequirementDocs(projectId)`를 부른다.
  반영은 프로젝트마다 한 번에 하나(도는 동안 온 요청은 끝난 뒤 한 번으로 합친다)이고 문서마다 한 트랜잭션이다. 실패한 문서는 서버 메모리에 남아 문서 탭·개요 현황에 보이고 `POST /projects/:id/requirement-sync`로 다시 반영한다.
- 엑셀 내려받기·올리기는 `services/requirementExcel.ts`(검토회의 단계별 시트: 체계 요구사항 / SW 요구사항 / 설계 / 시험 항목 + 절차·고정표·Use Case, 읽기 전용 추적 매트릭스. 시트·열 이름과 반영 규칙이 한곳에 있다, 화면은 `pages/traceability/ExcelCard.tsx`).
  요구사항·시험에 새 칸을 만들면 엑셀의 열에도 넣는다.
- 문서의 손글 표를 자료로 읽어 들이는 것은 `services/requirementHarvest.ts`(읽는 절과 머리글 규칙이 한곳에 있다, 화면은 `pages/traceability/HarvestDialog.tsx`).
- 자료에서 만드는 절(SDD의 CSC/CSU 절, SRS 2.2.n, STD 7.n)은 `services/generatedSections.ts`의 `syncSections`를 쓴다.
  대상이 구성 단위면 `generated_unit_id`, 요구사항·시험이면 `generated_key`에 기억한다.
- 검증 방법(데모·시험·분석·검사, SSRS 4장)은 `services/verification.ts`, CSC/CSU 할당은 새 표 없이 추적 연결(요구사항 → CSC/CSU의 구조 설계 식별자)로 두고 `services/requirementAllocations.ts`(`setAllocations`)로만 바꾼다.
  요구사항의 `software_unit_id`(담당 CSC/CSU)는 식별자 번호를 정하는 담당이고 할당과 다르다.
- 요구사항 기준선(검토회의 시점 스냅숏, `requirement_baselines`)은 `services/requirementBaselines.ts`·`/projects/:id/requirement-baselines`.
  기준선은 기록이라 고치거나 지우지 않는다.
- 요구사항 화면은 하나다: `web/src/pages/RequirementsPage.tsx`(`/projects/:id/requirements?tab=overview|system|software|design|test|trace|manage`, 자료 읽기 `pages/requirements/useRequirementsData.ts`, 단계 탭 `StageTabs.tsx`, 추적표·관리 탭 `TraceAndManage.tsx`). 요구사항 관련 새 카드는 이 화면의 알맞은 탭에 넣는다.
- 발표자료(PPTX)는 문서가 아니라 검토회의 단위다: `services/reviewSlides.ts`(`GET /projects/:id/milestones/:code/slides`, 화면은 `ReadinessCard`의 발표자료 초안). 슬라이드 규칙·그리기는 `services/slides.ts`(문서 내용 요약은 `contentSlides`).
- 마일스톤(SRR·SFR·SSR·PDR·CDR·TRR)별 준비도는 `services/milestoneReadiness.ts`: 항목은 매뉴얼 2장 "산출물 검토시 고려할 사항"에서 자료로 판단할 수 있는 것만, 항목마다 근거 조항을 단다(근거 없는 규칙을 만들지 않는다).
- 마일스톤(SRR·SFR·SSR·PDR·CDR·TRR) 중심의 요구사항 공학(0.9, 도구 화면이 중심, 엑셀은 수단). 사용자 확인 전이다.
  결정과 남은 단계는 `docs/status/progress.md` 3.1의 0번과 `docs/status/history.md` 2026-11-15·2026-11-17.
  마이그레이션 `011_requirement_links`(0.8), `012_requirement_engineering`(0.9).

## 프로젝트 이전 (내보내기 · 가져오기 · 합치기)
- 여러 기관·업체의 설치 사이에서 프로젝트를 파일(zip)로 옮긴다.
  구현은 `server/src/services/projectPackage/`(`spec.ts` 표 목록 `SPECS`, `export.ts`, `import.ts`)와 `routes/projectPackages.ts`, 화면은 `ProjectImportDialog`·`pages/project-home/TransferCard.tsx`.
  형식·합치기 규칙·한계는 `docs/design/project-transfer.md`.
- 프로젝트에 속한 새 테이블을 만들면 `spec.ts`의 `SPECS`(또는 import.ts의 별도 처리)에 넣어야 이전에 포함된다.
  출처 id는 `entity_origins`(마이그레이션 009)에 기억한다.
  가져올 때 겹쳐 바꾼 식별자는 글 속에도 반영한다(`renames.ts`). 식별자가 글에 들어가는 새 표는 그 파일의 `TEXT_TABLES`에 넣는다.
  내보내기는 소유자만(`access.ts` OWNER 규칙), 파일은 암호화·서명되지 않는다.

## 프로젝트 홈 (탭)
- 프로젝트 홈(`web/src/pages/ProjectHomePage.tsx`)은 탭 6개(개요 / 일정 / 문서 / 구성·요구사항 / 도식 / 설정)다(`components/Tabs.tsx`, 선택은 `?tab=overview|schedule|docs|config|diagrams|settings`). 일정 탭에 검토회의 준비도, 문서 탭에 테일러링 결과, 구성·요구사항 탭에 CSCI 구성·탑재 SW 목록·요구사항 바로 가기·한글 가져오기가 있다.
  새 카드는 알맞은 탭에 넣는다. 선택한 탭의 패널만 그리므로 e2e·캡처에서는 먼저 탭을 열거나 `?tab=` 주소로 간다.
- 개요 탭(`project-home/OverviewTab.tsx`)은 현황(진도·점검 오류 문서 수·다음 검토회의) → 프로젝트 개요(프로젝트 정보·개념도·용어, 모든 문서 1장에 공통으로 들어가는 것)다.
  문서별 점검 오류·경고는 문서 탭(`DocumentsCard.tsx`, `?tab=docs&issues=1`이면 그 문서만)에서 본다.
  설정 탭에는 참여자·이전만 둔다.
- 개요 탭(`project-home/OverviewTab.tsx`)의 점검 오류·경고는 `GET /projects/:id/checks-summary`(프로젝트에 속한 쓰기 요청이 오면 무효가 되는 캐시, `services/checksCache.ts`), 문서 목록의 개발 단계 묶음은 `lib/docPhases.ts`(새 문서 종류를 만들면 여기에 넣는다).

## 찾기 (찾기만, 바꾸기 없음)
- `GET /projects/:id/search?q=&documentId=`(`routes/search.ts`, 구현 `services/search.ts`): 작성 중인 최신 블록(텍스트·표·캡션)과 절 제목, 요구사항·설계·시험 자료에서 찾는다(확정 버전·도식 코드 제외, 최대 200건).
  화면은 프로젝트 홈 머리의 찾기 창(`components/ProjectSearch.tsx`·`SearchResults.tsx`)과 편집기 목차 위의 "이 문서에서 찾기".
- 찾은 글자 강조는 `lib/findHighlight.ts`(CSS Custom Highlight `::highlight(find-hit)`, DOM을 바꾸지 않는다).
  주소의 `?find=`나 `setFindTerm`이 정하고 `AppShell`이 본문에 칠한다.
  요구사항·설계·시험에 새 글자 칸을 만들면 `services/search.ts`의 찾는 칸에도 넣는다.

## Windows 설치판
- 브랜치 운영: `main`은 기능 개발의 기준(맥북의 Claude Code에서 작업)이다. `windows` 브랜치 작업에서는 `main`을 고치거나 푸시하지 않고, `main`을 `windows`로 합쳐 온 뒤 Windows 실행 환경에 필요한 것만 `windows`에서 고친다(`windows`는 `main`에 합치지 않는다).
- `packaging/windows/`의 `build.mjs`(빌드 → 데모 DB → 스테이징 → 번들 Node·rhwp SHA-256 확인 → Inno Setup), `AutoDocsGen.iss`, `launcher/launcher.js`(start·stop·reset-demo·status), `smoke.mjs`(설치 후 기능 확인).
  빌드는 GitHub Actions `.github/workflows/windows-installer.yml`(windows-latest)에서 하고, 설치 → smoke → 제거까지 확인한 뒤 설치 파일을 Artifacts로 올린다(3일 보관, 배포판은 Release에 먼저 올리고 Artifacts 용량 한도에 막히지 않는다).
  패키징 파일이 바뀐 푸시에서만 자동으로 돌므로 앱 기능만 바뀌면 Actions에서 Run workflow로 다시 빌드한다.
  배포판은 Run workflow에서 release를 켜서 빌드하면 GitHub Release(태그 `windows-v<설치 파일 버전>`)에 올라간다.
  상세는 `docs/design/windows-installer.md`, 사용자 안내는 `docs/manual/windows-install.md`(PDF는 `node server/scripts/build_manual.js windows-install.md AutoDocsGen-Windows-설치사용안내.pdf`).
- 번들 Node 버전(`build.mjs`의 `NODE_VERSION`·SHA-256)과 워크플로의 `setup-node` 버전은 같아야 한다(better-sqlite3 네이티브 바이너리).
  rhwp(한글 문서 가져오기)는 `build.mjs`의 `RHWP_VERSION`(= `server/scripts/install_rhwp.sh` 기본값)을 릴리스에서 받아 `server/tools/rhwp-<버전>/rhwp/rhwp.exe`에 넣는다.
  데이터는 `%LOCALAPPDATA%\AutoDocsGen`(DB·업로드·`config.json`의 포트·JWT 비밀키), 서버는 `HOST=127.0.0.1`로 띄운다.
  런타임에 쓰는 새 파일·폴더가 생기면 `build.mjs`의 `stageFiles`에 넣는다(`db/schema.sqlite.sql`도 넣는다 — 서버가 열 때 SQLite 스키마를 자동 보강하는 기준).

## 프로젝트 일정 (간트·마일스톤)
- 프로젝트 홈 "프로젝트 일정" 카드(`web/src/pages/project-home/ScheduleCard.tsx`)에서 작업(기간)과 마일스톤 회의(이름·날짜)를 입력한다.
  테이블 `project_schedule_items`(마이그레이션 007), 라우트 `routes/schedule.ts`(`/projects/:id/schedule`, 접근 통제는 기존 `/projects/:id/...` 규칙).
- 저장하면 `services/scheduleDiagrams.ts`(trigger `schedule`)가 SDP 6장에 간트 도식과 "빌드별 일정 및 활동계획" 표를 자동 생성한다(`refreshScheduleBlocks`).
  일정이 비면 양식 예시 유지, SDP의 표·도식을 직접 고치면 자동 갱신 중지(공통 규칙).

## 블록 이전 내용 · 되돌리기
- 이력은 저장마다 쌓인 `content_block_revisions` 그대로다: `GET /blocks/:id/history`(내용 없이 목록), `GET /blocks/:id/revisions/:rid`, `POST …/:rid/restore`(그 내용을 새 리비전으로, 자동 생성 표시는 뺀다, 화면이 본 최신과 다르면 409). 구현 `services/blockHistory.ts`, 화면 `pages/document-editor/BlockHistoryModal.tsx`, 비교 `lib/revisionDiff.ts`(방향은 지금 → 이전).
- 블록에 새 payload 칸이나 새 종류를 만들면 비교 화면(`Comparison`)에도 넣는다.

## 자동 생성 표·도식
- 구성(CSCI/CSC/CSU)·장비 계층·원천 표에서 만드는 표·도식은 `server/src/services/generators.ts`에 규칙으로 등록한다(`structureDiagrams.ts`, `hardwareDiagrams.ts`, `tableDiagrams.ts`).
  보호 규칙과 대상 절은 `docs/design/diagrams-guide.md` 4.3 참고.

## 한글 문서 읽기 (rhwp)
- 기존 한글 문서(.hwp/.hwpx)의 표에서 CSC/CSU 구성·요구사항 식별자를 가져온다(구성 탭 `HwpImportCard`, `routes/hwpImport.ts`, 표 해석 `services/hwpImport.ts`, 실행기 `services/rhwp.ts`).
  rhwp는 저장소에 없는 선택 도구다(`server/tools/`, `scripts/install_rhwp.sh`). 설치·규칙·한계는 `docs/design/rhwp.md`.

## SQLite 스키마 보강
- SQLite 파일에는 마이그레이션을 적용하지 않는다.
  서버가 파일을 열 때 `db/schema.sqlite.sql`과 비교해 빠진 표·칸·인덱스만 더한다(`src/sqliteUpgrade.ts`).
  새 칸이 기존 행을 채워야 하면 그 파일의 `BACKFILL`에 넣는다.
  CHECK 조건·칸 형식 변경은 보강하지 못하므로 그런 변경은 파일을 새로 만든다.

## 도식 AI 초안 (LLM)
- 설명 → LLM이 도식 구조(JSON)를 만들고 서버가 Mermaid로 변환·검증한다(`services/diagramLlm.ts`, `diagramSpec.ts`, `diagramContext.ts`; 라우트 `POST /blocks/:id/diagram-generate`).
  저장 전 초안이며 payload의 `ai` 표시(`reviewed`)가 거짓이면 작성 규칙 점검이 경고한다(`AI_DRAFT_UNREVIEWED`).
- 어느 LLM을 쓰는지는 관리 화면 LLM 설정(`/admin/llm`, `routes/llmSettings.ts`, `services/llmSettings.ts`, 표 `llm_settings` — 마이그레이션 `018_llm_settings`)의 OpenAI 호환 주소·API 키·모델이고, 없으면 환경 변수의 로컬 Ollama다.
  LLM을 쓰는 새 기능은 `activeLlm()`으로 부르고, 내용이 다른 컴퓨터로 가면(`remoteHost`) 화면에 알린다.
  키는 암호화해 저장하고 응답·로그에 싣지 않으며, 저장할 때의 서버로만 보낸다.
- 환경 변수(설정이 없을 때): `OLLAMA_URL`(기본 `http://127.0.0.1:11434`, 외부 주소는 `OLLAMA_ALLOW_REMOTE=1` 필요), `DIAGRAM_LLM_MODEL`(기본 `gemma4:26b-mlx`), `DIAGRAM_LLM_TIMEOUT_MS`.
  모델 평가는 `cd server && npx tsx scripts/eval_diagram_specs.ts "모델1,모델2"`(Ollama 필요).
  자세한 내용은 `docs/design/diagrams-guide.md` 4.2.

## AI 도우미 (모두 선택 기능)
- AI 기능은 필수가 아니라 도움을 주는 기능이다: 사용자가 누를 때만 부르고, 제안만 하고 저장하지 않으며, 하나씩 적용해 평소의 저장 경로를 거친다. 준비도·작성 규칙 점검·진도·저장이 LLM에 기대지 않는다.
  기능마다 사용자가 켜고 끄며 처음에는 모두 꺼져 있다(`services/aiFeatures.ts`, `users.ai_features`, 마이그레이션 `019_ai_features`, 화면은 `components/AiFeature.tsx`로 감싼다). 관리자의 전체 허용(`llm_settings.ai_enabled`)을 끄면 스위치도 보이지 않는다. 원칙과 설계는 `docs/design/ai-assist.md`.
- 요구사항 AI 검토: 명세 창의 `pages/traceability/RequirementAiPanel.tsx`, `POST /projects/:id/requirements/:id/ai-review`, 규칙 `services/requirementAi.ts`(후보 밖의 것·원문에 없는 인용·새 수치를 거른다). 품질은 `scripts/eval_requirement_ai.ts`로 잰다.
- 문서·검토회의 도우미(본문 초안·절 점검·변경 요약·변경 영향·예상 질문·문서 간 모순): `services/documentAi.ts`, 공통 부분 `services/aiCommon.ts`(문서의 글 읽기는 `documentText.ts`), 라우트는 요구사항 검토와 함께 `routes/ai.ts`.
- 작성 도우미(시험 명세 초안·원문에서 요구사항 뽑기·SW 요구사항 도출·함수 설명·머리글 맞추기·문서에 묻기·캡션·사유·용어): `services/requirementDraftAi.ts`(요구사항·시험 자료), `askDocumentsAi.ts`(묻기), `authoringAi.ts`(나머지). 원문(한글·PDF·붙여넣기)과 소스 코드는 AI 없이 `services/sourceText.ts`·`codeReader/`가 읽고 저장하지 않는다(`routes/sourceText.ts`).
- LLM을 쓰는 라우트는 `routes/aiRespond.ts`의 `respond`(모양이 다르면 `withLlm`)를 쓴다: 한 번에 하나씩 줄을 세우고(사용자마다 3건), 부를 때마다 설정을 다시 확인하고, 사용자가 떠나면 끊는다. 화면은 `lib/useAi.ts`의 `useAiRequest`·`aiPost`로 부른다.

## 도식 이미지 내보내기
- 블록마다 `GET /blocks/:id/diagram-image?format=svg|png`, 프로젝트 홈 "도식" 카드(`web/src/pages/project-home/DiagramsCard.tsx`)는 `GET /projects/:id/diagrams`(목록)·`…/diagrams/export`(zip).
  구현 `services/diagramExport.ts`, 라우트 `routes/diagramExport.ts`, 모두 읽기 권한(READ).
  기준은 최신 저장본(버전 확정과 무관).
- PNG는 저장된 SVG(화면·PDF와 같음)를 `svgToPrintPng`로 본문 폭 155mm·300dpi로 그리고 pHYs로 해상도를 기록한다.
  SVG 파일은 저장된 SVG 그대로다(글자가 foreignObject인 옛 그림만 다시 그린다 — PowerPoint·한글 등에서 안 보인다).
  Mermaid 설정은 서버 `MERMAID_CONFIG`(`diagramRender.ts`)와 웹 `lib/mermaidConfig.ts`를 같게 둔다(시험이 확인).
- 렌더링 페이지는 `diagramRender.ts`의 `withPage`로만 연다: 서버 전체 동시 실행 한도(`DIAGRAM_RENDER_CONCURRENCY`, 기본 3)와 data: 외 네트워크 요청 차단(도식의 http 이미지 주소로 서버가 접속하지 않게).
  일괄 zip은 사용자마다 한 번에 하나, 연결이 끊기면 중단, PNG 세로 10,000px 상한.

## SDD 목차 자동 생성 (CSC/CSU)
- `server/src/services/unitSections.ts`의 `syncUnitSections`가 등록한 CSC/CSU로 SDD의 3.2.2.x·4.1.x 절을 만든다(구성 변경 시 `refreshStructureBlocks`, 문서 생성 시 `autoPopulateStructureSection`, SDD를 열 때).
  2022-6호는 4.2.2.x·5.x이고, 마지막 CSC 다음 번호에 인터페이스 절(원안 5.XX)도 함께 만든다.
  자동 절은 `document_sections.generated_kind`가 채워지고 목차에서 수정·삭제 불가(`AUTO_SECTION_MESSAGE`).
  사람이 쓴 절·확정본에 든 절은 지우지 않으며, 확정본이 있으면 번호를 고정한다.

## 작성 진도(%)
- `server/src/services/progress.ts`(순수 함수 `blockState`·`sectionState`·`percentOf` + `loadProjectProgress`), 라우트 `routes/progress.ts`.
  규칙은 매뉴얼 2.5. "사람이 고친 블록"은 리비전의 `author_id`(서버가 로그인 사용자로 기록, 요청 본문의 authorId는 무시) 또는 revision_no>1로 판별한다 — 양식 예시를 처음 넣는 시드 리비전은 저자가 없다.

## 한글(HWPX)·Word 내보내기
- 구조·검증 상태·미확인 가정은 `docs/design/export-office.md`.
  문서 모델은 `server/src/services/docExport/model.ts`, 출력은 `docx.ts`·`hwpx.ts`, 문서 모두 내려받기(zip)는 `bulk.ts`(`GET /projects/:id/documents-export?format=`, 한도 1회).
  HWPX 앞부분은 샘플 서식 조각(`server/assets/hwpx/<코드>/`, 2022-6호는 `2022/<코드>/`, `hwpxTemplate.ts`가 채움)이고, 조각은 `reference/format/<판>/*.hwpx`에서 `python3 -I server/scripts/build_hwpx_templates.py`로 다시 만든다.
  서식이 바뀌면 `reference/format/`의 .hwpx를 갱신한 뒤 재생성한다.
- 일반보고서(기관 보고서 작성요령 별지 제1호, `reportHwpx.ts`·`reportNumbers.ts`·`reportForm.ts`): 서식은 내부 규정이라 저장소에 올리지 않는다(`server/report-form/`, `reference/format/report/`에서 `python3 -I server/scripts/build_report_form.py`로 만든다, 둘 다 `.gitignore`).
  서식이 없으면 메뉴를 숨기고 404다. 보고서 고유 값은 빈칸(`REPORT_BLANKS`), 본문 번호는 "본 문서의 N"만 바꾸고 나머지는 `checkReport`로 알린다.
  시험·e2e는 시험용 서식(`server/test/reportForm.ts`)을 쓴다.

## 데모 프로젝트 "해안감시체계 시연(2024-6호)"·"(2022-6호)"
- 검토회의 흐름대로 진행된 가상의 사업(착수 → SRR → SFR → SSR → PDR 완료, CDR 준비 중)을 적용 규정마다 하나씩 만든다: 서버를 띄운 뒤 `cd server && npm run seed:demo`.
  두 데모는 같은 자료이고 서식과 시험 문서(2022는 STP·STD 작성 중, STR 작성 전, SVD는 SPS에 포함)만 판을 따른다. 장비 id·식별자가 서버 전체에서 유일해야 해서 2022 데모는 장비 id `CSS22-*`, 약어 `SRV22`·`CON22`를 쓴다(`demoCscis`).
  회의마다 그때 확정하는 문서를 Ver 1.0으로 확정하고(SDP·SSRS·SSDD·SRS·IDD·SDD) 요구사항 기준선(SRR·SSR·PDR)을 남긴다.
  PDR 뒤의 변경(CSU 할당, 요구사항 수정·추가)과 작성 중 문서(SDD·STD·SCS)가 있고, 검토회의 준비도는 회의마다 다르게(준비됨·경고·미비) 나오도록 자료를 일부러 비워 둔다.
  다시 실행하면 같은 이름 프로젝트(판을 나누기 전 이름 "해안감시체계 시연" 포함)를 지우고 새로 만든다.
- 데모 사용자 4명(`css.*@example.com`, 작성 1·보기 3, 비밀번호 `demo-pass-1234`)을 만들어 참여자로 등록하고, 문서마다 작성자·검토자·승인자 명단을 이들의 프로필로 채운다(`DEMO_USERS`의 `signs`·`docs`). 이미 있는 사용자는 재사용한다.
- 구현: `server/src/demo/demoProject.ts`(HTTP API로 만들어 서버 규칙을 그대로 거침, 회의별 자료는 같은 파일의 `SYSTEM_REQUIREMENTS`·`SW_REQUIREMENTS`·`SCHEDULE`·`tailoringOf`, 장절번호는 2024 서식 기준을 `chapterIn`으로 바꾼다), 테스트 `server/test/demo.test.ts`(두 판 모두, 전체 `npm test`에 포함). 매뉴얼 캡처(`web/scripts/manual-screenshots.mjs`)는 2024-6호 데모로 찍는다.
  양식 예시의 [자리표시자] 값은 같은 파일의 `LABEL_VALUES`에서 고친다.
  탑재 SW 자료(디바이스 정보·외부 라이브러리)는 같은 파일의 `DEVICE_INFO`·`EXTERNAL_LIBRARIES`.
  서버 기능을 바꿔 데모 시험이 깨지면 데모 자료(준비도·기준선 기대값)도 함께 맞춘다.

## 사용자 · 권한
- 사용자 관리(`/users`, 화면 `/admin/users`)는 관리자 전용이고, 계정은 삭제 대신 비활성화한다.
  새 비밀번호는 8자 이상.
- `requireAuth`는 매 요청마다 DB에서 활성 여부와 현재 역할을 확인한다(비활성화·역할 변경이 기존 토큰에 즉시 적용).
  관리자 전용 라우트는 `requireAdmin`을 쓴다.
- 접근 통제: 모든 `/api/v1` 요청은 `server/src/access.ts`의 `RULES`(경로 → 프로젝트·필요한 능력)로 분류되고 `authorize`가 검사한다.
  새 라우트를 추가하면 RULES에 넣어야 한다(없으면 403, `test/access.test.ts`가 등록된 모든 라우트의 분류 여부를 검사).
  새 라우터 파일은 `server/src/routes/index.ts`의 `API_ROUTERS`에 등록하고(앱과 시험이 같은 목록을 쓴다), `api/openapi.yaml`에도 경로를 추가한다(`test/owasp.test.ts`가 명세와 라우트의 불일치를 검사).
  화면의 API 타입은 명세의 `components.schemas`에서 만든다(`cd web && npm run gen:api` → `web/src/api/schema.gen.ts`, 손으로 고치지 않는다, `check:api`가 verify·CI에서 검사). 응답 모양을 바꾸면 스키마를 고치고, `test/apiSchemas.test.ts`가 응답 스키마가 있는 GET을 실제 응답과 대조한다.
  역할은 작성(AUTHOR)·보기(REVIEWER)·관리자(ADMIN), 능력은 READ·EDIT·CREATE_PROJECT뿐이다. 권한표는 `server/src/permissions.ts`(화면은 `GET /permissions`와 `GET /projects/:id/access`로 읽는다).
  계정 역할과 문서의 작성자·검토자·승인자 명단은 별개다.
- 프로젝트는 `project_members`에 있는 사람만(전체 관리자 제외) 보고, 참여자별로 프로젝트 안의 역할을 따로 줄 수 있다.
  중요한 동작은 `audit_logs`에 남는다(`services/audit.ts`, 자동 기록 목록은 `services/auditTrail.ts`의 TRAIL).
- 로그인 보안: 연속 5회 실패 시 15분 잠금, 비밀번호 변경·초기화 시 `token_version`을 올려 기존 토큰 무효화.

## 화면 디자인 (KRDS)
- 전 화면이 KRDS(github.com/KRDS-uiux/krds-uiux)를 공식 소스 그대로 따른다.
  현황·확장·미대조 항목은 `docs/design/krds-compliance.md`.
- 공식 토큰은 `web/src/styles/krds-tokens.css`(원본, 고치지 않는다).
  앱 색 변수 `--color-*`는 `krds-semantic.css`(자동 생성: `python3 -I web/scripts/build-krds-semantic.py`, 라이트), 크기·간격·글자는 `tokens.css`(`--space-*`, `--fs-*`, `--font-*`, `--control-*`), 컴포넌트 규격은 `base.css`·`krds.css`.
  16진수·rgb·글자 크기 숫자·원시 팔레트를 CSS/TSX에 직접 쓰지 않는다 — `cd web && npm run check:krds`가 검사한다.
- 글자 크기·굵기는 KRDS 규격 그대로.
  서체는 KRDS 표준 서체 Pretendard GOV(`web/public/fonts`, KRDS 이용약관)를 로컬로 쓴다.
  외부 CDN은 쓰지 않는다(폐쇄망).
  공식 아이콘은 `web/public/krds-icons`.
- 버튼 위계: `btn-primary`/`btn-secondary`/`btn-tertiary`/`btn-text`(텍스트형)/`btn-ghost`(링크형)/`btn-danger`(공식에 없는 확장).
  머리는 공식 헤더 구성(로고·`btn-navi` 동작 버튼 / 주 메뉴, 로그인 사용자는 나의 메뉴 드롭다운 `AccountMenu`), 드롭다운은 `lib/useDropdown.ts` + `krds-drop-wrap`.
  고대비("선명한 화면") 모드는 두지 않는다(데스크탑에서만 쓰는 도구, 사용자 결정).
- 접근성 규칙: 입력에는 레이블(placeholder로 대신하지 않음)·`aria-invalid`·`aria-describedby`, 오류 알림은 `role=alert`/안내는 `role=status`, 표 머리글은 `scope="col"`, 모달은 `components/Modal.tsx`(role=dialog, 포커스 이동·복귀, Esc, 오른쪽 위 X 닫기), 화면마다 고유한 제목과 본문 포커스 이동(`AppShell`), 건너뛰기 링크, 공식 포커스(흰 2px + 기본색 4px).

## 보안 규칙 (시큐어 코딩)
- 점검 결과와 남은 위험은 `docs/security/security-review.md`.
  파일은 공개 경로로 두지 않는다: 이미지는 `services/uploads.ts`로 내용 검증 후 저장하고 `GET /assets/:name`(참여자 확인)으로만, 내보내기 PDF는 `GET /exports/:id/file`(요청자 확인)으로만 내려보낸다.
- 새 라우트는 `access.ts` RULES에 분류를 넣고 `routes/index.ts`·`api/openapi.yaml`에 등록한다.
  라우터는 `Router({ caseSensitive: true })`로 만든다(규칙이 경로의 대소문자를 구분하므로 라우터도 같아야 한다, `test/securityRegression.test.ts`).
  요청으로 받은 장비·문서 등의 id는 저장 전에 같은 프로젝트의 것인지 확인하고(`services/ownership.ts`), 프로젝트 이전 파일의 payload는 `prepareImportedPayload`를 거친다.
  사람이 정하는 식별자는 `schemas.ts`의 `idSchema`, 장절번호는 `chapterNoSchema`로 받고, 화면은 주소에 넣을 때 `encodeURIComponent`를 쓴다.
  UPDATE의 SET 절은 `http.ts`의 `updateSet`, 내려받기 파일 이름은 `attachment`, 동시 실행 제한은 `services/concurrency.ts`를 쓴다.
  5xx 응답에는 원문 오류를 싣지 않는다.
  서버 로그는 `console.*` 대신 `logger.ts`의 `log`(JSON 한 줄, 요청 id `X-Request-Id`, 비밀 이름의 필드는 가림)를 쓰고, 오류는 `errField(err)`로 넣는다. 명령줄 도구는 `setLogFormat("text")`.
  올린 글·코드를 훑는 일은 `services/readerThread.ts`의 `runReader`(시간·메모리 제한 스레드)로, 외부 프로그램은 `services/toolProcess.ts`의 `runTool`로 한다(서버 프로세스에서 하면 조작한 입력 하나로 전체가 멈춘다). 스레드에서 돌 함수는 `readerTasks.ts`에 넣고 DB·HTTP 모듈을 부르지 않는다.
  엑셀은 `services/excel.ts`(`readDataRows`·`readTable`·`readSheets`, 읽기 스레드)로만 읽는다(라우트에서 ExcelJS로 직접 열지 않는다).
  multer에는 `uploadLimits`를 쓰고, 큰 파일은 사용자별 동시 실행 확인(`createExclusive`) 안에서 `receive`로 받는다(`services/uploads.ts`).
  동적 SQL에는 사용자 입력을 문자열로 붙이지 않고 파라미터를 쓴다.
  문서 HTML에는 스크립트·외부 자원을 넣지 않는다(CSP 메타).
- 운영 전: HTTPS(리버스 프록시) 뒤에 두고 `TRUST_PROXY`(예: `1`, 설정하면 HTTPS 응답에 HSTS), `NODE_ENV=production`, 32자 이상 `JWT_SECRET`을 설정한다.
  내보내기·AI 도식 초안의 사용자별 한도는 `HEAVY_RATE_MAX`(기본 5분 30회), PDF 동시 생성은 `PDF_RENDER_CONCURRENCY`(기본 2), 비밀번호 변경 시도는 `PASSWORD_CHANGE_RATE_MAX`(기본 5분 10회), 받는 주소는 `HOST`(`run-dev.sh` 기본 127.0.0.1).
  OWASP 점검표는 `docs/security/owasp-review.md`.
