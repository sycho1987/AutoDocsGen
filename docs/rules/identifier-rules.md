# 식별자 규칙과 구성(CSCI·CSC·CSU) 연결

요구사항(SRS)·설계(SDD)·시험(STD) 식별자를 하나의 규칙으로 부여하고, 소프트웨어 구성(CSCI → CSC → CSU)과 연결해 체계적으로 관리한다.
구현은 `server/src/services/identifiers.ts`(규칙·번호 부여·점검·재부여), `services/idRuleTables.ts`(문서의 규칙 표 자동 생성), `routes/identifiers.ts`, 화면은 `web/src/pages/traceability/`(`AssignFields`, `IdRulesDialog`)이고, 화면의 약어·기능구분은 서버가 내려 준다(장비 응답의 `code`·`autoCode`, `requirement-meta`의 `functionCodes`).
사용법은 매뉴얼 6장.

## 1. 원칙 (사용자 결정)
1. 규칙에 맞지 않는 식별자는 일괄 재부여로 바꾼다(미리보기 후 실행).
2. 기능구분은 세 문서가 공통 — SFR·IEIR·IDR·SSR·ECRR·SQR·ETR 7종 한 표를 SRS·SDD·STD가 같이 쓴다.
   요구사항 종류가 DB에서 이 7종으로 고정되어 있어 사업별 첨삭(코드 추가·삭제)은 없다.
3. 일련번호는 CSCI별 세 자리, 백자리·십자리·일자리를 구성에 맞춰 쓴다.
4. 구성 연결은 필수가 아니다 — CSCI·CSC/CSU를 지정하지 않으면 체계 수준 항목이 된다.

## 2. 식별자 형식
```
{종류 접두어}-{장비명}-{기능구분}-{일련번호 3자리}        R-SRV-SFR-101 · D-SRV-SFR-100 · T-SRV-IEIR-203
```
- 종류 접두어: 요구사항 `R` · 설계 `D` · 시험 `T`(프로젝트 규칙에서 영문 대문자 1~4자로 바꿀 수 있고 서로 달라야 한다).
  구분 기호는 `-` 또는 `_`.
- 장비명: CSCI 식별용 약어 `devices.id_code`(영문 대문자·숫자 1~10자, 프로젝트 안에서 유일).
  지정하지 않으면 장비 식별자의 첫 마디(`CSS-SRV` → `CSS`).
  CSCI를 지정하지 않은 항목은 프로젝트 장비약어(`CSS(Coastal Surveillance System)` → `CSS`).
- 기능구분: 위 7종.
  요구사항은 종류(category)가 곧 기능구분, 설계·시험은 `category`(비우면 SFR로 부여).
- 별첨 서식(SRS 1.2.3.1 "문서식별자–장비명-기능구분–일련번호")의 형식을 그대로 따른다.
  인터페이스(`IE-0000`)·테이블(`TAB–…`)·코드(`COD_…`) 식별자는 설계 문서에서 따로 정한다.

## 3. 일련번호 체계 (백자리 = CSC, 십·일자리 = 일련)
번호는 (종류, 장비명, 기능구분)마다 센다.

| 번호 | 뜻 |
|---|---|
| `001`~`099` | CSCI 직속·체계 수준(백자리 0) |
| `100`, `200`, … `900` | 구조 설계의 CSC(k번째 CSC → k00, 1~9번째) |
| `101`~`199` | 1번째 CSC의 CSU(구조 설계) 또는 그 CSC를 담당으로 지정한 요구사항·시험·설계 |
| `201`~`299` … | 2번째 CSC … |

- 새 CSC/CSU를 등록하면(설계식별자를 비워 두면) 서버가 구조 설계 식별자를 부여하고 같은 식별자의 설계 항목(구조)을 만든다(`design_items.software_unit_id`로 연결).
  CSC/CSU를 지우면 추적 연결이 없는 그 설계 항목도 함께 지운다(연결이 있으면 남기고 구성 지정만 풀린다).
- 요구사항·시험·설계를 등록할 때 담당 CSC/CSU를 고르면 그 CSC의 구간에서, 담당 CSCI만 고르면 `001`부터, 아무것도 안 고르면 체계 수준(`001`부터)에서 가장 작은 빈 번호를 쓴다.
  CSC 구간의 기준은 그 CSC의 설계식별자 백자리(규칙에 맞지 않으면 같은 CSCI에서의 순번)다.
- 한 구간(99개)이 차면 같은 CSCI·기능구분의 `001`~`999` 중 빈 번호를, 그것도 없으면 409로 알린다.
  CSC가 10개를 넘으면 10번째부터는 0 구간을 쓴다.
- 지운 번호는 다시 쓴다(가장 작은 빈 번호).
  단, 요구사항 기준선(`requirement_baselines`)에 든 요구사항·시험 식별자는 지운 뒤에도 다시 쓰지 않는다(기준선 비교에서 새 항목이 지운 항목의 변경으로 보이지 않게, `nextId`).
  일괄 재부여는 이 제한을 따르지 않는다(재부여한 식별자는 비교에서 삭제+추가로 보인다).
  식별자는 서버 전체에서 유일해야 하므로(기본키) 다른 프로젝트가 쓰는 번호도 피한다.

## 4. API (`api/openapi.yaml`)
| 경로 | 설명 |
|---|---|
| `GET·PUT /projects/:id/id-rules` | 규칙(접두어·구분 기호), 기능구분 7종, CSCI 약어. 저장하면 SRS·SDD·STD의 식별자 형식 표를 자동 갱신(감사 `ID_RULES_UPDATED`) |
| `GET /projects/:id/identifiers/next` | 다음 식별자 추천(저장 안 함) |
| `GET /projects/:id/identifiers/check` | 규칙 위반(형식·접두어·장비명·기능구분)과 중복 CSCI 약어 |
| `POST /projects/:id/identifiers/renumber` | 일괄 재부여. `apply=false`는 계획만, `true`는 실행(감사 `IDENTIFIERS_RENUMBERED`) |
| `GET /projects/:id/traceability-summary` | CSCI별(체계 수준 포함) 요구사항·설계·시험 수와 갭 |
| `POST …/requirements·design-items·test-cases` | `id` 생략 시 자동 부여, `deviceId`·`softwareUnitId`·`category` |
| `GET …/traceability-matrix?deviceId=` | 담당 CSCI로 거르기(`none` = 체계 수준) |

식별자를 직접 입력해도 받아들이지만, 작성 규칙 점검(SRS·SDD·IDD·DBDD·STD)이 `ID_RULE_VIOLATION` 경고로 알린다.

## 5. 일괄 재부여
계획: ① CSCI별로 CSC는 k00, CSU는 k00+j로 구조 설계 식별자를 다시 매기고(설계 항목이 없으면 만든다) ② 나머지 설계·요구사항·시험은 기존 순서(만든 시각)를 유지하며 CSCI·기능구분·구간(CSC)별로 번호를 붙인다.
시험의 기능구분은 지정값, 없으면 연결된 요구사항의 것, 그것도 없으면 SFR.
실행: 이름이 서로 겹쳐도 되도록 임시 식별자를 거치는 두 단계로 옮기며, 추적 연결(`traceability_links`)·하위 요구사항 참조·`software_units.design_identifier`가 함께 바뀐다.
한 트랜잭션이라 실패하면 모두 되돌린다.
다시 실행하면 바꿀 것이 없다(멱등).
문서 본문에 직접 쓴 옛 식별자는 바뀌지 않는다(표지·표의 자동 생성 부분은 추적 데이터에서 다시 만들어진다).

## 6. 문서에 반영되는 것
SRS 1.2.3.1·1.2.3.1.1, SDD 1.2.3.1·1.2.3.1.1, STD 1.2.3.1·1.2.3.1.1의 "식별자 형식"·"식별자 기능구분" 표를 규칙에서 만든다(`trigger: idrules`, 규칙 저장·CSCI 구성 변경·문서 생성 때 갱신).
표를 직접 고치면(이 절들은 첨삭 허용) 자동 갱신은 멈춘다(자동 생성 공통 규칙).

## 7. 한계
- 기능구분 코드의 사업별 첨삭(추가·삭제)과 종류별 다른 표는 없다(요구사항 종류가 DB 열거형).
- 설계 식별자가 가리키는 구성 단위는 구조 설계(STRUCTURE)에 대해서만 자동이다.
  인터페이스·데이터베이스 설계는 담당 CSCI·CSC/CSU를 직접 고른다.
- 구성 순서를 바꿔도 이미 붙은 식별자는 그대로다(재부여로 맞춘다).
  CSC 번호는 한 CSCI에서 9개까지 백자리로 구분된다.
- 시험: `server/test/identifiers.test.ts`(13개), 데모 검증 `demo.test.ts`, 화면 `web/e2e/03-requirements.spec.ts`("요구사항·설계·시험을 등록해 …").
