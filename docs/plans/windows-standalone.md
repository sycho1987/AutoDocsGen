# Windows 설치판

> Windows 설치판은 `windows` 브랜치에서 관리한다.
> 이 문서는 `main`에서 작업할 때 알아 둘 것과 남은 일만 적는다.
> 구성·빌드·한계는 `windows` 브랜치의 `docs/design/windows-installer.md`, 사용자 안내는 같은 브랜치의 `docs/manual/windows-install.md`에 있다.

## 1. 지금 형태
- Windows PC에 설치 파일 하나(Inno Setup, 현재 사용자 설치, 관리자 권한 불필요)로 설치해 쓴다.
  Node·PostgreSQL·Python이 없어도 되고, 인터넷 없이 동작한다(폐쇄망 전제).
- DB는 SQLite 파일이고(`db/schema.sqlite.sql`), 데이터 폴더는 `%LOCALAPPDATA%\AutoDocsGen`이다.
  서버가 이전 버전의 SQLite 파일을 열면 빠진 표·칸·인덱스를 스스로 더한다(`server/src/sqliteUpgrade.ts`).
- PDF·도식은 Windows에 있는 Edge(또는 Chrome)를 쓴다(`services/chrome.ts`가 표준 설치 경로를 찾는다).
- 설치 파일은 GitHub Actions(`windows` 브랜치의 `.github/workflows/windows-installer.yml`)가 빌드하고, 조용히 설치해 기능 확인(`packaging/windows/smoke.mjs`)까지 한 뒤 GitHub Release(태그 `windows-v<버전>`)에 올린다.
- 설치할 때 그 버전의 데모 프로젝트 두 개(2024-6호·2022-6호)가 들어간다.

## 2. 브랜치 운영
- `main`의 변경을 `windows`로 가져오는 방향만 쓰고, `windows`를 `main`에 합치지 않는다.
- `windows`에만 있는 것: `packaging/windows/`(빌드·설치 스크립트·런처·설치 확인), 설치판 워크플로, `start.ps1`·`run-dev.ps1`, Windows 문서.
- `main`에서 아래를 바꾸면 `windows` 쪽도 맞춰야 한다.
  - `/health` 응답: 런처(`launcher.js`)·설치 확인(`smoke.mjs`)·빌드(`build.mjs`)가 상태 코드 200을 서버가 뜬 표시로 본다(DB를 열지 못하면 503이므로 런처는 "뜨지 않음"으로 본다).
  - 서버가 실행할 때 읽는 파일·폴더(예: `server/assets/` 아래 새 폴더): 빌드 스크립트의 복사 목록에 넣어야 설치판에 들어간다.
  - SQLite에서 칸 형식·CHECK 조건이 바뀌는 스키마 변경: 자동 보강이 못 하므로 업데이트 안내가 필요하다.

## 3. 남은 일
1. `main`의 새 버전을 `windows`로 가져와 설치 파일을 다시 빌드한다.
2. 실제 PC(갤럭시북 등)에서 설치·시작 메뉴·브라우저 열림·한글 파일 이름 내려받기·한글 문서 가져오기·제거를 확인한다(Actions의 설치 시험은 화면 없이 API로만 확인한다).
3. 코드 서명이 없어 SmartScreen 경고가 뜬다. 기관 배포라면 서명 인증서를 정한다.

## 4. 주의
- 개발 계정 `dev@autodocsgen.local` / `dev1234`, 데모 사용자 비밀번호 `demo-pass-1234`는 개발·시연 전용이다. 실제 사용이면 처음 로그인 후 바꾼다.
- `JWT_SECRET`은 설치마다 런처가 새로 만든다(설치 파일에 고정 비밀값을 넣지 않는다).
- `reference/`, `server/.env`, `server/uploads`는 저장소와 설치 파일에 넣지 않는다.
