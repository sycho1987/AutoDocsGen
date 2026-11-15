# KRDS 준수 현황 (공식 소스 대조)

기준: KRDS 공식 저장소 `github.com/KRDS-uiux/krds-uiux`(2026-01-12 커밋 `d6bb184`)의 `tokens/`, `resources/css/token/krds_tokens.css`, `resources/scss/component/*.scss`, `resources/scss/common/*.scss`.
2026-10-13에 이 소스와 앱 CSS를 다시 대조해 엄격하게 맞췄다(예전 방식과 바뀐 점은 [history.md](history.md) 2장).

## 1. 구조

| 파일 | 역할 |
|---|---|
| `web/src/styles/krds-tokens.css` | 공식 토큰 **원본 그대로**(원시 색, 시맨틱 색 라이트·고대비, 글자 크기 PC/모바일, 간격, 크기, 모서리). 고치지 않는다. |
| `web/src/styles/krds-semantic.css` | 공식 시맨틱 토큰에 앱 변수(`--color-*`)를 붙인 것. **자동 생성**(`python3 -I web/scripts/build-krds-semantic.py`). 라이트 + 공식 고대비. |
| `web/src/styles/tokens.css` | 공식 크기·간격·글자·모서리 토큰으로 앱 변수 정의(`--space-*`, `--fs-*`, `--font-*`, `--control-*`). 모바일(767px 이하)은 공식 mobile 글자 크기로 바뀐다. |
| `web/src/styles/base.css`, `krds.css` | 공식 컴포넌트 규격을 앱 클래스에 옮긴 것. 색·크기는 위 변수만 쓴다. |
| `web/public/krds-icons/` | 공식 아이콘(`ico_error_fill`·`ico_information_fill`·`ico_success_fill`·`ico_warning_fill`·`ico_arrow_dropdown`·`ico_close`·`ico_angle`). `ico_arrow_dropdown_inverse`는 고대비용으로 같은 아이콘의 색만 흰색으로 바꾼 파생본. |
| `web/scripts/check-krds.mjs` | `npm run check:krds` — 16진수·rgb() 색 직접 사용, 원시 팔레트 직접 사용, 글자 크기 숫자 직접 지정, 정의되지 않은 변수를 검사한다. |

## 2. 공식 규격대로 맞춘 것

- **글자**: 공식 PC/모바일 크기(본문 17px, 라벨 17/15/13px, 제목 40/32/24/19/17/15px), 줄 높이 150%, 굵기는 regular·bold만, `word-break: keep-all`.
- **포커스**: 공식 `*:focus`와 같이 흰 2px 윤곽 + 기본색 4px 그림자.
  입력은 공식대로 테두리 2px(안쪽 여백을 줄여 글자가 흔들리지 않게 함).
- **버튼**(medium): 높이 size-height-7, 좌우 padding-6, radius-medium2, 라벨 label-medium, **굵기 regular**.
  위계 `btn-primary`/`btn-secondary`/`btn-tertiary`/링크형 `btn-ghost`.
  비활성은 공식 disabled 면·테두리·글자색.
- **입력·선택·텍스트영역**: 테두리 input-border, 글자 text-subtle(입력 중 text-basic), 자리표시자 text-disabled, 오류는 테두리 2px danger, 비활성·읽기 전용은 공식 disabled 색.
  선택 화살표는 공식 아이콘.
- **체크박스**: 공식 medium(2rem, radius-small1, 테두리 element-gray-dark, 체크 시 element-primary).
- **폼 레이아웃**: 레이블 label-small·text-subtle, 간격 gap-3, 힌트 label-xsmall, 오류 힌트는 공식 오류 아이콘 + danger 글자.
- **표**: 머리글 padding 8/16px·heading-xxsmall·surface-secondary·border-secondary-light, 본문 padding 12/16px·label-medium·text-subtle·divider, 바깥 테두리·행 강조 없음(공식에 없음).
- **배지**: 높이 2.4rem, 좌우 8px, radius-small2, label-small, bg-light 변형(element-X-lighter 면 + text-X).
- **모달**: 딤 background-dim, radius-xlarge1, padding-10(모바일 padding-8), 제목 heading-medium, 테두리·그림자 공식, **오른쪽 위 X 아이콘 닫기 버튼**(이름 "닫기").
- **주 메뉴(GNB)**: 높이 size-height-6, 좌우 padding-5, navigation-depth-medium 굵게, hover/pressed `action-secondary`, 선택은 아래 막대(`action-secondary-active`).
  관리 하위 메뉴는 공식 main_menu 색.
- **브레드크럼**: 화면 상단을 줄이려고 2026-10-24에 모든 화면에서 뺐다(추적표·편집기에는 "프로젝트 홈" 링크 `BackLink`로 대체). 공식 규격(label-small, 항목 padding-2·radius-medium2, 오른쪽 화살표 아이콘 구분)에서 벗어난 의도적 생략이다.
- **탭**(도움 패널): 높이 size-height-7, heading-xsmall, 선택은 text-secondary + 아래선 action-active.
- **건너뛰기 링크**: 면 background-inverse, 글자 text-basic-inverse, 높이 size-height-5.
- **카드·알림**: 카드 padding-card-medium(PC 24/모바일 20)·radius-xlarge1, 알림은 surface-X-subtler 면 + border-X-light + 공식 상태 아이콘.
- **링크**: 공식 reset(밑줄 없음), 색은 link-default/hover/pressed, 본문 속 링크는 밑줄 + 방문색.
- **고대비("선명한 화면")**: 공식 high-contrast 토큰(어두운 면 + 밝은 글자)으로 전환(`html[data-krds-mode="high-contrast"]`).
  서버가 흰 바탕으로 그린 도식·이미지만 흰 바탕을 유지한다.
- **간격·모서리**: 공식 number 스케일(4px 기반)과 radius 토큰.

## 3. KRDS에 없어서 확장한 것 (공식 토큰 조합)

| 요소 | 처리 |
|---|---|
| 파괴적 동작 버튼(`btn-danger`) | 공식에 없음. element-danger 면 + inverse 글자. |
| 진도 막대·링, 간트 타임라인, 편집기 목차(side navigation 변형) | 공식 진행 표시·간트 없음. element 색·action-secondary 색 조합. |
| 헤더 "선명한 화면" 토글, 도움 패널 | 공식 패턴 이름은 다르나(help panel은 있음) 색·크기는 공식 토큰만 사용. |

## 4. 아직 하지 않은 것 · 알려진 차이

- **공식 컴포넌트 41종 중 앱이 쓰지 않는 것**(캘린더·캐러셀·페이지네이션·툴팁·코치마크·언어 선택·Step 외 변형 등)은 대조하지 않았다.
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
cd web && MANUAL_OUT_DIR=/tmp/shots node scripts/manual-screenshots.mjs                 # 밝은 화면 캡처(서버·웹 빌드 후)
cd web && MANUAL_HC=1 MANUAL_OUT_DIR=/tmp/shots-hc node scripts/manual-screenshots.mjs  # 고대비 캡처
```
