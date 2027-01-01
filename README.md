# AutoDocsGen

국방 소프트웨어 산출문서(기술문서) 작성 도구.
문서의 내용만 쓰면 표지·목차·쪽번호·표/그림 번호 같은 양식은 도구가 맞춰 PDF로 내보냅니다.

![프로젝트 홈](docs/manual/images/04-project-home.png)

## 무엇을 해 주나

- 산출물 선택(테일러링): 기술문서 22종(별첨1-2) 중 필요한 문서와 절을 고르고, 필수/조건부/선택 규칙과 사유를 기록합니다.
- 공통 정보 한 번에: 사업명·모델번호·개념도·용어집 등 1장 개요를 모든 문서가 공유합니다.
- 편집: 텍스트, 표(엑셀 업로드), 이미지, 다이어그램(Mermaid).
  저장마다 리비전이 남습니다.
- 자동 생성 표·도식: CSCI/CSC/CSU 구성, 장비 계층, 인터페이스·일정·조직 표에서 구조도·간트·조직도를 자동으로 그립니다.
  직접 고친 내용은 덮어쓰지 않습니다.
- 요구사항: 체계·SW 요구사항, 설계, 시험을 검토회의(SRR~TRR) 단계별로 관리하고, 추적표와 SRS·SDD·STD·SSRS의 장절을 만듭니다.
  회의별 준비도, 요구사항 기준선, 엑셀 내려받기·올리기를 지원합니다.
- AI 도우미(선택): 도식·본문·시험 명세 초안, 제안요청서에서 요구사항 뽑기, 요구사항 검토, 소스 코드로 함수설명 채우기, 문서에 묻기 등.
  기능마다 켜고 끄며 처음에는 꺼져 있고, 제안만 하며 사람이 적용해야 저장됩니다.
- 제개정·검토: 버전 확정, 문서별 작성자·검토자·승인자 명단, 작성 규칙 점검(알려 주기만 하고 확정을 막지 않음).
- 계정 관리: 관리자 전용 사용자 관리(추가·역할·비활성화·비밀번호 초기화), 본인 비밀번호 변경.
- 내보내기: 양식을 따르는 PDF, HTML 미리보기, Word(DOCX), 한글(HWPX), 검토회의 발표자료(PPTX), 프로젝트 이전 파일(zip).
- 화면: 정부 디자인 시스템(KRDS)을 따르고, 모든 화면에 도움 패널(화면별 도움말·따라하기)이 있습니다.
- 보안: 역할별 권한과 프로젝트 참여자 접근 통제, 로그인 잠금, 감사 로그, 업로드 파일 검증과 인증된 제공.
  점검 결과는 [docs/security/security-review.md](docs/security/security-review.md).

자세한 사용법은 [사용자 매뉴얼](docs/manual/manual.md)을, 진행 현황과 남은 일은 [docs/status/progress.md](docs/status/progress.md)를 보세요.

## 기술 스택

Express 5 + TypeScript 7 · React 19 + Vite(웹) · PostgreSQL(SQLite는 Windows 설치판용) · Mermaid 13.0.0 · puppeteer-core(설치된 Chrome/Edge로 PDF·도식 렌더링) · pdf-lib · pptxgenjs · Vitest / Playwright

## 빠른 시작

이미 DB를 준비했다면 한 줄로 실행합니다(의존성 설치·빌드는 필요할 때만 자동으로 합니다).

```bash
./start.sh                # PostgreSQL / Windows 설치판과 같은 SQLite로: DB=sqlite ./start.sh
```

처음부터 설정하는 순서는 아래와 같습니다.

필요한 것: Node.js(개발은 v26에서 확인, 서버 시험은 22.12 이상), Google Chrome 또는 Edge, PostgreSQL 16 이상(시험은 이 PC의 PostgreSQL에 임시 DB를 만든다).

```bash
# 1) 의존성 설치
cd server && npm install && cd ../web && npm install && cd ..

# 2) DB 준비 — PostgreSQL을 쓰는 경우
psql postgres -f db/bootstrap.sql    # 로컬 개발용 역할/DB 생성(비밀번호는 운영에서 반드시 변경)
cp server/.env.example server/.env   # DATABASE_URL의 비밀번호를 bootstrap.sql과 맞춤
(cd server && npm run migrate)       # 빈 DB면 스키마를 만들고, 기존 DB면 남은 마이그레이션을 적용(먼저 백업)
(cd server && npm run seed)          # 문서 양식·규칙 시드

# 3) 빌드 후 실행 (웹을 서버가 함께 서빙, http://localhost:3001)
(cd server && npm run build) && (cd web && npm run build)
./run-dev.sh                    # SQLite로 띄우려면: DB=sqlite ./run-dev.sh
```

개발용 관리자 계정: `dev@autodocsgen.local` / `dev1234` — 개발 전용입니다.
운영에 쓰기 전에 반드시 바꾸세요.
운영은 HTTPS 뒤에 두고 `NODE_ENV=production`, `JWT_SECRET`을 설정해야 합니다.

### 데모 프로젝트

서버를 켠 상태에서 데모 프로젝트 "해안감시체계 시연(2024-6호)"과 "해안감시체계 시연(2022-6호)"을 만들 수 있습니다(적용 규정마다 하나씩, 2022-6호는 시험 문서가 STP·STD·STR 3종).
검토회의 흐름대로 진행된 가상의 사업(SRR·SFR·SSR·PDR을 마치고 CDR 준비 중)으로, 회의마다 확정·승인한 문서와 요구사항 기준선, 작성 중인 문서, 회의마다 다른 준비도를 볼 수 있습니다.
데모 사용자 4명(작성 1·보기 3, 문서 명단의 작성자·검토자·승인자)이 두 프로젝트의 참여자로 등록됩니다(비밀번호 `demo-pass-1234`, 목록은 명령 출력과 매뉴얼 부록 C).

```bash
cd server && npm run seed:demo
```

## 테스트

```bash
./verify.sh                           # 아래 전부(타입 검사·API 타입·lint·KRDS·웹 단위·서버 시험·e2e)를 한 번에 돌리고 결과 표를 보여 준다(--quick: e2e 제외)
cd server && npm test                 # Vitest: 임시 PostgreSQL DB와 임시 SQLite에서 차례로(하나만: npm run test:pg / test:sqlite)
cd web && npm test                    # Vitest: 웹 순수 함수 단위 시험
cd web && npm run test:e2e            # Playwright: PostgreSQL·SQLite 서버에서 같은 화면 흐름과 axe 접근성 검사(웹·서버를 먼저 빌드, 설치된 Chrome 사용)
python3 server/scripts/smoke_test.py  # 실행 중인 서버 대상 스모크 테스트
```

## 폴더 구조

```
server/   API 서버, 렌더링(PDF/HTML/PPTX), 자동 생성 규칙, 시드·테스트
web/      React 웹 앱, e2e 테스트, 매뉴얼 화면 캡처 스크립트
db/       스키마(PostgreSQL 메인, SQLite는 같은 구조)와 PostgreSQL 마이그레이션
api/      OpenAPI 명세
docs/     매뉴얼, 현황·이력, 규칙, 설계, 보안, 계획, 공유 자료
reference/ 양식·가이드 원본(저장소 제외, README만)
```

문서 안내는 [docs/README.md](docs/README.md), 개발 규칙·명령 요약은 [CLAUDE.md](CLAUDE.md)에 있습니다.

## 저장소에 포함하지 않은 것

- 국방 기술문서 양식 파일과 작성 가이드(`reference/format/`, `reference/guide/`)와 기관 로고 원본(`reference/ci/`).
  앱 실행에는 필요하지 않으며(양식 구조는 `server/src/seed-data`에 반영되어 있음), 보안 규정에 따라 별도로 관리하세요.
- `.env`, 업로드 파일, SQLite 파일, 빌드 산출물, 휴대용 배포본.

## 보안 · 주의

- 이 저장소에는 비밀번호·토큰을 두지 않습니다.
  DB 접속 문자열은 `server/.env`에만 둡니다.
- 문서 내용은 기본으로 이 컴퓨터에서만 처리합니다(LLM도 로컬 Ollama).
  관리자가 다른 LLM 서버를 정하면 켠 AI 기능이 쓰는 내용이 그 서버로 전송되며, 화면에 표시됩니다.
- 데모/시드의 계정과 값은 모두 개발용 가상 데이터입니다.

## 라이선스

소스 코드와 직접 쓴 문서는 [Apache License 2.0](LICENSE)을 따릅니다.
기관 로고, 국방 기술문서 양식에서 가져온 서식과 문구, KRDS 글꼴·아이콘은 대상이 아니며 [NOTICE](NOTICE)에 적었습니다.
