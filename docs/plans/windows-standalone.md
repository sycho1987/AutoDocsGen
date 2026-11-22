# Windows standalone 데모

> Windows 포터블 데모는 `windows` 브랜치에서 관리한다.
> 이 문서는 `main`에서 본 현재 상태와 남은 일만 적는다.
> 패키지 구성·검증 결과·Windows에서 찾은 문제는 `windows` 브랜치의 `docs/windows-standalone.md`에 있다.

## 1. 목표
- Windows PC(삼성 갤럭시북3 프로)에서 **설치 없이** 더블클릭으로 서비스를 띄워 시연한다.
- 대상 PC는 완전 폐쇄망(설치 단계도 인터넷 없음)으로 가정한다.
  Chrome 또는 Edge만 설치되어 있으면 된다(도식·PDF·PPTX, `services/chrome.ts`가 표준 설치 경로를 찾는다).

## 2. 브랜치 운영
- 메인 DB는 PostgreSQL이고, 데모는 같은 구조의 SQLite(`db/schema.sqlite.sql`)를 쓴다.
  두 스키마가 같은지는 `main`의 시험(`schemaParity.test.ts`)이 확인한다.
- `windows` 브랜치는 `main`에 합치지 않는다.
  `main`의 변경을 `windows`로 가져오는 방향만 쓴다.
- `windows`에만 있는 것: `scripts/package-windows.ps1`(PowerShell 7+, 빌드 PC는 인터넷 필요), `scripts/windows-demo-templates/`(`run-demo.bat`·`reset-demo.bat`·`README.txt`·`tools/`), `start.ps1`·`run-dev.ps1`.
- 패키지(`AutoDocsGen-Demo.zip`)에는 포터블 Node·Python, 빌드한 서버·웹, 기본 시드와 데모 프로젝트를 미리 채운 SQLite 파일(`autodocsgen.sqlite3`, 복원용 `autodocsgen.seed.sqlite3`)이 들어 있다.
  `db/schema.sqlite.sql`도 들어 있어, 서버가 이전 버전의 SQLite 파일을 열면 빠진 표·칸을 스스로 더한다(`server/src/sqliteUpgrade.ts`).

## 3. 남은 일
1. `main`을 `windows`로 가져온다(`main`이 앞서 있다).
   `main`의 문서는 `docs/` 아래 종류별 폴더에 있으므로, `windows`의 `docs/windows-standalone.md`는 내용을 이 문서(`docs/plans/windows-standalone.md`)로 옮긴다.
2. 데모 "해안감시체계 시연"으로 패키지를 다시 만든다.
   패키징 스크립트는 `server/scripts/seed_demo_project.ts`를 그대로 실행하므로, 안내 문구의 "검증용 프로젝트"만 고친다.
3. Windows PC에서 패키지를 만들고 `run-demo.bat`을 실제로 더블클릭해 확인한다(`/health`, 로그인, 데모 프로젝트, PDF 내보내기, `tools/smoke-test.bat`).
4. 서버 시험을 Windows에서 돌려 경로·줄바꿈·Chrome 경로 차이로 인한 실패가 없는지 본다.
   PostgreSQL이 없는 PC이므로 `cd server && npm run test:sqlite`(데모가 쓰는 SQLite로 같은 시험)를 쓴다.

## 4. 주의
- 개발 계정 `dev@autodocsgen.local` / `dev1234`, 데모 사용자 비밀번호 `demo-pass-1234`는 개발·시연 전용이다.
- `JWT_SECRET`은 실행할 때마다 새로 만든다(고정 비밀값을 zip에 넣지 않는다).
- `reference/format/`, `reference/guide/`, 기관 로고 원본, `server/.env`, `server/uploads`는 저장소와 패키지에 넣지 않는다.

## 5. 새 세션 시작 방법
1. Windows PC에서 저장소를 받고 `windows` 브랜치로 바꾼다.
   `CLAUDE.md`가 자동으로 로드된다.
2. 이 문서, `windows` 브랜치의 Windows 문서, `docs/status/progress.md`를 읽는다.
3. 3장의 순서대로 진행하고, 범위가 바뀌면 먼저 사용자에게 묻는다.
