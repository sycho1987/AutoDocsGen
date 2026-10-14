# Windows standalone 데모

> 상태: **계획·인계 문서**(2026-10-14 작성). 아래 "확정된 것"만 사실이고, "미정"은 Windows PC에서 새 세션이 사용자와 정해야 한다.

## 1. 목표
- Windows PC(삼성 갤럭시북3 프로)에서 **설치 없이**(Node·PostgreSQL·Python 미설치 가정) 더블클릭으로 서비스를 띄워 시연한다.
- 인터넷이 없어도 동작한다(폐쇄망 전제, 외부 CDN 금지).

## 2. 확정된 것 (코드·저장소로 확인됨)
- **DB**: `DB=sqlite`이면 PostgreSQL이 필요 없다(`./start.sh`의 `DB=sqlite`, 서버 시험도 임시 SQLite). 데이터 파일은 `server/autodocsgen.sqlite3`.
- **서빙**: 웹·서버를 빌드하면 서버가 같은 포트(기본 3001)에서 웹을 함께 서빙한다.
- **시드**: `npm run seed`(문서 종류·절 규칙), 데모 프로젝트는 서버를 띄운 뒤 `npm run seed:demo`.
- **PDF 내보내기·도식 저장**은 시스템에 설치된 Chrome(또는 Edge)을 `puppeteer-core`로 쓴다. 번들되지 않는다.
- **Python 불필요(런타임)**: HWPX 서식 조각은 `server/assets/hwpx/`에 이미 들어 있다. Python은 조각 재생성·분류표 생성 스크립트에만 쓴다.
- **Ollama(AI 도식 초안)**: 선택. 없으면 해당 기능만 쓸 수 없다.
- 개발 계정 `dev@autodocsgen.local` / `dev1234`, 데모 사용자 비밀번호 `demo-pass-1234`는 **개발·시연 전용**.

## 3. 이전에 있었던 포터블 데모와 지워진 것
- 2026-09-27~10-10에 Mac에서 만든 `AutoDocsGen-Demo/`(포터블 Node `node/`, `server/`, `web/`, `README.txt`, `run-demo.bat`, `reset-demo.bat`)가 있었고, **2026-10-14에 정리로 삭제했다**. 이 폴더를 만든 스크립트는 저장소에 없었고, 삭제 전에 `.bat`·README 내용을 보관하지 않았다.
- 따라서 `.bat` 내용과 패키징 절차는 **복원 불가능한 미확인 사항**이다. 갤럭시북으로 복사한 사본이 있으면 거기서 `run-demo.bat`·`reset-demo.bat`·`README.txt`를 읽어 이 문서에 반영한다.

## 4. 미정 (Windows에서 정할 것)
1. 패키징: 포터블 zip(포터블 Node + 빌드 산출물, 더블클릭 실행) vs 설치형.
2. PDF 내보내기를 데모에 포함할지(포함하면 Chrome/Edge 경로 탐색에 Windows 경로 추가, 없을 때 안내 문구).
3. 시작 시 DB 초기화·시드·데모 프로젝트 생성을 자동으로 할지(`reset-demo`에 해당).
4. 패키징 스크립트를 저장소에 둘 위치(예: `scripts/package-windows.*`).

## 5. 점검할 Windows 호환 항목
- `start.sh`·`run-dev.sh`는 bash용(`lsof` 등 macOS 명령 사용). Windows용 `.bat`/PowerShell 또는 Node 런처가 필요하다.
- Chrome/Edge 경로 탐색(`C:\Program Files\Google\Chrome\Application\chrome.exe`, `Microsoft\Edge\Application\msedge.exe`, 환경변수로 지정 가능한지).
- 경로 구분자, 줄바꿈(CRLF)로 인한 스크립트·시험 오류. 한글 파일명의 유니코드 정규화(macOS 유래 NFD).
- `NODE_ENV`: production이면 32자 이상 `JWT_SECRET`을 요구한다. 데모는 실행 시 임의 생성하도록 하는 것이 안전하다(고정 비밀값을 zip에 넣지 않는다).
- `.claude/settings.json`의 허용 명령은 macOS·bash 기준이라 Windows 셸에 맞게 조정이 필요할 수 있다.
- 서버 시험은 `Chrome 없으면 건너뜀`이지만, 경로가 달라 건너뛰는지 실패하는지 확인한다.

## 6. 저장소에 없어서 따로 챙길 것
- `Format/`, `Guide/`, `ADD CI/`(기관 로고 원본): `.gitignore` 제외. 데모 실행에는 불필요(로고·서체는 `web/public`에 포함).
- `server/.env`: 새로 만든다. `server/uploads`, `server/autodocsgen.sqlite3`: 데모에서는 시드로 다시 만든다.

## 7. 새 세션 시작 방법
1. `git clone`(또는 pull)로 `main`을 받는다. `CLAUDE.md`가 자동으로 로드된다.
2. 이 문서와 `docs/progress.md`를 읽는다.
3. 4장의 미정 사항을 사용자에게 질문으로 확정한 뒤(CLAUDE.md "큰 기능은 구현 전에 범위를 질문으로 확정") 구현한다.
