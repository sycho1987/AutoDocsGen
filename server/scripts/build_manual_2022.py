#!/usr/bin/env python3
"""「무기체계 소프트웨어 개발 및 관리 매뉴얼」 2022-6호(2022.12.2.) 기준 서식의 절 템플릿을 만든다.

2024-6호 서식(format-sections.json)을 기준으로, 문서마다 "2024 장절번호 → 2022 장절번호" 변환 규칙(RULES)을 적용하고
2022에만 있는 절(ADD)을 더한다. 같은 규칙을 서버가 실행 중에도 쓴다(자동 생성 표·절을 2022 문서의 알맞은 절에 넣는다).

입력:  server/src/seed-data/format-sections.json (2024 서식),
       reference/format/2022-6/*.pdf (대조용, 저장소에 없음 — 없으면 대조를 건너뛴다)
출력:  server/src/seed-data/format-sections-2022.json (2022 서식의 절 템플릿, 절마다 원본 2024 절 source)
       server/src/seed-data/manual-2022-map.json   (실행 중 변환 규칙, services/manualVersions.ts가 읽는다)
       docs/rules/manual-2022-review.md            (2022 서식 원본 목차와의 대조 결과)
실행:  python3 -I server/scripts/build_manual_2022.py   (이어서 cd server && npm run seed)

규칙 RULES는 [2024 장절번호 접두, 2022 장절번호 접두 | None] 목록이다. 가장 긴 접두가 이긴다(점 단위).
  - None은 2022 문서에 그 절이 없다는 뜻이다.
  - 맞는 규칙이 없으면 default가 "same"이면 번호 그대로, "drop"이면 없다.
2022 시험 문서 3종(STP·STD·STR)은 2024 소프트웨어통합시험서(STD)를 나눈 것이므로 셋 다 source가 STD이다.
"""
import copy
import json
import re
import sys
import unicodedata
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # python3 -I는 스크립트 폴더를 넣지 않는다
import seed_json  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
SEED = ROOT / "server" / "src" / "seed-data"
SRC = SEED / "format-sections.json"
LOCKS = {(l["doc"], l["chapterNo"]): l["lock"] for l in json.loads((SEED / "section-locks.json").read_text(encoding="utf-8"))["sections"]}
OUT = SEED / "format-sections-2022.json"
MAP_OUT = SEED / "manual-2022-map.json"
REPORT = ROOT / "docs" / "rules" / "manual-2022-review.md"
FORMAT_DIR = ROOT / "reference" / "format" / "2022-6"

src_docs = {d["code"]: d["sections"] for d in json.loads(SRC.read_text(encoding="utf-8"))}


def src_section(code, chapter):
    for s in src_docs[code]:
        if s["chapterNo"] == chapter:
            return s
    raise KeyError(f"{code} {chapter}")


def text(md):
    return [{"type": "text", "markdown": md}]


def table(caption, columns, rows):
    return [{"type": "table", "caption": caption, "columns": columns, "rows": rows}]


# ───────────── 공통: 2022 서식의 1장 체계개요·문서개요, 2장 관련문서 ─────────────
# 2022 서식은 모든 문서에 1.2 체계개요(경위·관련기관·운용사이트), 1.3 문서개요(목적·내용 요약·보안), 2장 관련문서가 있다.
# 2024에도 이 구성이 남은 SDP의 절을 복사한다.
COMMON_FROM_SDP = ["1.2", "1.2.1", "1.2.2", "1.2.3", "2", "2.1", "2.2"]
SUMMARY_GUIDANCE = "문서의 각 장에 기술하는 내용을 요약한다"
OTHER_PLAN_GUIDANCE = "이 계획서와 관련된 다른 사업관리 계획서(체계개발실행계획서 등)와의 관계를 기술한다"

TEST_OVERVIEW = [
    ("시험 개요", "시험의 이름, 목적, 범위, 장소, 일정, 조직, 방법을 다음 절로 나누어 기술한다", None),
    ("시험명", "시험명을 기술한다", "[시험명]"),
    ("시험 목적", "시험의 목적을 기술한다", "[시험 목적]"),
    ("시험 범위", "시험 대상 소프트웨어 형상항목과 시험의 범위를 기술한다", "[시험 범위]"),
    ("시험 장소", "시험을 수행하는 장소를 기술한다", "[시험 장소]"),
    ("시험 일정", "시험 일정을 기술한다", "[YYYY.MM.DD ~ YYYY.MM.DD]"),
    ("시험 조직", "시험을 수행하는 조직과 역할을 기술한다", "[시험 조직]"),
    ("시험 방법", "시험 방법(데모·시험·분석·검사 등)을 기술한다", "[시험 방법]"),
]


def overview_sections(base):
    out = []
    for i, (title, guidance, sample) in enumerate(TEST_OVERVIEW):
        chapter = base if i == 0 else f"{base}.{i}"
        out.append({"chapterNo": chapter, "title": title, "guidance": guidance, "sample": text(sample) if sample else None, "lock": "NO_CONTENT" if i == 0 else None})
    return out


def add(chapter, title, guidance=None, sample=None, lock=None, copy_from=None):
    return {"chapterNo": chapter, "title": title, "guidance": guidance, "sample": sample, "lock": lock, "copy": copy_from}


# ───────────── 문서별 규칙 ─────────────
# purpose: 1.3.1 문서목적 예시 문안(문서 이름·구성)
DOCS = {
    "SDP": {
        "source": "SDP", "default": "same", "common": False,
        "rules": [["1.3.2", "1.3.3"], ["4.2.7", None], ["4.2.8", "4.2.7"], ["4.2.9", "4.2.8"], ["4.2.10", "4.2.9"]],
        "add": [
            add("1.3.2", "문서내용의 요약", SUMMARY_GUIDANCE, "SUMMARY"),
            add("1.4", "다른 계획과의 관계", OTHER_PLAN_GUIDANCE, text("본 소프트웨어개발계획서는 [체계개발실행계획서]의 소프트웨어 분야 세부 계획으로서 [관계]를 기술한다.")),
        ],
        "titles": {},
    },
    "SRS": {
        "source": "SRS", "default": "same", "common": True,
        "rules": [["1.2", "1.3"], ["1.2.2", "1.3.3"], ["1.2.3", "1.3.4"], ["2", "3"], ["2.5", "3.4.2"], ["2.6", "3.4.4"], ["2.7", "3.5"], ["2.8", "3.6"], ["2.9", "3.7"],
                  ["2.10", "3.8"], ["2.11", "3.9"], ["2.12", "3.10"], ["3", "5"], ["4", "6"]],
        "add": [
            add("3.4.1", "내부 인터페이스 식별", "체계 내부(CSCI 간, 장비 간) 인터페이스를 식별하여 요구사항을 기술한다",
                table("내부 인터페이스 요구사항", ["식별자", "요구사항", "출처"], [["R–{{DEVICE_ABBR}}–IDR-00x", "[내부 인터페이스 요구사항]", "[출처]"]])),
            add("3.4.3", "내부 인터페이스 관계도", "내부 인터페이스의 관계를 그림으로 나타낸다",
                [{"type": "diagram", "mermaidSource": "flowchart LR\n  A[\"[CSCI 1]\"] <--> B[\"[CSCI 2]\"]"}]),
            add("3.11", "패키지화 요구사항(CSCI 인도 관련)", "CSCI 인도 시 패키징, 라벨링, 처리에 대한 요구사항을 기술한다. 적절한 군 사양 및 표준을 참조할 수 있다", text("해당사항 없음")),
            add("3.12", "요구사항의 우선순위", "모든 요구사항에 대한 상대적인 중요도를 나타내는 우선순위, 중요성, 가중치를 기술한다. 모든 요구사항이 동일한 가중치라면 그대로 언급한다",
                table("요구사항의 우선순위", ["구분", "우선순위", "중요성", "가중치"], [["기능 요구사항", "[1]", "[높음]", "[10]"], ["외부 인터페이스 요구사항", "[1]", "[높음]", "[10]"], ["내부 인터페이스 요구사항", "[1]", "[높음]", "[10]"], ["보안 요구사항", "[1]", "[높음]", "[10]"]])),
            add("4", "개발시험평가방법", "3장에서 기술한 요구사항의 자격부여방법(데모, 시험, 분석, 검사, 특별한 자격부여방법)을 표로 기술한다",
                table("자격부여방법", ["요구사항 식별자", "자격부여방법", "내용"], [["R–{{DEVICE_ABBR}}–XXX-001", "[데모/시험/분석/검사]", "[내용]"]])),
        ],
        "titles": {"1.3.4": "요구사항명세서 식별자", "3.3.1": "인터페이스 식별 및 인터페이스 관계도", "3.4.2": "사용자 인터페이스 식별", "3.4.4": "소프트웨어 형상항목 내부자료 요구사항"},
    },
    "SDD": {
        "source": "SDD", "default": "same", "common": True,
        "rules": [["1.2", "1.3"], ["1.2.2", "1.3.3"], ["1.2.3", "1.3.4"], ["2", "3"], ["2.4.2", None], ["3", "4"], ["3.4", "4.4"], ["3.4.1", None], ["3.4.2", "4.4.1"], ["3.4.3", None],
                  ["4", "5"], ["4.1", "5"], ["4.2", None], ["4.3", None], ["4.3.1", "4.4.2"], ["4.3.2", "4.4.3"], ["5", "6"], ["6", "7"]],
        "add": [
            add("3.11", "소프트웨어 패키징", "소프트웨어 형상항목의 패키징(배포 단위, 묶음 방법)에 대한 설계 결정사항을 기술한다", text("[패키징 설계 결정사항]")),
            add("4.1.1", "CSCI 형상항목", "CSCI를 구성하는 소프트웨어 구성요소(CSC·CSU)를 그림으로 나타낸다", None),
            add("4.1.4", "하드웨어 자원", "소프트웨어 개발에 필요한 컴퓨터 하드웨어 자원을 기술한다. 마이크로 프로세스에 탑재하는 경우 CSU 단위까지 하드웨어를 기술한다",
                table("개발에 필요한 하드웨어 자원", ["구성요소", "구분", "사양", "수량"], [["[구성요소]", "CPU", "[사양]", "[N]"], ["[구성요소]", "RAM", "[사양]", "[N]"], ["[구성요소]", "HDD", "[사양]", "[N]"], ["[구성요소]", "통신 port", "[사양]", "[N]"]])),
            # 5.XX 인터페이스 대상과 상호연동 내역은 CSC 절(5.1~5.n) 다음 번호라 서버가 CSC 절과 함께 만든다(services/unitSections.ts).
        ],
        "titles": {"3.3": "상용제품 활용방안", "4": "소프트웨어 형상항목 구조설계", "4.4": "데이터베이스 설계", "4.4.1": "테이블 목록", "4.4.2": "테이블 설계", "4.4.3": "코드 설계", "6": "요구사항 추적표"},
    },
    "IDD": {
        "source": "IDD", "default": "same", "common": True,
        "rules": [["1.2", "1.3"], ["1.2.2", "1.3.3"], ["1.2.3", "1.3.4"], ["2", None], ["2.2", "3.1"], ["3.1", "3.2"], ["3.1.1", "3.2.3"], ["3.1.1.1", "3.2.4"], ["3.1.1.1.1", "3.2.4.1"],
                  ["3.1.1.1.2", "3.2.4.3"], ["3.1.1.2", "3.2.5"], ["3.1.1.2.1", "3.2.5.1"], ["3.1.1.2.2", "3.2.5.3"], ["3.1.1.3", None], ["3.2", None]],
        "add": [
            add("1.1.1", "적용되는 체계", "이 문서가 적용되는 체계를 식별한다(1.1의 적용범위식별 표)", None),
            add("1.1.2", "인터페이스 식별", "타체계 연동, 체계 내 연동, 사용자 인터페이스로 구분하여 설계결정사항과 연동대상 장비, 설계 시 고려사항을 기술한다",
                table("인터페이스 식별", ["구분", "설계결정사항", "연동대상 장비", "설계 시 고려사항"], [["타체계 연동", "[설계결정사항]", "[장비]", "[고려사항]"], ["체계 내 연동(SW 포함)", "[설계결정사항]", "[장비]", "[고려사항]"], ["사용자 인터페이스", "[설계결정사항]", "[장비]", "[고려사항]"]])),
            add("3.2.1", "인터페이스 종류(구분)", "인터페이스의 종류(타체계, 체계 내부, 사용자)를 구분하여 기술한다", text("[인터페이스 종류]")),
            add("3.2.2", "인터페이스 식별자 부여규칙", "인터페이스 식별자의 부여 규칙을 기술한다(1.3.4 참조 가능)", text("1.3.4 식별자 부여규칙을 따른다.")),
            add("3.2.4.2", "외부(타체계) 체계와 인터페이스 관계", "외부 체계와 주 CSCI 간의 인터페이스 관계를 표로 기술한다",
                table("외부(타체계)와 인터페이스 관계", ["외부 체계", "주 CSCI", "관계"], [["[외부 체계]", "[CSCI]", "[관계]"]])),
            *[add(f"3.2.{n}.3.{i}", t, g, None) for n in (4, 5) for i, (t, g) in enumerate([
                ("데이터 특성", "인터페이스 식별자·명칭·유형·발생주기, 자료요소별 용도·형태·크기·허용값·단위·정밀도, 제공처·수신처를 기술한다"),
                ("통신방법 특성", "통신 링크/대역/빈도/매체, 메시지 형식, 흐름제어, 전송률, 라우팅·어드레싱, 전송 서비스, 안전·보안 고려사항을 기술한다"),
                ("프로토콜 특성", "프로토콜의 우선순위/계층, 패킷, 합법성 체크·에러제어·복구절차, 동기화, 상태·식별 특성을 기술한다"),
                ("기타 특성", "인터페이스 개체의 물리적 호환성(치수, 허용오차, 플러그 호환성 등)과 같은 기타 특성을 기술한다"),
            ], start=1)],
            add("3.2.5.2", "내부 인터페이스 관계", "체계 내부 장비·CSCI 간의 인터페이스 관계를 표로 기술한다",
                table("내부 인터페이스 관계", ["시작 장비", "종료 장비", "관계"], [["[장비]", "[장비]", "[관계]"]])),
        ],
        "titles": {"1.3.4": "식별자 부여규칙", "3.1": "인터페이스 설계 결정사항", "3.2": "인터페이스 식별", "3.2.3": "인터페이스 대상 및 관계도", "3.2.4": "외부(타체계) 인터페이스",
                   "3.2.4.1": "외부(타체계)와 인터페이스 구성도", "3.2.4.3": "외부(타체계) 인터페이스 목록", "3.2.5": "내부 인터페이스", "3.2.5.1": "내부 인터페이스 구성도", "3.2.5.3": "내부 인터페이스 목록"},
    },
    "DBDD": {
        "source": "DBDD", "default": "same", "common": True,
        "rules": [["1.2", "1.3"], ["1.2.2", "1.3.3"], ["2", "3"], ["3", "4"], ["4", "5"], ["5", "6"], ["6", "7"]],
        "add": [],
        "titles": {"1.2.1": "개발(사용, 유지보수 포함) 기록", "1.2.3": "운용장소"},
    },
    "STP": {
        "source": "STD", "default": "drop", "common": True,
        "rules": [["1", "1"], ["1.2", "1.3"], ["1.2.2", "1.3.3"], ["1.2.3", "1.3.4"], ["2", "3"], ["3", "5"], ["3.5.3", "5.4.4"], ["4", "6"], ["4.1.4", "6.1.6"], ["4.1.5", "6.1.7"],
                  ["4.2", "6.2"], ["5", "7"], ["9", "8"], ["10", "9"], ["부록A", "부록A"]],
        "add": [
            add("1.4", "다른 계획과의 관계", "시험계획서와 이와 관련된 사업관리 계획서와의 관계를 기술한다", text("본 소프트웨어통합시험계획서는 [체계개발계획서]의 [관련 절]에 따른 세부 시험계획이다.")),
            *overview_sections("4"),
            add("5.4.1", "소프트웨어 통합시험 환경의 각 요소를 획득하고 개발하는 활동", "시험에 필요한 소프트웨어 품목과 하드웨어·장비를 식별하고 획득·개발하는 활동을 기술한다", text("[획득·개발 활동]")),
            add("5.4.2", "소프트웨어 통합시험 환경의 각 항목을 사용하기 전에 설치하고 시험하는 활동", "시험 전에 소프트웨어 품목을 하드웨어에 탑재하고 시험 환경을 확인하는 활동을 기술한다", text("[설치·확인 활동]")),
            add("5.4.3", "소프트웨어 통합시험 환경의 각 항목을 통제 및 유지하는 활동", "시험 기간 중 시험 환경(소프트웨어, 하드웨어, 기타 자원)의 접근 통제와 유지 방법을 기술한다", text("[통제·유지 활동]")),
            add("5.4.5", "수행될 시험", "시험 사이트에서 수행될 시험을 식별한다(6장 참조 가능)", text("수행될 시험은 6장 시험 식별을 참조한다.")),
            add("6.1.3.1", "형상항목 품질확인 방법", "개발된 형상항목의 품질확인 방법(데모, 분석, 검사, 시험)을 기술한다",
                table("형상항목 품질확인 방법", ["방법", "내용"], [["데모(Demonstration)", "시나리오를 수행시켜 요구사항 만족 여부를 확인"], ["분석(Analysis)", "획득된 자료를 분석하여 요구사항 만족 여부를 확인"], ["검사(Inspection)", "항목·문서·코드를 직접 확인하여 요구사항 만족 여부를 확인"], ["시험(Test)", "시험자료로 기능을 수행시켜 요구사항 만족 여부를 확인"]])),
            add("6.1.3.2", "재시험 절차", "기능 변경·오류 수정 시 반복 시험의 목적, 유형과 추진전략, 절차(오류 발생 및 등록, 접수·판단·분석, 수정, 재시험)를 기술한다", text("[재시험 절차]")),
            add("6.1.4", "시험 진행절차", "시험의 계획 순서나 진행을 설명한다", text("1) 시험계획서 작성\n2) 시험명세서 작성(테스트 케이스 개발, 테스트 데이터 작성)\n3) 테스트 수행\n4) 테스트 수행결과 기록\n5) 결점 분석")),
            add("6.1.5", "자료 기록, 축적(reduction), 분석", "시험 기간 동안과 시험 후에 사용될 자료 기록, 축적, 분석 절차를 식별하고 기술한다",
                table("자료기록, 축적 및 분석절차", ["구분", "절차"], [["[구분]", "[절차]"]])),
        ],
        "titles": {"1.3.4": "시험계획서 식별자", "3": "소프트웨어 통합계획", "5": "소프트웨어 통합시험 환경", "6.2": "시험 계획", "7": "시험 일정"},
        "replace": [["소프트웨어통합시험서", "소프트웨어통합시험계획서"]],
        "purpose": "본 소프트웨어통합시험계획서는 {{PROJECT}}의 소프트웨어 형상항목(CSCI: Computer Software Configuration Item)에 대한 개요, 관련문서, 소프트웨어 통합계획, 시험 개요, 시험 환경, 시험 식별, 시험 일정, 요구사항 추적성 등을 규정한 문서이다.",
        "overview": "본 문서는 {{PROJECT}}의 소프트웨어 통합시험 계획을 기술함을 목적으로 하며, [보안등급] 등급으로 관리한다.",
    },
    "STD": {
        "source": "STD", "default": "drop", "common": True,
        "rules": [["1", "1"], ["1.2", "1.3"], ["1.2.2", "1.3.3"], ["1.2.3", "1.3.4"], ["6", "4"], ["4.2", "5.1"], ["7", "5"], ["9", "6"], ["10", "7"], ["부록A", "부록A"], ["부록B", "부록B"]],
        "add": [*overview_sections("3")],
        "titles": {"1.3.4": "시험절차서 식별자", "5": "시험 내역", "5.1": "시험 항목 목록"},
        "guidance": {"5": "시험 항목 목록과 시험 케이스마다 요구사항, 선행 조건, 시험 입력자료, 시험 예상 결과, 결과 평가를 위한 기준, 시험 절차, 가정 및 제약사항을 기술한다"},
        "replace": [["소프트웨어통합시험서", "소프트웨어통합시험절차서"]],
        "purpose": "본 소프트웨어통합시험절차서는 {{PROJECT}}의 소프트웨어 형상항목(CSCI: Computer Software Configuration Item)에 대한 개요, 관련문서, 시험 개요, 시험 준비사항, 시험 내역(시험 절차), 요구사항 추적성 등을 규정한 문서이다.",
        "overview": "본 문서는 {{PROJECT}}의 소프트웨어 통합시험 준비사항과 시험 절차를 기술함을 목적으로 하며, [보안등급] 등급으로 관리한다.",
    },
    "STR": {
        "source": "STD", "default": "drop", "common": True,
        "rules": [["1", "1"], ["1.2", "1.3"], ["1.2.2", "1.3.3"], ["1.2.3", "1.3.4"], ["8", "5"], ["7", "6"], ["10", "9"], ["부록C", "부록B"]],
        "add": [
            add("3", "소프트웨어 통합결과", "소프트웨어 통합의 일정, 절차 및 내역, 결과를 다음 절로 나누어 기술한다", None, "NO_CONTENT"),
            add("3.1", "통합 일정", "소프트웨어 통합 일정(계획 대비 실적)을 기술한다", text("[통합 일정]")),
            add("3.2", "통합 절차 및 통합 내역", "수행한 통합 절차와 통합 내역을 기술한다", text("[통합 절차 및 통합 내역]")),
            add("3.3", "통합 결과", "소프트웨어 통합 결과를 기술한다", text("[통합 결과]")),
            *overview_sections("4"),
            add("5.2", "시험 환경", "실제 운영환경과 시험환경의 차이에 대한 평가 방법과 그 차이가 시험결과에 미치는 영향을 기술한다",
                table("실제환경과 시험환경 차이", ["번호", "시험환경", "실제환경과의 차이점", "차이점 평가방법", "미치는 영향"], [["1", "[시험환경]", "[차이점]", "[평가방법]", "[영향]"]])),
            add("5.3", "보완요구사항 및 대책", "시험 대상 소프트웨어의 설계, 운영, 시험에서 추천된 개선책과 그 영향을 기술한다. 추천된 개선책이 없으면 \"없음\"으로 기술한다",
                table("개선사항", ["번호", "개선사항", "관련단계", "기대효과"], [["1", "[개선사항]", "[설계/운영/시험]", "[기대효과]"]])),
            add("7", "요구사항기반 시험 완료여부", "요구사항별로 시험이 완료되었는지(요구사항 기반 시험 수행률)를 기술한다",
                table("요구사항기반 시험 완료여부", ["요구사항 식별자", "시험 식별자", "판정"], [["R–{{DEVICE_ABBR}}–XXX-001", "T–{{DEVICE_ABBR}}–XXX-001", "[양호/불량/생략]"]])),
            add("8", "소프트웨어 통합시험 일지", "이 결과서에 의해서 망라되는 시험 사건을 연대별로 기록한다(시험 일시·장소, 사용한 하드웨어·소프트웨어 구성, 시험 관련 활동과 수행자). 가능하면 그림이나 부록으로 표현한다", None),
            add("8.1", "시험에 사용된 하드웨어", "시험에 사용된 하드웨어와 시험절차서 내용과의 변동사항(내용·사유)을 기술한다",
                table("시험에 사용된 하드웨어", ["장비명", "장비사양", "수량"], [["[장비명]", "[사양]", "[N EA]"]])),
            add("8.2", "시험에 사용된 소프트웨어", "시험에 사용된 소프트웨어와 시험절차서 내용과의 변동사항(내용·사유)을 기술한다",
                table("시험에 사용된 소프트웨어", ["프로그램명", "비고"], [["[프로그램명]", "[비고]"]])),
            add("8.3", "세부 시험항목", "세부 시험항목을 기술한다(부록A 소프트웨어 통합시험 일지 참조 가능)", text("세부 시험항목은 부록A의 \"소프트웨어 통합시험 일지\"를 참조한다.")),
            add("부록A", "소프트웨어 통합시험 일지", "시험 일지를 부록으로 첨부한다", text("[시험 일지]")),
        ],
        "titles": {"1.3.4": "시험결과서 식별자", "4": "소프트웨어 통합시험 개요", "5": "소프트웨어 통합시험 결과 개요", "6": "세부 시험결과", "부록B": "부록B"},
        "guidance": {"5": "시험결과의 개요를 다음 절로 나누어 기술한다", "6": "각 시험에 대한 세부적인 결과(시험결과, 직면한 문제점)를 시험 식별자별로 기술한다"},
        "samples": {"5": None, "6": text("각 시험에 대한 세부 시험결과는 다음과 같다.")},
        "replace": [["소프트웨어통합시험서", "소프트웨어통합시험결과서"]],
        "purpose": "본 소프트웨어통합시험결과서는 {{PROJECT}}의 소프트웨어 형상항목(CSCI: Computer Software Configuration Item)에 대한 개요, 관련문서, 소프트웨어 통합결과, 시험 개요, 시험결과 개요, 세부 시험결과, 요구사항기반 시험 완료여부, 시험 일지 등을 규정한 문서이다.",
        "overview": "본 문서는 {{PROJECT}}의 소프트웨어 통합시험 결과를 기술함을 목적으로 하며, [보안등급] 등급으로 관리한다.",
    },
    "SIP": {"source": "SIP", "default": "same", "common": True, "rules": [["1.2", "1.3"], ["1.2.2", "1.3.3"], ["2", "3"], ["3", "4"], ["4", "5"]], "add": [], "titles": {}},
    "SIG": {"source": "SIG", "default": "same", "common": True, "rules": [["1.2", "1.3"], ["1.2.2", "1.3.3"], ["1.2.3", "1.3.4"], ["2", "3"], ["3", "4"]], "add": [], "titles": {"3": "펌웨어 프로그래밍 지시사항"}},
    "SVD": {"source": "SVD", "default": "same", "common": True, "rules": [["1.2", "1.3"], ["1.2.2", "1.3.3"], ["2", "3"], ["3", "4"]], "add": [], "titles": {"3.1.1.2": "원본 파일"}},
    "SPS": {
        "source": "SPS", "default": "same", "common": True,
        "rules": [["1.2", "1.3"], ["1.2.2", "1.3.3"], ["1.2.3", "1.3.4"], ["2", "3"], ["3", "4"], ["4", "5"], ["5", "6"]],
        "add": [
            add("3.4", "패키징 요구사항", "소프트웨어 복사본의 포장 및 표기방법에 대한 요구사항을 설명한다", text("소프트웨어산출물명세서 3.1항의 \"실행파일\"과 3.2항의 \"원본파일\"은 [매체]에 탑재되어 납품된다.")),
            add("4.1", "생성절차", "원본 파일로부터 실행 파일을 생성하고 탑재하는 절차를 다음 절로 나누어 기술한다", None, "NO_CONTENT"),
            add("4.1.1", "환경", "소스코드 개발환경, 컴파일/빌드 환경, 탑재 도구와 컴퓨터 하드웨어 자원 활용을 기술한다", text("(1) 소스코드 개발환경: [도구]\n(2) 컴파일/빌드 환경: [도구]\n(3) 탑재 도구: [도구]")),
            add("4.1.2", "생성방법", "원본 파일로부터 실행 가능한 파일을 생성하기 위한 편집/빌드 절차와 사용할 컴파일러(버전 포함), 설정, 선택사항을 기술한다", text("[편집/빌드 절차]")),
            add("4.1.3", "탑재절차", "생성한 실행 파일을 펌웨어나 배포 매체에 탑재(Flash Memory Fusing 등)하는 절차를 기술한다", text("[탑재 절차]")),
            add("4.2", "수정절차", "소프트웨어 형상항목을 수정하기 위한 지원 설비·장비·소프트웨어, 데이터베이스/자료파일, 설계·코딩 협의사항, 편집/빌드 절차, 통합·시험 절차를 기술한다", text("[수정 절차]")),
        ],
        "titles": {"4": "소프트웨어 생성 및 수정절차"},
    },
    # SCS는 2022 개별 서식이 없어 별첨1-2 표준 목차를 따른다: 4.2는 구매 소프트웨어별 설치 절차뿐이고 획득방법과 그 부록이 없다.
    "SCS": {
        "source": "SCS", "default": "same", "common": False,
        "rules": [["4.2.1", None], ["4.2.2", None], ["4.2.2.1", "4.2.1"], ["부록A", None], ["부록B", None]],
        "add": [add("4.2", "구매 소프트웨어 목록", "구매 소프트웨어의 목록을 기술하고, 소프트웨어마다 설치 절차를 하위 절로 나누어 기술한다", text("구매 소프트웨어는 [구매 소프트웨어명] 등이며, 소프트웨어별 설치 절차는 하위 절과 같다."))],
        "titles": {"4.2.1": "구매 소프트웨어별 설치 절차"},
        "guidance": {"4.2.1": "구매 소프트웨어마다 절을 나누어(4.2.1, 4.2.2, …) 설치 절차를 기술한다"},
        "samples": {"4.2.1": text("[구매 소프트웨어명]의 설치 절차는 다음과 같다: [설치 단계별 절차]")},
    },
    # 전이계획서·설치결과서도 2022 표준 목차에는 1.2 체계개요·2장 관련문서가 있어 본문 장이 하나씩 뒤다.
    "STrP": {"source": "STrP", "default": "same", "common": True, "rules": [["1.2", "1.3"], ["1.2.2", "1.3.3"], *[[str(n), str(n + 1)] for n in range(2, 8)]], "add": [], "titles": {}, "replace": [["에 대한 개요, ", "에 대한 개요, 관련문서, "]]},
    "SIR": {"source": "SIR", "default": "same", "common": True, "rules": [["1.2", "1.3"], ["1.2.2", "1.3.3"], *[[str(n), str(n + 1)] for n in range(2, 5)]], "add": [], "titles": {}, "replace": [["에 대한 개요, ", "에 대한 개요, 관련문서, "]]},
}
# 개별 서식이 없고 별첨1-2 표준 목차만 있는 나머지 문서는 2022·2024가 같다.
for code in ["SSRS", "SSDD", "ICD", "SUM", "SCOM", "OTESP", "OTESR", "COM", "CPM"]:
    DOCS[code] = {"source": code, "default": "same", "common": False, "rules": [], "add": [], "titles": {}}

# 2022 문서 이름(1.3.2 요약·경고 문구에 쓰는 장 설명)
CHAPTER_DESC = {
    "개요": "본 문서가 적용되는 대상 체계 및 소프트웨어에 대한 식별, 개요 및 개략적인 정보를 기술함",
    "관련문서": "본 문서에서 적용하는 모든 문서에 대해 정부/비정부 문서를 구분하여 문서번호, 문서명, 일자, 발행처를 기술함",
    "참고사항": "본 문서를 이해하는 데 도움을 주는 일반적인 정보(용어, 약어 목록을 포함한 특정 목적 및 정의)를 기술함",
    "참고사항/부록(필요시)": "본 문서를 이해하는 데 도움을 주는 일반적인 정보(용어, 약어 목록을 포함한 특정 목적 및 정의)를 기술함",
}


def chapter_key(c):
    if c.startswith("부록"):
        return (1, c)
    return (0, tuple(int(x) for x in c.split(".")))


def match(rules, default, chapter):
    """규칙(가장 긴 접두)으로 2024 장절번호를 2022 장절번호로 바꾼다. 없으면 None."""
    best = None
    for frm, to in rules:
        if chapter == frm or chapter.startswith(frm + "."):
            if best is None or len(frm) > len(best[0]):
                best = (frm, to)
    if best is None:
        return chapter if default == "same" else None
    frm, to = best
    if to is None:
        return None
    return to + chapter[len(frm):]


def apply_replace(value, pairs):
    if isinstance(value, str):
        for a, b in pairs:
            value = value.replace(a, b)
        return value
    if isinstance(value, list):
        return [apply_replace(v, pairs) for v in value]
    if isinstance(value, dict):
        return {k: apply_replace(v, pairs) for k, v in value.items()}
    return value


def build_doc(code, spec):
    source = spec["source"]
    out = {}
    notes = []
    # 1) 2024 절을 규칙으로 옮긴다
    for s in src_docs[source]:
        target = match(spec["rules"], spec["default"], s["chapterNo"])
        if target is None:
            continue
        if target in out:
            notes.append(f"{source} {s['chapterNo']} → {target}: 이미 {out[target]['source']['chapterNo']}가 차지해 절은 만들지 않음(하위 절만 옮김)")
            continue
        sec = copy.deepcopy(s)
        sec["chapterNo"] = target
        sec["source"] = {"doc": source, "chapterNo": s["chapterNo"]}
        out[target] = sec
    # 2) 공통 1장·2장
    if spec["common"]:
        for ch in COMMON_FROM_SDP:
            if ch in out:
                continue
            sec = copy.deepcopy(src_section("SDP", ch))
            sec["source"] = {"doc": "SDP", "chapterNo": ch}
            sec = apply_replace(sec, [["본 SW개발계획서와", "본 문서와"]])
            out[ch] = sec
        if "1.3.2" not in out:
            out["1.3.2"] = {"chapterNo": "1.3.2", "title": "문서내용의 요약", "guidance": SUMMARY_GUIDANCE, "sample": "SUMMARY", "source": None}
    # 3) 2022에만 있는 절
    for a in spec["add"]:
        sec = {"chapterNo": a["chapterNo"], "title": a["title"], "guidance": a["guidance"], "sample": a["sample"], "source": None}
        if a.get("lock"):
            sec["lock"] = a["lock"]
        if a["chapterNo"] in out:
            notes.append(f"추가 절 {a['chapterNo']}가 옮긴 절을 대신함")
        out[a["chapterNo"]] = sec
    # 4) 제목·안내·예시 바꾸기
    for ch, title in spec.get("titles", {}).items():
        if ch in out:
            out[ch]["title"] = title
        else:
            notes.append(f"제목 바꿀 절 {ch} 없음")
    for ch, g in spec.get("guidance", {}).items():
        out[ch]["guidance"] = g
    for ch, sample in spec.get("samples", {}).items():
        out[ch]["sample"] = sample
    if spec.get("replace"):
        for ch, sec in out.items():
            sec["sample"] = apply_replace(sec.get("sample"), spec["replace"])
            sec["guidance"] = apply_replace(sec.get("guidance"), spec["replace"])
    if spec.get("purpose") and "1.3.1" in out:
        out["1.3.1"]["sample"] = text(spec["purpose"])
    if spec.get("overview") and "1.3" in out:
        out["1.3"]["sample"] = text(spec["overview"])
    # 5) 부모 없는 절 확인, 정렬
    for ch in out:
        if "." in ch and not ch.startswith("부록"):
            parent = ch.rsplit(".", 1)[0]
            if parent not in out:
                notes.append(f"{ch}의 상위 절 {parent} 없음")
    sections = [out[k] for k in sorted(out, key=chapter_key)]
    # 2024에서 하위 절만 묶던 구분용 절(NO_CONTENT)이 2022에서 하위 절 없이 남으면 내용을 쓸 수 있게 푼다(예: IDD 3.2.3 인터페이스 대상 및 관계도).
    for sec in sections:
        src = sec.get("source")
        has_child = any(o.startswith(sec["chapterNo"] + ".") for o in out)
        if src and LOCKS.get((src["doc"], src["chapterNo"])) == "NO_CONTENT" and not has_child:
            sec["lock"] = "NONE"
            notes.append(f"{sec['chapterNo']}: 2024 구분용 절이지만 2022에서 하위 절이 없어 내용 제한을 풂")
    # 6) 1.3.2 문서내용의 요약 예시: 이 문서의 장 구성
    for sec in sections:
        if sec.get("sample") == "SUMMARY":
            rows = []
            for top in sections:
                ch = top["chapterNo"]
                if "." in ch or ch.startswith("부록"):
                    continue
                desc = CHAPTER_DESC.get(top["title"]) or (top.get("guidance") or "").split(". ")[0] or f"[{top['title']}에 대한 내용 요약]"
                desc = re.sub(r"[을를] 다음 절로 나누어 기술한다$", lambda m: m.group(0)[0] + " 기술함", desc)
                desc = re.sub(r"기술한다$", "기술함", desc)
                rows.append([f"{ch} {top['title']}", desc])
            appendices = [s["title"] for s in sections if s["chapterNo"].startswith("부록")]
            if appendices:
                rows.append(["부록", ", ".join(appendices) + " (부록이 있는 경우에 작성)"])
            sec["sample"] = table("문서요약", ["구분", "내용"], rows)
    for sec in sections:
        if sec.get("sample") is None:
            sec.pop("sample", None)
        sec.pop("copy", None)
    return sections, notes


def norm(s):
    s = unicodedata.normalize("NFC", s)
    return re.sub(r"[\s·⦁․,()（）/\-–]", "", s).replace("화일", "파일").replace("다이아그램", "다이어그램")


def pdf_heads(code):
    """2022 서식 PDF 본문의 장절 제목(번호, 제목). 파일이 없으면 None."""
    if not FORMAT_DIR.exists():
        return None
    try:
        import fitz  # PyMuPDF
    except ImportError:
        return None
    files = [p for p in FORMAT_DIR.glob("*.pdf") if re.search(rf"\({re.escape(code)}\)", unicodedata.normalize("NFC", p.name))]
    if not files:
        return None
    heads = []
    for line in "\n".join(p.get_text() for p in fitz.open(files[0])).splitlines():
        m = re.match(r"^\s*((?:\d{1,2}\.){0,4}\d{1,2})\.?\s+([가-힣A-Za-z][^·]{0,60}?)\s*$", line)
        if m and not re.search(r"\d{4}|YYYY|[A-Z]{3,}-\d", line):
            heads.append((m.group(1), m.group(2).strip()))
    return heads


def main():
    built = []
    mapping = {"version": "2022-12-02", "docs": {}}
    report = [
        "# 2022-6호 서식 대조",
        "",
        "> `server/scripts/build_manual_2022.py`가 만든다(2024 서식 절 + 변환 규칙 + 2022 전용 절). 직접 고치지 않는다.",
        "> 원본 대조는 `reference/format/2022-6/`의 PDF 본문 장절 제목과 비교한 것이다(PDF 글자 추출의 한계로 표·그림 안 글자가 섞일 수 있다).",
        "",
    ]
    for code, spec in DOCS.items():
        sections, notes = build_doc(code, spec)
        built.append({"code": code, "sections": sections})
        mapping["docs"][code] = {"source": spec["source"], "default": spec["default"], "rules": spec["rules"]}
        if not spec["rules"] and not spec["add"] and not spec.get("titles"):
            continue
        added = [s for s in sections if not s.get("source")]
        report.append(f"## {code} (원본 2024 {spec['source']}, 절 {len(sections)}개, 2022 전용 {len(added)}개)")
        report.append("")
        if notes:
            report += [f"- {n}" for n in notes]
        heads = pdf_heads(code)
        if heads is not None:
            mine = {(s["chapterNo"], norm(s["title"])) for s in sections}
            mine_titles = {norm(s["title"]) for s in sections}
            mine_chapters = {s["chapterNo"] for s in sections}
            missing = sorted({(c, t) for c, t in heads if c.count(".") <= 3 and norm(t) not in mine_titles and c not in mine_chapters}, key=lambda x: (chapter_key(x[0]), x[1]))
            renamed = sorted({(c, t) for c, t in heads if c in mine_chapters and c.count(".") <= 2 and (c, norm(t)) not in mine}, key=lambda x: (chapter_key(x[0]), x[1]))
            if missing:
                report.append("- 원본에 있으나 템플릿에 없는 절(예시 항목 포함): " + ", ".join(f"{c} {t}" for c, t in missing))
            if renamed:
                report.append("- 같은 번호의 제목이 원본과 다른 절(원본 예시 번호가 섞인 것 포함): " + ", ".join(f"{c} {t}" for c, t in renamed))
            if not missing and not renamed:
                report.append("- 원본 목차와 차이 없음")
        report.append("")
        report.append("| 장절 | 제목 | 원본(2024) |")
        report.append("|---|---|---|")
        for s in sections:
            src = f"{s['source']['doc']} {s['source']['chapterNo']}" if s.get("source") else "2022 전용"
            report.append(f"| {s['chapterNo']} | {s['title']} | {src} |")
        report.append("")
    seed_json.write(OUT, built)
    seed_json.write(MAP_OUT, mapping)
    REPORT.write_text("\n".join(report) + "\n", encoding="utf-8")
    print(f"{OUT.relative_to(ROOT)}: {len(built)}종, 절 {sum(len(d['sections']) for d in built)}개")
    print(f"{MAP_OUT.relative_to(ROOT)}, {REPORT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
