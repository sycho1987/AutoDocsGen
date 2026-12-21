# KRDS 준수 현황 (공식 소스 대조)

기준: KRDS 공식 저장소 `github.com/KRDS-uiux/krds-uiux`(2026-01-12 커밋 `d6bb184`)의 `tokens/`, `resources/css/token/krds_tokens.css`, `resources/scss/component/*.scss`, `resources/scss/common/*.scss`.
앱 CSS는 이 소스와 대조해 엄격하게 맞춘다.

## 1. 구조

| 파일 | 역할 |
|---|---|
| `web/src/styles/krds-tokens.css` | 공식 토큰 원본 그대로(원시 색, 시맨틱 색 라이트·고대비, 글자 크기 PC/모바일, 간격, 크기, 모서리). 고치지 않는다. |
| `web/src/styles/krds-semantic.css` | 공식 시맨틱 토큰에 앱 변수(`--color-*`)를 붙인 것. 자동 생성(`python3 -I web/scripts/build-krds-semantic.py`). 라이트 + 공식 고대비. |
| `web/src/styles/tokens.css` | 공식 크기·간격·글자·모서리 토큰으로 앱 변수 정의(`--space-*`, `--fs-*`, `--font-*`, `--control-*`). 모바일(767px 이하)은 공식 mobile 글자 크기로 바뀐다. |
| `web/src/styles/base.css`, `krds.css` | 공식 컴포넌트 규격을 앱 클래스에 옮긴 것. 색·크기는 위 변수만 쓴다. |
| `web/public/krds-icons/` | 공식 아이콘(`ico_error_fill`·`ico_information_fill`·`ico_success_fill`·`ico_warning_fill`·`ico_arrow_dropdown`·`ico_close`·`ico_angle`·`ico_my`·`ico_logout`·`ico_view_mode`·`ico_expand`). `ico_arrow_dropdown_inverse`는 고대비용으로 같은 아이콘의 색만 흰색으로 바꾼 파생본. |
| `web/scripts/check-krds.mjs` | `npm run check:krds` — 16진수·rgb() 색 직접 사용, 원시 팔레트 직접 사용, 글자 크기 숫자 직접 지정, 정의되지 않은 변수를 검사한다. |
| `web/e2e/06-a11y.spec.ts` | e2e에서 로그인·프로젝트 목록·새 프로젝트·프로젝트 홈 탭 6개·문서 편집기·요구사항 탭을 axe(WCAG 2.1 A·AA 규칙)로 검사한다. 위반이 하나라도 있으면 실패한다. |

## 2. 공식 규격대로 맞춘 것

- 글자: 공식 PC/모바일 크기(본문 17px, 라벨 17/15/13px, 제목 40/32/24/19/17/15px), 줄 높이 150%, 굵기는 regular·bold만, `word-break: keep-all`.
- 포커스: 공식 `*:focus`와 같이 흰 2px 윤곽 + 기본색 4px 그림자.
  입력은 공식대로 테두리 2px(안쪽 여백을 줄여 글자가 흔들리지 않게 함).
- 버튼(medium): 높이 size-height-7, 좌우 padding-6, radius-medium2, 라벨 label-medium, 굵기 regular.
  위계 `btn-primary`/`btn-secondary`/`btn-tertiary`/텍스트형 `btn-text`(공식 text: 면 없이 text-basic, hover·pressed는 button-text 면)/링크형 `btn-ghost`(공식 link).
  공식대로 누를 때와 포커스가 있을 때(`:active`, `:focus`) pressed 면을 쓴다.
  비활성은 공식 disabled 면·테두리·글자색.
- 입력·선택·텍스트영역: 테두리 input-border, 글자 text-subtle(입력 중 text-basic), 자리표시자 text-disabled, 오류는 테두리 2px danger, 비활성은 공식 disabled 색, 읽기 전용은 비활성과 면·테두리가 같고 글자는 text-subtle.
  선택 화살표는 공식 아이콘, 오른쪽 여백은 padding-6 + gap-3 + 아이콘(medium).
- 체크박스: 공식 medium(2rem, radius-small1, 테두리 element-gray-dark, 체크 시 element-primary, 체크 표시 element-inverse-static).
- 폼 레이아웃: 레이블 label-small·text-subtle, 간격 gap-3, 힌트 label-xsmall, 오류 힌트는 공식 오류 아이콘 + danger 글자.
- 표: 머리글 padding 8/16px·heading-xxsmall·surface-secondary·border-secondary-light, 본문 padding 12/16px·label-medium·text-subtle·divider, 바깥 테두리·행 강조 없음(공식에 없음).
- 배지: 높이 2.4rem, 좌우 8px, radius-small2, label-small, bg-light 변형(element-X-lighter 면 + text-X).
- 모달: 딤 background-dim, 면 surface-white-subtler, radius-xlarge1, padding-10(모바일 padding-8), 제목 heading-medium, 테두리·그림자 공식, 오른쪽 위 X 아이콘 닫기 버튼(이름 "닫기").
- 토글 스위치(`_switch.scss`, 공식 `html/code/toggle_switch.html` 구성, medium): AI 기능을 켜고 끄는 곳(`components/AiFeature.tsx`).
- 헤더(`_header.scss`, 공식 `html/code/header.html` 구성): 로고·서비스 이름, 주 메뉴, 동작 버튼(`header-actions`의 `btn-navi`: 아이콘 위·글자 아래, size-height-6, navigation-depth-medium 굵게)을 한 줄에 둔다(공식은 주 메뉴가 아래 줄, 확장 표 참고).
  로그인한 사용자는 공식 나의 메뉴(`btn-navi my` + 드롭다운: 위 이름·이메일, 가운데 "내 정보 수정", 아래 텍스트 버튼 "로그아웃")이고, "선명한 화면"은 공식 아이콘 `ico_view_mode`의 `btn-navi`다.
- 주 메뉴: 프로젝트(`ico_bread_home`)·관리(`ico_setting`)를 동작 버튼과 같은 `btn-navi` 모양으로 둔다. 현재 위치는 공식 주 메뉴(`_main_menu.scss`)의 아래 0.4rem 막대(`action-secondary-active`)로 알린다.
- 드롭다운(`common/_dropdown.scss`): 관리 메뉴와 나의 메뉴. 면 surface-white-subtler, 테두리 border-gray-light, radius-medium4, 그림자, 위쪽 꼭지, 항목 높이 size-height-7·navigation-depth-medium, 선택 항목은 굵게 text-secondary + action-secondary-selected.
- 접기/펼치기(`_disclosure.scss`, 브라우저 `details`): 버튼 body-medium text-bolder + `ico_expand`(펼치면 -90도), 펼친 내용은 surface-gray-subtle 면·radius-xlarge2·padding-card-small(역할별 권한 보기, 제외한 절).
- 브레드크럼: 화면 상단을 줄이려고 쓰지 않는다(요구사항 화면·편집기에는 "프로젝트 홈" 링크 `BackLink`).
  공식 규격에서 벗어난 의도적 생략이다.
- 탭(line 형): 높이 size-height-7, 최소 너비 6.4rem, 좌우 padding-2, 간격 gap-3, heading-xsmall 굵게 text-subtle, 선택은 text-secondary + 아래 0.4rem 막대(action-secondary-active). 도움 패널 탭은 full line 형(버튼마다 아래 2px border-gray).
- 도움 패널(`_help_panel.scss`): 너비 39rem(모바일 100vw - 3rem), 안쪽 padding-10(모바일 padding-6), 제목 heading-small, 면 surface-gray-subtler, 테두리 border-gray, 공식 그림자.
- 건너뛰기 링크: 면 background-inverse, 글자 text-basic-inverse, 높이 size-height-5.
- 카드·알림: 카드 padding-card-medium(PC 24/모바일 20)·radius-xlarge1, 알림은 surface-X-subtler 면 + border-X-light + 공식 상태 아이콘.
- 링크: 공식 reset(밑줄 없음), 색은 link-default/hover/pressed, 본문 속 링크는 밑줄 + 방문색.
- 고대비("선명한 화면"): 공식 high-contrast 토큰(어두운 면 + 밝은 글자)으로 전환(`html[data-krds-mode="high-contrast"]`).
  서버가 흰 바탕으로 그린 도식·이미지만 흰 바탕을 유지한다.
- 간격·모서리: 공식 number 스케일(4px 기반)과 radius 토큰.

## 3. KRDS에 없어서 확장한 것 (공식 토큰 조합)

| 요소 | 처리 |
|---|---|
| 파괴적 동작 버튼(`btn-danger`) | 공식에 없음. element-danger 면 + inverse 글자. |
| 진도 막대·링, 간트 타임라인, 편집기 목차(side navigation 변형) | 공식 진행 표시·간트 없음. element 색·action-secondary 색 조합. |
| 한 줄 헤더 | 공식은 주 메뉴가 로고 아래 줄이다. 대메뉴가 둘뿐이라 프로젝트 · 관리 · 선명한 화면 · 사용자를 한 줄에 둔다(사용자 요청). 프로젝트·관리는 공식 대메뉴(글자만)가 아니라 옆 버튼과 같은 `btn-navi`(공식 아이콘)로 맞췄고, 좁으면 넷이 함께 다음 줄로 내려간다. |
| 헤더 "선명한 화면" 버튼 | 공식 헤더에 화면 모드 버튼은 없다. 공식 `btn-navi` 모양과 공식 아이콘 `ico_view_mode`를 쓰고, 켜짐은 action-secondary-selected 면으로 알린다. |
| 모달 크기 | 공식은 small 40rem·medium 56rem·large 76rem이다. 표·미리보기가 큰 작업 창은 더 넓게 쓴다(기본 120rem, 창마다 `panelStyle`). |
| 관리 메뉴의 하위 메뉴 | 공식 주 메뉴의 하위 메뉴는 전체 너비 패널이다. 항목이 둘뿐이라 공식 드롭다운(`krds-drop-wrap`)으로 연다. |
| 비밀번호 변경 필요 표시 | 나의 메뉴 버튼 위의 점은 공식 배지 dot 크기(0.6rem)와 element-danger로 그린다. |

## 4. 대조하지 않은 것 · 알려진 차이

- 공식 컴포넌트 41종 중 앱이 쓰지 않는 것(캘린더·캐러셀·페이지네이션·툴팁·코치마크·언어 선택·Step 외 변형 등)은 대조하지 않았다.
  쓰게 되면 해당 `_*.scss`를 보고 맞춘다.
- 입력 포커스의 테두리 2px는 안쪽 여백을 1px 줄여 보정한다(공식은 보정 없이 글자가 1px 이동).
- 공식 `transition-base`(0.4s)를 그대로 쓴다.
  모션 축소 설정이면 0으로 둔다.
- 공식 로고 자산은 쓰지 않는다(기관 로고 사용).
- 로그인·계정 화면의 컨트롤은 공식 large 단계, 그 밖 화면은 medium 단계를 쓴다(둘 다 공식 규격).

## 5. 다시 확인하는 방법

```
python3 -I web/scripts/build-krds-semantic.py   # 공식 토큰을 바꿨을 때 시맨틱 변수 재생성
cd web && npm run check:krds                    # 토큰 준수 점검
cd web && npx playwright test --project=pg      # e2e(06-a11y가 axe 접근성 검사, 앞 파일이 만든 자료를 쓴다)
cd web && MANUAL_OUT_DIR=/tmp/shots node scripts/manual-screenshots.mjs                 # 밝은 화면 캡처(서버·웹 빌드 후)
cd web && MANUAL_HC=1 MANUAL_OUT_DIR=/tmp/shots-hc node scripts/manual-screenshots.mjs  # 고대비 캡처
```
