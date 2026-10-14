# Windows standalone 데모

> 상태: **완료** (2026-10-14). 완전 폐쇄망(설치 단계에서도 인터넷 불가) 전제로 재구성했다.

## 1. 목표와 확정한 방향
- Windows PC(삼성 갤럭시북3 프로, 연구소 업무용)에서 **설치 없이** 더블클릭으로 서비스를 띄워 시연한다.
- 대상 PC는 **완전 폐쇄망**(설치 단계도 포함해 인터넷 전혀 불가)으로 가정한다 — Node.js·Python 런타임과
  모든 npm/pip 의존성을 패키지 안에 전부 동봉하고, 대상 PC는 **Chrome 또는 Edge만** 이미 설치돼 있으면
  된다(다이어그램 렌더링·PDF·PPTX 내보내기에 필요, `services/chrome.ts`가 Chrome/Edge 표준 설치 경로를
  자동으로 찾는다).
- Python은 서버 실행 자체에는 필요 없다(`server/scripts`의 개발 도구 — HWPX 재생성·분류표 생성·스모크
  테스트 — 에만 쓰인다). 다만 "완전 폐쇄망이라 나중에 아무것도 못 받는다"는 전제 아래, 개발 도구까지 그
  PC에서 쓸 수 있도록 lxml·openpyxl까지 설치한 포터블 Python도 동봉했다.
- 데모 데이터는 기본 시드(문서 종류·절 규칙)뿐 아니라 **검증용 프로젝트(`npm run seed:demo`)까지
  패키지 안의 SQLite 파일에 미리 채워서** 압축만 풀면 바로 둘러볼 수 있게 했다.

## 2. 패키징 결과물
- 재생성 스크립트: `scripts/package-windows.ps1` (PowerShell 7+). 실행하면 `dist-portable/`에 모아
  `AutoDocsGen-Demo.zip`으로 묶는다. **이 스크립트를 실행하는 PC(빌드 머신)는 인터넷이 필요**하다(Node·
  Python 런타임과 pip 패키지를 내려받음) — 완전 폐쇄망이 필요한 쪽은 "실제로 데모를 실행할 PC"뿐이다.
- `.bat`·README 템플릿은 `scripts/windows-demo-templates/`에 저장소로 보관한다(이전에는 저장소에 없어서
  2026-10-14 정리 때 함께 지워졌었다 — 이번에 다시 만들면서 재발하지 않도록 저장소에 넣었다).
- 패키지 구성:
  ```
  AutoDocsGen-Demo.zip
    node/                 포터블 Node.js (win-x64, v24.21.0) — npm/npx 포함
    python/                포터블 Python(embeddable, v3.12.7) + pip + lxml + openpyxl
    server/
      dist/                tsc 빌드 결과(실행용)
      src/                  TypeScript 원본(재빌드·재시드용 — tools/rebuild.bat이 씀)
      assets/hwpx/          한글(HWPX) 서식 조각(이미 완성된 것, 재생성 불필요)
      scripts/              init_sqlite.js, smoke_test.py, build_hwpx_templates.py 등
      node_modules/         서버 의존성 전체(devDependencies 포함 — ts-node/typescript로 재빌드 가능)
      autodocsgen.sqlite3        실행 중 쓰는 DB(기본 시드 + 검증용 프로젝트로 미리 채움)
      autodocsgen.seed.sqlite3   위 파일의 원본 사본(reset-demo.bat이 복원할 때 씀)
    web/                    vite 빌드 결과(정적 파일)
    db/                      schema.sql·schema.sqlite.sql(참고용)
    run-demo.bat             실행(포트 3001, 브라우저 자동 실행, JWT_SECRET은 매번 새로 생성)
    reset-demo.bat           autodocsgen.seed.sqlite3로 복원(확인 프롬프트 있음)
    tools/
      smoke-test.bat         (서버가 켜진 상태에서) 번들 Python으로 전체 기능 스모크 테스트
      rebuild.bat            server/src를 고쳤을 때 재빌드 + 절 규칙 재시드(DB는 보존)
    README.txt
  ```
- 확인한 크기: 약 185MB(zip), 594MB(압축 해제).

## 3. 검증 결과 (2026-10-14, 이 Windows PC에서)
- `scripts/package-windows.ps1`로 만든 패키지를 **포터블 Node로만** 기동해 `/health`·로그인·정적 프론트
  서빙·검증용 프로젝트 조회까지 확인했다.
- `tools/smoke-test.bat`(번들 Python)으로 전체 플로우(인증·테일러링·블록 4종·버전/스냅샷·검토워크플로·
  서명·추적성(CSU 포함)·형상관리·CR·PDF 내보내기·프로젝트 복제/삭제)를 패키지 안에서 그대로 통과시켰다.
- `cd server && npm test`: 처음 322개 중 3개 실패 — 전부 이번에 원인을 찾아 고쳤다(4절). 재실행 결과는
  4절 각 항목에 적어 뒀다.

## 4. 이번에 찾은 문제와 조치
1. **`test/manualDiagrams.test.ts` — Windows 체크아웃에서 예시 0개로 집계(수정 완료)**
   - 원인: `git config core.autocrlf true`인 Windows 클론은 `docs/manual/manual.md`가 CRLF로 저장되는데,
     테스트의 정규식 `` /```mermaid\n(...)``` ``가 LF만 허용해 매치가 0건이 됐다(windows-standalone.md
     5장에서 예상했던 "줄바꿈(CRLF)으로 인한 시험 오류"가 실제로 발생한 사례).
   - 조치: 정규식을 `` /```mermaid\r?\n(...)``` ``로 수정. `.gitattributes`로 해당 파일을 LF 고정하는 방법도
     있으나, 테스트 쪽을 고치는 게 더 일반적인 방어라 이 방식을 택했다.
2. **`server/scripts/smoke_test.py` — 절별 내용 제한(2026-10-13 도입)과 맞지 않아 실패(수정 완료)**
   - 원인: SDP 1.1(적용범위)이 `content_lock: FIXED`로 블록 추가가 막혔는데, 스모크 테스트는 여전히
     TEXT·IMAGE 블록을 1.1에 추가하려고 해서 409로 실패했다. 내용 제한 기능이 들어올 때 이 스크립트가
     같이 갱신되지 않았던 것으로 보인다(macOS에서는 이 경로를 그 이후로 돌려보지 않았을 가능성).
   - 조치: 잠기지 않은 1.2로 대상을 옮김(`section_11` 변수 제거). 이제 전체 스모크가 끝까지 통과한다.
3. **`test/pdf.test.ts` — "캡션은 첫 쪽에만 나온다" 검증 실패(원인 확인·수정 완료)**
   - 증상: 80행짜리 긴 표를 여러 쪽에 걸쳐 찍을 때, 캡션("행이 많은 표")이 표의 첫 데이터 행과 같은
     쪽에 없는 것으로 나왔다.
   - 실제 원인(디버그 덤프로 확인): **쪽 나눔은 정확했다** — 캡션과 FUNC-001 모두 같은 쪽(9쪽)에 있었다.
     문제는 테스트의 문자열 비교 쪽에 있었다: pdf.js가 캡션 글자를 쪽 배치에 따라 "9. 행이"/"많은"/"표"처럼
     여러 조각(item)으로 쪼개 돌려주는데, 테스트가 그 조각들을 공백 하나로 이어붙인 뒤(`items[i].join(" ")`)
     `"행이 많은 표"`와 정확히 일치하는지(`includes`)를 봤다. 조각 경계에 이미 공백이 섞여 있어 이어붙이면
     공백이 두 번 들어가므로("...행이  많은  표") 정확히 일치하지 않았던 것 — 이 테스트 파일에 이미 있는
     `squash()`(공백 전부 제거) 도우미를 이 비교에는 안 쓴 게 원인이었다. 폰트·Chrome 버전·쪽 나눔 추정과는
     무관했다(처음 세웠던 가설은 틀렸다 — 디버그로 직접 쪽 내용을 찍어 보고서야 알았다).
   - 조치: 그 비교만 `squash(pages[i]).includes(squash("행이 많은 표"))`로 바꿈. `npx vitest run test/pdf.test.ts`
     12개 전부 통과 확인.

## 5. 운영상 참고
- `run-demo.bat`은 `JWT_SECRET`을 실행마다 새로 만든다(고정 비밀값을 zip에 넣지 않는다 — 보안 규칙 준수).
  서버를 재시작하면 기존 로그인은 다시 해야 한다.
- Ollama(로컬 LLM 도식 초안)는 패키지에 포함하지 않았다(선택 기능, 없어도 나머지는 전부 동작).
- `server/scripts/build_hwpx_templates.py`는 원본 한글(.hwpx) 서식 파일(`Format/`, 저장소에 없음)이
  있어야 돌아간다 — 패키지에는 포함하지 않았고, 이미 완성된 서식 조각(`server/assets/hwpx/`)만
  들어 있어 내보내기 자체는 정상 동작한다.
- 재패키징이 필요하면(예: 서버 코드를 고친 뒤) `pwsh scripts/package-windows.ps1`을 다시 실행하면 된다
  (매번 `dist-portable/`을 지우고 새로 만든다).

## 6. 이전 분실 경위 (기록용)
- 2026-09-27에 Windows에서 처음 만든 포터블 데모(이 문서가 다루는 것과 거의 같은 설계: 포터블 Node,
  `db-sqlite.ts` 호환 계층, `WEB_DIST_DIR` 단일 포트 서빙)가 있었는데, 패키징 스크립트가 저장소에 없어서
  2026-10-14 정리 때 결과물(zip, `dist-portable/`)이 함께 지워졌다. `db-sqlite.ts`·`services/chrome.ts`
  (Edge 경로 포함) 자체는 macOS 작업에 그대로 흡수되어 지금 `DB=sqlite`의 기반으로 남아 있었지만,
  **패키징 스크립트와 `.bat` 내용은 저장소 어디에도 없어 복원할 방법이 없었다** — 이번에 다시 만들면서
  `scripts/package-windows.ps1`과 `scripts/windows-demo-templates/`로 저장소에 넣어 같은 일이 반복되지
  않게 했다.
