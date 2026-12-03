#!/usr/bin/env python3
"""앱 시맨틱 색 변수(--color-*)를 KRDS 공식 토큰에서 만든다(라이트 / 고대비 두 벌).
공식 토큰 파일: src/styles/krds-tokens.css(krds-uiux resources/css/token/krds_tokens.css 그대로).
실행: python3 -I web/scripts/build-krds-semantic.py  → src/styles/krds-semantic.css
앱 CSS는 이 파일의 --color-* 만 쓰고 팔레트(--krds-color-*)나 16진수를 직접 쓰지 않는다."""
import pathlib, re
here = pathlib.Path(__file__).resolve().parent.parent / "src/styles"
official = (here / "krds-tokens.css").read_text()
# 앱 변수 → 공식 시맨틱 토큰 접미사(--krds-{mode}-color-<접미사>)
MAP = {
  # 배경·면
  "bg-page": "background-white", "bg-surface": "surface-white", "bg-surface-subtle": "surface-white-subtle", "bg-surface-subtler": "surface-white-subtler",
  "bg-sunken": "surface-gray-subtler", "bg-gray": "surface-gray-subtle", "bg-dim": "background-dim",
  "surface-disabled": "surface-disabled", "surface-inverse": "surface-inverse",
  "surface-primary": "surface-primary-subtler", "surface-secondary": "surface-secondary-subtler",
  "surface-danger": "surface-danger-subtler", "surface-warning": "surface-warning-subtler",
  "surface-success": "surface-success-subtler", "surface-info": "surface-information-subtler",
  # 글자
  "text": "text-basic", "text-bolder": "text-bolder", "text-muted": "text-subtle", "text-disabled": "text-disabled",
  "text-disabled-on": "text-disabled-on", "text-primary": "text-primary", "text-secondary": "text-secondary",
  "text-danger": "text-danger", "text-warning": "text-warning", "text-success": "text-success", "text-info": "text-information",
  "text-inverse": "text-inverse-static", "text-on-inverse": "text-basic-inverse", "text-static": "text-static",
  # 테두리·구분선
  "border": "border-gray-light", "border-strong": "border-gray", "border-dark": "border-gray-dark", "border-inverse": "border-inverse",
  "border-primary": "border-primary", "border-primary-light": "border-primary-light", "border-secondary-light": "border-secondary-light",
  "border-danger": "border-danger", "border-danger-light": "border-danger-light", "border-warning": "border-warning",
  "border-warning-light": "border-warning-light", "border-success": "border-success", "border-info": "border-information",
  "border-info-light": "border-information-light", "border-disabled": "border-disabled", "border-transparent": "border-transparency",
  "divider": "divider-gray-light", "divider-dark": "divider-gray-dark",
  # 입력
  "input-surface": "input-surface", "input-surface-disabled": "input-surface-disabled", "input-border": "input-border",
  "input-border-active": "input-border-active", "input-border-disabled": "input-border-disabled", "input-border-error": "input-border-error",
  # 링크
  "link": "link-default", "link-hover": "link-hover", "link-pressed": "link-pressed", "link-visited": "link-visited",
  # 버튼
  "btn-primary-fill": "button-primary-fill", "btn-primary-hover": "button-primary-fill-hover", "btn-primary-pressed": "button-primary-fill-pressed",
  "btn-secondary-fill": "button-secondary-fill", "btn-secondary-hover": "button-secondary-fill-hover", "btn-secondary-pressed": "button-secondary-fill-pressed",
  "btn-secondary-border": "button-secondary-border",
  "btn-tertiary-fill": "button-tertiary-fill", "btn-tertiary-hover": "button-tertiary-fill-hover", "btn-tertiary-pressed": "button-tertiary-fill-pressed",
  "btn-tertiary-border": "button-tertiary-border", "btn-disabled-fill": "button-disabled-fill", "btn-disabled-border": "button-disabled-border",
  "btn-text-hover": "button-text-fill-hover", "btn-text-pressed": "button-text-fill-pressed",
  # 메뉴·탭 등 동작 면
  "action-hover": "action-secondary-hover", "action-pressed": "action-secondary-pressed", "action-selected": "action-secondary-selected",
  "action-active": "action-secondary-active", "action-primary-selected": "action-primary-selected",
  # 요소(배지·아이콘·진행 막대)
  "element-primary": "element-primary", "element-primary-lighter": "element-primary-lighter", "element-gray": "element-gray",
  "element-gray-light": "element-gray-light", "element-gray-lighter": "element-gray-lighter", "element-gray-dark": "element-gray-dark", "element-danger": "element-danger",
  "element-danger-lighter": "element-danger-lighter", "element-warning": "element-warning", "element-warning-lighter": "element-warning-lighter",
  "element-success": "element-success", "element-success-lighter": "element-success-lighter", "element-info": "element-information",
  "element-info-lighter": "element-information-lighter", "element-secondary": "element-secondary", "element-secondary-lighter": "element-secondary-lighter",
  "element-disabled": "element-disabled-dark", "element-disabled-light": "element-disabled-light", "element-inverse": "element-inverse-static",
  "icon": "icon-gray", "icon-primary": "icon-primary", "icon-disabled-on": "icon-disabled-on", "bg-inverse": "background-inverse",
  # 그림자
  "shadow1": "alpha-shadow1", "shadow2": "alpha-shadow2", "shadow3": "alpha-shadow3",
}
def block(mode):
    lines, missing = [], []
    for app, suffix in MAP.items():
        name = f"--krds-{mode}-color-{suffix}"
        if f"{name}:" not in official:
            missing.append((app, name)); continue
        lines.append(f"  --color-{app}: var({name});")
    return lines, missing
light, miss_l = block("light")
dark, miss_d = block("high-contrast")
out = ["/* 자동 생성: web/scripts/build-krds-semantic.py — 직접 고치지 않는다.",
       "   KRDS 공식 시맨틱 토큰(krds-tokens.css)을 앱 변수로 이름 붙인 것. 라이트 + 고대비(공식 high-contrast) 두 벌. */",
       ":root {"] + light + ["}",
       "", "/* KRDS 고대비 모드(공식 high-contrast 토큰). html[data-krds-mode=\"high-contrast\"]. 공식은 어두운 면 + 밝은 글자다. */",
       '[data-krds-mode="high-contrast"] {'] + dark + ["}", ""]
(here / "krds-semantic.css").write_text("\n".join(out))
print("light", len(light), "high-contrast", len(dark))
for m in miss_l + miss_d: print("공식에 없음:", m)
