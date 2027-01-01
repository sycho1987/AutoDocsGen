# 구조: 화면 흐름 · 데이터 구조(ERD) · 코드 경계

ERD는 `db/schema.sql`의 키와 주요 열만, 화면 흐름은 `web/src/App.tsx`의 경로와 버튼 이동을 그린다.
그림(`architecture/*.png`·`.svg`)과 원본(`*.mmd`, Mermaid)이 같은 폴더에 있다.

## 1. 화면 흐름도

![화면 흐름도](architecture/screen-flow.png)

- 모든 화면은 로그인 뒤에 열린다.
  사용자 관리·감사 로그·LLM 설정은 관리자에게만 보이는 관리 메뉴 안에, 내 정보 수정(프로필·비밀번호)은 나의 메뉴 안에 있다.
- 프로젝트 홈은 탭 6개(개요 / 일정 / 문서 / 구성·요구사항 / 도식 / 설정)이고, 카드와 창은 모두 읽기 → 편집 → 저장/취소다.
  머리의 찾기 창은 결과를 편집기나 요구사항 화면으로 연다.
- 요구사항 화면은 탭(개요 / 검토회의 단계 4개 / 추적표 / 관리)으로 나뉜다.
- AI 도우미는 요구사항 화면과 편집기 안의 선택 기능이고, 사용자가 기능마다 켜야 보인다(`ai-assist.md`).
- 다른 화면으로 가는 버튼은 이름 끝에 →가 붙는다.
  되돌아가는 길은 주 메뉴의 프로젝트 목록과 요구사항 화면·편집기 제목 위의 "프로젝트 홈" 링크다.

## 2. 데이터 구조(ERD)
테이블은 33개이고 세 묶음으로 나눠 그린다.
여러 묶음에 나오는 테이블(`projects`, `devices`, `document_versions`)이 묶음을 잇는다.

### 2.1 문서·절·블록·버전
프로젝트가 산출물(`project_documents`)을 갖고, 산출물은 양식에서 가져온 절(`document_sections`)로, 절의 내용은 블록(`content_blocks`)과 그 리비전(`content_block_revisions`)으로 이루어진다.
버전을 확정하면 그 시점의 리비전이 스냅숏(`document_version_snapshots`)으로 고정된다.

![문서·절·블록·버전 ERD](architecture/erd-documents.png)

### 2.2 구성·요구사항·추적성·탑재 SW
CSCI(`devices`) 아래 CSC/CSU(`software_units`)가 있고, 요구사항·설계·시험은 추적 연결(`traceability_links`)로 잇는다.
상위 요구사항은 `requirement_parents`, Use Case는 `use_cases`·`requirement_use_cases`, 검토회의 시점 스냅숏은 `requirement_baselines`다.
번호 규칙은 `projects.id_rules`, CSCI 약어는 `devices.id_code`에 있다(`rules/identifier-rules.md`).
탑재 SW 목록은 외부 라이브러리(`external_libraries`, 적용 디바이스 `external_library_devices`)와 디바이스별 산출 파일(`artifact_files`)이고, SPS 2장·SCS 4장 표와 별첨1-17 엑셀의 원천이다.
프로젝트 일정(`project_schedule_items`)은 SDP 6장 간트·일정 표의 원천이다.
`entity_origins`는 다른 서버에서 가져온 행의 출처 id다(`project-transfer.md`).

![구성·요구사항·추적성 ERD](architecture/erd-config-trace.png)

### 2.3 사용자·권한·감사
프로젝트 참여자(`project_members`)가 접근 통제의 기준이고, 감사 로그(`audit_logs`)가 사용자에 연결된다.
승인 절차는 없고, 문서의 작성자·검토자·승인자 명단(`document_signers`)은 버전을 확정할 때 `document_version_signers`로 고정된다.
사용자를 가리키는 열(리비전의 작성자, 절 테일러링의 처리자, 요구사항 기준선의 작성자)도 이 그림에 함께 그린다.
감사 로그는 사용자·프로젝트가 지워져도 남도록 외래 키 없이 id만 적는다.
AI 설정은 서버 전체에 한 줄(`llm_settings`, API 키는 암호화)이고, 사용자마다 켠 AI 기능은 `users.ai_features`다.

![사용자·권한·감사 ERD](architecture/erd-users-audit.png)

## 3. 코드 구조의 경계
규칙이 한 곳에만 있도록 나눈 경계다.
새 기능도 이 경계를 따른다.

| 관심사 | 위치 | 규칙 |
|---|---|---|
| 라우터 목록 | `server/src/routes/index.ts`(`API_ROUTERS`) | 앱과 시험이 같은 목록을 쓴다 |
| 접근 통제 | `server/src/access.ts`(`RULES` + `authorize`) | 분류 없는 경로는 거절. `test/access.test.ts`가 모든 라우트의 분류를 검사 |
| 역할별 권한표 | `server/src/permissions.ts` | 화면은 `GET /permissions`·`GET /projects/:id/access`로 읽는다 |
| 감사 로그 | `services/audit.ts`, 자동 기록 목록 `services/auditTrail.ts`(TRAIL) | |
| 입력 검증 규칙 | `server/src/schemas.ts`(비밀번호·프로필 등 공용 zod) | |
| 파일 업로드·이미지 읽기 | `services/uploads.ts` | 라우트·렌더·발표자료가 같은 함수를 쓴다 |
| 자동 생성 표·도식 | `services/generators.ts`(규칙 등록) + `structureDiagrams.ts`·`hardwareDiagrams.ts`·`tableDiagrams.ts`·`scheduleDiagrams.ts` | 보호 규칙은 `services/generatedBlocks.ts` |
| 절 내용 제한 | `services/sectionGuards.ts` | 블록 편집 라우트가 409로 거부 |
| 문서 내보내기 모델 | `services/docExport/model.ts` → `docx.ts`·`hwpx.ts`·`reportHwpx.ts`(일반보고서) | `export-office.md` |
| 적용 규정(매뉴얼 판) | `services/manualVersions.ts`(규정별 문서 종류·장절번호 변환) + `seed-data/format-sections-2022.json`·`manual-2022-map.json`(`scripts/build_manual_2022.py`가 만든다) | 자동 생성 규칙은 2024 서식 번호로 적고 2022 프로젝트에서 바꿔 넣는다(`rules/manual-versions.md`) |
| 식별자 규칙 | `services/identifiers.ts`(규칙·번호·점검·재부여) + `services/idRuleTables.ts`(문서 표) | 요구사항·설계·시험 항목의 생성·식별자 변경은 이 서비스를 거친다(`identifier-rules.md`) |
| 프로젝트 이전 | `services/projectPackage/`(`spec.ts` 표 목록 + `export.ts` + `import.ts`) | 프로젝트에 속한 새 테이블은 `SPECS`에 넣는다(`project-transfer.md`) |
| AI 도우미 | `services/llmSettings.ts`(`activeLlm`)·`llmClient.ts`(호출) + `aiCommon.ts`(공통) + `documentText.ts`(문서의 글 읽기) + `requirementAi.ts`·`requirementDraftAi.ts`·`documentAi.ts`·`askDocumentsAi.ts`·`authoringAi.ts`(기능별 규칙), 라우트 `routes/ai.ts`·`aiRespond.ts`(줄·응답) | 제안만 하고 저장하지 않는다. 켜고 끄는 기능 목록은 `services/aiFeatures.ts`(`ai-assist.md`) |
| 원문·소스 코드 읽기 | `services/sourceText.ts`(한글·PDF·붙여넣기)·`sourceLines.ts`(문장 나누기)·`codeReader/`(소스 코드), 라우트 `routes/sourceText.ts` | AI를 쓰지 않고, 올린 파일을 저장하지 않는다. 훑는 일은 시간·메모리를 제한한 스레드(`readerThread.ts`), 외부 프로그램은 `toolProcess.ts`로 돌린다 |
| 웹: 도움말 | `web/src/help/`(상태·훅·패널·내용 분리) | |
| 웹: 공통 부품 | `components/EditCard.tsx`(읽기→편집 카드), `KrdsField.tsx`, `Modal.tsx`, `BackLink.tsx`(프로젝트 홈으로), `Tabs.tsx` | |
| 웹: 접근 권한 | `lib/useProjectAccess.ts` | 화면 코드에서 권한 판단을 분리 |

## 4. 다시 만들기
- `db/schema.sql`이나 화면 이동이 바뀌면 `architecture/*.mmd`를 고친다(열이 많은 테이블은 키와 이름·상태·종류 열만).
- 그림은 서버의 도식 렌더러(`services/diagramRender.ts`의 `renderMermaid`, `svgToPrintPng`)로 SVG·PNG를 만든다.
