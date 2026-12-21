# Windows 설치판

> Windows PC에 설치 파일 하나로 설치해 쓰는 판의 구성·빌드·한계를 적는다.
> 설치판은 `windows` 브랜치에서만 관리한다. `main`의 변경을 `windows`로 가져오는 방향만 쓰고, `windows`를 `main`에 합치지 않는다.
> `main`은 기능 개발의 기준(맥북의 Claude Code에서 작업)이므로 `windows` 쪽 작업에서는 `main`을 고치거나 푸시하지 않는다.
> `windows`에서는 `main`을 합쳐 오고, Windows 실행 환경에 필요한 것(설치판·실행 스크립트·Windows에서만 드러난 문제)만 고친다.
> 쓰는 사람을 위한 안내는 [../manual/windows-install.md](../manual/windows-install.md), 지난 일·결정의 경위는 [../status/history.md](../status/history.md)에 있다.

## 1. 목표와 방식
- Windows PC에서 Node·PostgreSQL·Python 없이 설치 파일 하나로 설치해 쓴다.
  인터넷이 없어도 동작한다(폐쇄망 전제, 외부 CDN 없음).

| 항목 | 방식 |
|---|---|
| 형태 | **설치형** (Inno Setup 6) |
| 설치 범위 | **현재 사용자만**(관리자 권한 불필요): `%LOCALAPPDATA%\Programs\AutoDocsGen` |
| 빌드 위치 | **GitHub Actions**(`windows-latest`) — 누가 빌드해도 같은 결과, 개발 PC가 없어도 된다 |
| 내보내기 | **모두 허용**(PDF·한글·Word·발표자료·도식 이미지). PDF·도식은 Windows에 기본으로 있는 Edge(또는 Chrome)를 쓴다 |
| 데모 데이터 | 빌드할 때 **그 버전의 데모 프로젝트 "해안감시체계 시연"(2024-6호·2022-6호 두 개)**(매뉴얼 부록 C)을 `seed_demo_project.ts`로 만들어 넣고, 처음 실행할 때 데이터 폴더로 복사한다. 이후 실행·업데이트에서는 데이터를 지우지 않으므로, 예전 설치에서 쓰던 데모를 새 데모로 바꾸려면 시작 메뉴 **데모 데이터로 되돌리기**를 쓴다 |

## 2. 구성
| 파일 | 역할 |
|---|---|
| `packaging/windows/build.mjs` | 의존성 설치·빌드 → 서버 운영 의존성만 스테이징 → 데모 DB 생성(임시 서버에 `seed_demo_project.ts`) → 공식 Node(Windows x64) 내려받기·SHA-256 확인 → rhwp(Windows x64, 한글 문서 가져오기) 릴리스 내려받기·SHA256SUMS 확인 → Inno Setup 컴파일 |
| `packaging/windows/AutoDocsGen.iss` | 설치 스크립트: 사용자 단위 설치, 시작 메뉴(시작·종료·데모로 되돌리기·데이터 폴더·제거), 바탕 화면 바로가기(선택), 업데이트 전에 실행 중인 서버 끄기 |
| `packaging/windows/launcher/launcher.js` | 설치된 `node\node.exe`로 실행: `start`·`stop`·`reset-demo`·`status` |
| `packaging/windows/smoke.mjs` | 설치한 프로그램을 띄워 아이콘·데모 프로젝트·내보내기(한글·Word·PDF)·검토회의 발표자료·한글 문서 가져오기(rhwp) 미리보기·원문 읽기(PDF)·소스 코드 읽기(별도 스레드)·도식 PNG/zip·관리자 자기 비밀번호 초기화 거부·종료·데모 되돌리기를 확인 |
| `packaging/windows/make_icon.py`, `assets/AutoDocsGen.ico` | 바로 가기·설치 파일·제거 목록의 아이콘. 국방과학연구소 엠블럼(`web/public/favicon.png`) 안쪽에 흰 원을 깔아 여러 크기(16~256px)의 .ico로 만든다(`python3 -I packaging/windows/make_icon.py`, Pillow 필요). 엠블럼이 바뀌면 다시 만든다 |
| `.github/workflows/windows-installer.yml` | 위 순서로 빌드 → 조용히 설치 → `smoke.mjs` → 제거 확인 → (배포판이면 GitHub Release에 올림) → 설치 파일을 Artifacts로 올림(3일, 배포판일 때는 용량 한도로 실패해도 빌드는 성공) |

설치 폴더와 데이터 폴더는 나눈다.

| 위치 | 내용 |
|---|---|
| `%LOCALAPPDATA%\Programs\AutoDocsGen` | 프로그램: `node\`(번들 Node v24.22.1), `server\`(dist·assets·운영 의존성·`tools\rhwp-v0.8.7\rhwp\rhwp.exe`), `web\dist`, `launcher\`, `demo\`(설치 때 데모 데이터), `db\schema.sqlite.sql`(업데이트 때 스키마 자동 보강 기준), `VERSION` |
| `%LOCALAPPDATA%\AutoDocsGen` | 데이터: `autodocsgen.sqlite3`, `uploads\`, `config.json`(포트·JWT 비밀키), `logs\server.log`, `server.pid`, `backup-날짜\`(되돌리기 전 데이터). 제거·업데이트해도 남는다 |

런처가 서버에 주는 설정: `NODE_ENV=production`, 설치마다 임의로 만든 `JWT_SECRET`(설치 파일에는 없다), `DB_DRIVER=sqlite`, `HOST=127.0.0.1`(이 PC에서만 접속, 방화벽 확인 창 없음), `PORT`(기본 3001, `config.json`에서 바꿈).
포트를 다른 프로그램이 쓰고 있으면 로그에 안내를 남기고 메모장으로 연다.

## 3. 빌드와 설치
- **빌드**: GitHub의 Actions → "Windows 설치 파일" → Run workflow(브랜치 `windows`)(또는 `v`로 시작하는 태그를 올림).
  끝나면 실행 화면의 Artifacts에서 `AutoDocsGen-Setup.zip`(안에 `AutoDocsGen-Setup-<버전>.exe`)을 받는다(GitHub에 로그인한 저장소 권한자만, 3일 보관).
  Artifacts는 저장소의 Actions 저장 용량 한도를 쓰고, 지운 뒤에도 사용량은 6~12시간 이상 지나야 다시 계산된다. 한도에 걸리면 시험용 빌드는 실패하지만 배포판은 Release에 먼저 올리므로 막히지 않는다.
  오래 보관하거나 권한 없는 사람에게 주려면 아래 배포판(GitHub Release)으로 올리거나 기관 배포 경로로 옮긴다.
  버전은 `server/package.json`의 버전 + 실행 번호(예: `0.9.0.12`).
  워크플로는 패키징 파일(`packaging/windows/**`)이나 워크플로 파일이 바뀐 푸시에서만 자동으로 돈다. 앱 기능만 바뀌면 **Run workflow**로 다시 빌드해야 새 기능이 설치 파일에 들어간다.
- **배포판(GitHub Release)**: Actions → "Windows 설치 파일" → Run workflow에서 **release**를 켜고 돌리면, 설치·기능 확인을 통과한 설치 파일을 GitHub Release에 올린다.
  태그와 릴리스 이름은 설치 파일 버전이다(태그 `windows-v<버전>`, 예: `windows-v0.13.1.11`, main의 `v<버전>` 태그와 겹치지 않게 `windows-`를 붙인다). 태그는 그 빌드의 `windows` 커밋에 달린다.
  Release는 Artifacts(3일)와 달리 지워지지 않으므로, 쓰는 사람에게 주는 설치 파일은 Release의 것을 쓴다.
- **설치**: 설치 파일 실행 → 다음 → 설치.
  코드 서명이 없어서 처음에 "Windows의 PC 보호"가 뜨면 "추가 정보 → 실행"을 누른다.
- **처음 로그인**: `dev@autodocsgen.local` / `dev1234`(로그인 후 비밀번호를 바꾼다), 역할별 데모 사용자(`css.*@example.com`)는 비밀번호 `demo-pass-1234`(매뉴얼 부록 C).
- **Windows 개발 PC에서 실행**: 저장소의 `.\start.ps1`·`.\run-dev.ps1`(PowerShell, `start.sh`·`run-dev.sh`와 같은 역할)로 설치 파일 없이 띄운다. Node가 설치되어 있어야 한다.
- **다른 OS에서 점검**: `node packaging/windows/build.mjs --stage-only`로 스테이징까지 만들고 `node packaging/windows/smoke.mjs packaging/windows/out/stage/app`으로 확인한다(이 경우 better-sqlite3는 그 OS용이라 설치 파일로 쓰지 않는다. rhwp는 받지 못하면 건너뛰고 smoke도 그 항목을 건너뛴다).
- **사용자 안내**: 설치 파일과 함께 [Windows 설치·사용 안내](../manual/windows-install.md)(`docs/manual/AutoDocsGen-Windows-설치사용안내.pdf`)를 배포한다.

## 4. 남은 일과 한계
- **실제 PC 확인**: 갤럭시북 등에서 설치·시작 메뉴·브라우저 열림·한글 파일 이름 내려받기·한글 문서 가져오기 화면·제거를 확인한다(GitHub Actions의 설치 시험은 화면 없이 API로만 확인한다).
- **업데이트와 데이터 구조**: 업데이트해도 데이터 폴더는 그대로 쓴다.
  새 버전의 서버는 SQLite 파일을 열 때 `db/schema.sqlite.sql`(설치 폴더에 들어 있음)과 비교해 빠진 표·칸·인덱스를 더한다(`server/src/sqliteUpgrade.ts`).
  칸의 형식·CHECK 조건이 바뀌는 변경은 고치지 못하므로, 그런 버전으로 올릴 때는 프로젝트 이전(zip)으로 옮기거나 "데모 데이터로 되돌리기"를 쓴다([project-transfer.md](project-transfer.md)).
- **코드 서명 없음**: SmartScreen 경고가 뜬다.
  기관 배포라면 서명 인증서를 정해 빌드에 넣는다.
- **기관 일괄 배포(MSI)**: 필요하면 WiX로 MSI를 따로 만든다(지금은 Inno Setup exe).
- **AI 도식 초안**: Ollama는 넣지 않는다.
  같은 PC에 Ollama를 설치하면 그대로 쓴다(없으면 그 기능만 안내가 나온다).
- **개발 계정**: 설치판에도 `dev1234` 관리자 계정이 들어 있다(데모 데이터).
  시연이 아닌 실제 사용이면 처음 로그인 후 바꾼다.

## 5. 저장소에 없어서 따로 챙길 것
- 참고 자료 `reference/`(양식·가이드·기관 로고 원본, `reference/README.md`만 저장소에 있다)는 `.gitignore`로 빠져 있다.
  설치판에는 필요 없다(로고·서체는 `web/public`, 한글 서식 조각은 `server/assets/hwpx`에 들어 있다).
