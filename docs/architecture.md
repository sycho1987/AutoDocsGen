# 구조 문서: 화면 흐름도 · 데이터 구조(ERD) · 코드 구조

> 2026-10-10 작성, 2026-10-14 코드 구조(3장) 추가.
> ERD는 `db/schema.sql`을 읽어 자동으로 뽑은 것이고(키와 주요 열만), 화면 흐름은 `web/src/App.tsx`의 경로와 화면의 버튼 이동을 따른다.
> 그림 파일(`docs/architecture/*.png`·`.svg`)과 원본(`*.mmd`, Mermaid)이 같은 폴더에 있다.
> 이 문서의 코드 블록은 도구의 도식 편집기에 그대로 붙여 넣어도 그려진다.

## 1. 화면 흐름도

![화면 흐름도](architecture/screen-flow.png)

- 모든 화면은 로그인 뒤에 열립니다.
  사용자 관리·감사 로그는 관리자에게만 보이는 **관리** 메뉴 안에 있습니다.
- 프로젝트 홈은 **탭**(개요 / 일정 / 문서 / 구성·요구사항 / 도식 / 설정)으로 나뉘고, 탭 안의 카드와 요구사항 화면·편집기의 창은 같은 규칙(읽기 → 편집 → 저장/취소)입니다.
  다른 화면으로 가는 버튼은 이름 끝에 →가 붙고, 되돌아가는 길은 맨 위 주 메뉴의 **프로젝트 목록**과, 추적표·편집기 제목 위의 **"프로젝트 홈" 링크**입니다(브레드크럼은 화면 상단을 줄이려고 없앴습니다).
  프로젝트 일정 카드에 입력한 작업·마일스톤은 SDP 6장의 간트·일정 표로 자동 반영됩니다.
  도식 카드는 모든 문서의 도식을 모아 SVG·PNG·zip으로 내려받고, "편집기에서 보기 →"로 그 도식이 있는 절을 엽니다.

```mermaid
flowchart LR
  LOGIN["로그인<br/>/login"] --> LIST["프로젝트 목록<br/>/"]
  LIST --> NEW["새 프로젝트<br/>/projects/new"]
  LIST -- "이전 파일 가져오기" --> IMPORT["프로젝트 가져오기 창<br/>(미리보기 → 실행)"]
  IMPORT --> HOME
  NEW --> HOME
  LIST --> HOME["프로젝트 홈<br/>/projects/:id"]

  subgraph HOMETABS["프로젝트 홈의 탭 (카드는 각각 편집 → 저장/취소)"]
    direction TB
    H0["개요<br/>(시작 안내·진도·점검 오류 문서)"]
    H5["문서<br/>(개발 단계별 묶음·상태 거르기·테일러링·CSCI별 문서)"]
    H4["구성<br/>(개념도·CSCI/장비·CSC/CSU)"]
    H8["구성·요구사항<br/>(CSCI/CSC/CSU·요구사항 화면 바로 가기·한글 가져오기)"]
    H9["도식<br/>(SVG·PNG·zip 내려받기)"]
    H7["일정<br/>(작업·마일스톤 → SDP 6장 간트)"]
    H6["설정<br/>(프로젝트 정보·용어·참여자·이전)"]
  end
  HOME --- HOMETABS
  HOME -- "복제·삭제" --> LIST

  H8 -- "요구사항 열기 →" --> TRACE["요구사항<br/>/projects/:id/requirements<br/>(개요·체계·SW·설계·시험·추적표·관리 탭)"]
  TRACE -- "홈 링크" --> HOME
  subgraph TRACEDLG["관리 창 (목록·추가·수정·삭제)"]
    direction TB
    T1["요구사항 식별자"]
    T2["설계 식별자"]
    T3["시험 식별자"]
    T4["추적 연결"]
    T5["식별자 규칙<br/>(규칙·점검·일괄 재부여)"]
  end
  TRACE --- TRACEDLG

  H5 -- "편집기 열기 →" --> EDITOR
  H0 -- "점검 오류 문서 열기 →" --> EDITOR["문서 편집기<br/>/projects/:id/documents/:docId"]
  EDITOR -- "홈 링크" --> HOME
  subgraph EDITORDLG["편집기의 창·패널"]
    direction TB
    E1["블록 편집<br/>(텍스트·표·이미지·도식, AI 초안)"]
    E2["미리보기·내보내기<br/>HTML·PDF·한글·Word<br/>(확정 전 작성 중 문서 포함)"]
    E3["제개정·검토 관리<br/>점검·버전 확정·승인"]
    E4["작성자·검토자·승인자 관리<br/>서명"]
  end
  EDITOR --- EDITORDLG
  H8 -- "편집기에서 보기 →" --> EDITOR

  LIST -. "관리자만: 관리 메뉴" .-> USERS["사용자 관리<br/>/admin/users"]
  LIST -. "관리자만: 관리 메뉴" .-> AUDIT["감사 로그<br/>/admin/audit"]
  HELP(["도움말 패널<br/>(모든 화면)"]) -.- LIST
```

## 2. 데이터 구조(ERD)
테이블은 모두 36개입니다(`entity_origins`는 프로젝트 이전에서 다른 서버에서 가져온 행의 출처 id를 기억하며 프로젝트에 속하고 프로젝트 삭제 시 함께 지워짐, `docs/project-transfer.md`).
한 장에 넣으면 읽기 어려워 세 묶음으로 나눴습니다.
각 묶음에 걸쳐 나오는 테이블(`projects`, `devices`, `document_versions`)은 서로를 이어 주는 연결 고리입니다.

### 2.1 문서·절·블록·버전
프로젝트가 산출물(`project_documents`)을 갖고, 산출물은 양식에서 가져온 절(`document_sections`)로 이루어지며, 절 안의 내용은 블록(`content_blocks`)과 그 이력(`content_block_revisions`)입니다.
버전을 확정하면 그 시점의 블록 이력이 스냅샷(`document_version_snapshots`)으로 고정되어 이후 편집에도 바뀌지 않습니다.

![문서·절·블록·버전 ERD](architecture/erd-documents.png)

### 2.2 구성·추적성·형상변경
CSCI(`devices`) 아래 CSC/CSU(`software_units`)가 있고, 요구사항·설계·시험 식별자를 추적 연결(`traceability_links`)로 이어 붙입니다.
식별자 항목은 선택적으로 담당 CSCI·CSC/CSU(`device_id`, `software_unit_id`)를 가지며 번호 규칙은 `projects.id_rules`, CSCI 약어는 `devices.id_code`에 있습니다(`identifier-rules.md`).
형상 변경(`configuration_change_requests`)과 기준선(`baselines`)이 문서 버전에 걸립니다.
프로젝트 일정(`project_schedule_items`: 작업 기간·마일스톤 회의 날짜)은 SDP 6장의 간트·일정 표를 만드는 원천입니다.

![구성·추적성·형상변경 ERD](architecture/erd-config-trace.png)

### 2.3 사용자·권한·검토·감사
프로젝트 참여자(`project_members`)가 접근 통제의 기준이고, 검토·승인 상태(`review_workflow_states`)와 감사 로그(`audit_logs`)가 문서 버전과 사용자에 연결됩니다.

![사용자·권한·검토·감사 ERD](architecture/erd-users-audit.png)

## 3. 코드 구조의 경계
규칙이 한 곳에만 있도록 나눠 두었습니다.
새 기능도 이 경계를 따릅니다.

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
| 문서 내보내기 모델 | `services/docExport/model.ts` → `docx.ts`·`hwpx.ts` | `export-office.md` |
| 식별자 규칙 | `services/identifiers.ts`(규칙·번호·점검·재부여) + `services/idRuleTables.ts`(문서 표) | 요구사항·설계·시험 항목의 생성·식별자 변경은 이 서비스를 거친다(`identifier-rules.md`) |
| 프로젝트 이전 | `services/projectPackage/`(`spec.ts` 표 목록 + `export.ts` + `import.ts`) | 프로젝트에 속한 새 테이블은 `SPECS`에 넣는다(`project-transfer.md`) |
| 웹: 도움말 | `web/src/help/`(상태·훅·패널·내용 분리) | |
| 웹: 공통 부품 | `components/EditCard.tsx`(읽기→편집 카드), `KrdsField.tsx`, `Modal.tsx`, `BackLink.tsx`(프로젝트 홈으로), `Tabs.tsx` | |
| 웹: 접근 권한 | `lib/useProjectAccess.ts` | 화면 코드에서 권한 판단을 분리 |

## 4. 다시 만들기
- ERD: `db/schema.sql`을 바꾸면 위 세 묶음을 다시 뽑아야 합니다.
  열이 많은 테이블은 키와 이름·상태·종류 열만 남겨 그렸습니다.
- 화면 흐름: 화면이나 버튼 이동이 바뀌면 `architecture/screen-flow.mmd`를 고칩니다.
- 그림 파일: 서버의 도식 렌더러로 `.mmd`를 SVG·PNG로 만들었습니다(`services/diagramRender.ts`).
