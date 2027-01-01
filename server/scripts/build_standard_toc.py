#!/usr/bin/env python3
"""별첨1-2 "6. 기술문서 표준서식"의 표준 목차에서 누락 문서 11종의 절 템플릿을 만들고, 기존 문서에 빠진 고정 절을 보강한다.

입력:  reference/format/2024-6/별첨1-2. 기술문서 작성서식.pdf (저장소에 없음 — .gitignore), server/src/seed-data/format-sections.json
출력:  server/src/seed-data/format-sections.json (새 문서 11종을 추가·갱신, SDD 보강), docs/rules/standard-toc-review.md (대조 결과)
실행:  python3 -I server/scripts/build_standard_toc.py   (이어서 python3 -I server/scripts/section_classification.py, cd server && npm run seed)

기존 11종(SDP·SRS·SDD·IDD·DBDD·STD·SVD·SPS·SIP·SIG·SCS)은 개별 서식(별첨1-3~1-17)에서 이미 절 단위로 추출해 두었으므로 고치지 않는다.
다만 별첨1-2 표준 목차와 대조해 SDD에 빠진 고정 절(3.3.1.x, 4.2.1~4.2.3)만 IDD의 같은 절을 복사해 넣는다.
새 문서 11종은 개별 서식 파일이 없어 별첨1-2의 목차(번호·제목)만 있다. 1·2장과 마지막 "참고사항" 장은 기존 문서와 같은 구성·예시를 복사한다.
"""
import copy
import json
import re
import sys
from pathlib import Path

import fitz  # PyMuPDF

ROOT = Path(__file__).resolve().parents[2]
PDF = ROOT / "reference" / "format" / "2024-6" / "별첨1-2. 기술문서 작성서식.pdf"
SECTIONS = ROOT / "server" / "src" / "seed-data" / "format-sections.json"
REPORT = ROOT / "docs" / "rules" / "standard-toc-review.md"

# 표준서식 번호 → (문서 코드, 영문명). 서식-10·11은 별첨1-2에서 <삭제>.
NEW_DOCS = {
    1: ("SSRS", "System/Subsystem Requirements Specification"),
    3: ("SSDD", "System/Subsystem Design Description"),
    5: ("ICD", "Interface Control Document"),
    12: ("SUM", "Software User Manual"),
    13: ("SCOM", "System Computer Operator Manual"),
    17: ("STrP", "Software Transition Plan"),
    20: ("OTESP", "Operational Test and Evaluation Support Plan"),
    21: ("OTESR", "Operational Test and Evaluation Support Result"),
    22: ("SIR", "Software Installation Result"),
    23: ("COM", "Computer Operation Manual"),
    24: ("CPM", "Computer Programming Manual"),
}
# SDD에 보강하는 절(이미 들어 있으면 다시 넣지 않지만 보고서에는 항상 적는다)
SDD_ADDED = ["3.3.1", "3.3.1.1", "3.3.1.1.1", "3.3.1.1.2", "3.3.1.2", "3.3.1.2.1", "3.3.1.2.2", "3.3.1.3", "3.3.1.3.1", "4.2.1", "4.2.2", "4.2.3"]
EXISTING = {2: "SDP", 4: "SRS", 6: "SDD", 7: "IDD", 8: "DBDD", 9: "STD", 14: "SVD", 15: "SPS", 16: "SIP", 18: "SIG", 19: "SCS"}

LINE = re.compile(r"^\s*(\d+(?:\.(?:\d+|[Xx]))*)\.?\s*(.*)$")


def read_forms():
    text = "\n".join(p.get_text() for p in fitz.open(PDF))
    text = text.split("7. 기술문서 작성서식 예")[0]
    parts = re.split(r"\[표준서식\s*-\s*(\d+)\]", text)
    forms = {}
    for i in range(1, len(parts), 2):
        n, body = int(parts[i]), parts[i + 1]
        m = re.search(r"서식명\s*[：:]\s*(.+)", body)
        if not m:
            continue
        stage = re.search(r"작성단계/작성기관\s*[：:]\s*(.+)", body)
        purpose = re.search(r"작성목적\s*[：:]\s*(.*?)\n\s*4\.?\s*표준", body, re.S)
        toc = re.search(r"4\.?\s*표준\s*목차/구성(.*)", body, re.S)
        lines = []
        for l in (toc.group(1) if toc else "").split("\n"):
            if not l.strip() or l.startswith("=====") or re.match(r"^\s*-\s*\d+\s*-\s*$", l) or "제5장 산출물 표준서식" in l:
                continue
            lines.append(l.rstrip())
        forms[n] = {
            "name": re.sub(r"\s*\(.*", "", m.group(1)).strip() if False else m.group(1).strip(),
            "stage": stage.group(1).strip() if stage else "",
            "purpose": re.sub(r"\s+", " ", purpose.group(1)).strip() if purpose else "",
            "lines": lines,
        }
    return forms


def parse_toc(lines):
    """목차 줄 → [{chapterNo, title, notes[]}]. 번호 없는 줄은 앞 절의 안내문(notes)으로 붙인다. 문서 제목 줄(첫 줄)은 버린다."""
    out = []
    for l in lines:
        m = LINE.match(l)
        if m and m.group(2):
            out.append({"chapterNo": m.group(1), "title": m.group(2).strip(), "notes": []})
        elif out and l.strip():
            out[-1]["notes"].append(l.strip())
    return out


def normalize_numbers(secs, log):
    """'3.2.X' 같은 반복 표시를 첫 번째 항목 번호(…1)로 바꾸고, 원본 번호 오기(상위 절에서 1번이 빠진 경우)를 바로잡는다."""
    out = []
    last_at = {}  # 부모 번호 → 마지막으로 쓴 자식 번호(반복 표시가 중간에 끼어 있을 때 같은 항목을 가리키게 한다)
    for s in secs:
        parts = s["chapterNo"].split(".")
        orig = s["chapterNo"]
        for i, seg in enumerate(parts):
            if seg not in ("x", "X"):
                continue
            prefix = ".".join(parts[:i])
            if i < len(parts) - 1:  # 3.3.x.1 → x는 바로 앞에 나온 3.3.N 항목
                parts[i] = str(last_at.get(prefix, 1))
            else:  # 3.3.X → 같은 부모에서 아직 안 쓴 다음 번호
                k = 1
                while any(o["chapterNo"] == f"{prefix}.{k}" for o in secs + out):
                    k += 1
                parts[i] = str(k)
                s["notes"].insert(0, "이 절은 항목(하부체계·인터페이스 등)마다 반복해 작성한다(표준 목차의 %s)." % orig)
        s["chapterNo"] = ".".join(parts)
        if s["chapterNo"] != orig:
            log.append(f"반복 표시 `{orig}` → `{s['chapterNo']}`")
        if len(parts) > 1:
            last_at[".".join(parts[:-1])] = int(parts[-1])
        out.append(s)
    # 번호가 2부터 시작하는 형제 절(예: 3.2.2, 3.2.3만 있음)은 1부터 다시 매긴다
    by_parent = {}
    for s in out:
        by_parent.setdefault(s["chapterNo"].rsplit(".", 1)[0] if "." in s["chapterNo"] else "", []).append(s)
    rename = {}
    for parent, kids in by_parent.items():
        if not parent:
            continue
        nums = [int(k["chapterNo"].rsplit(".", 1)[1]) for k in kids]
        if nums and nums[0] != 1 and nums == list(range(nums[0], nums[0] + len(nums))):
            for k, num in zip(kids, range(1, len(kids) + 1)):
                rename[k["chapterNo"]] = f"{parent}.{num}"
    if rename:
        for s in out:
            for old, new in sorted(rename.items(), key=lambda kv: -len(kv[0])):
                if s["chapterNo"] == old or s["chapterNo"].startswith(old + "."):
                    log.append(f"원본 번호 오기 `{s['chapterNo']}` → `{new + s['chapterNo'][len(old):]}`")
                    s["chapterNo"] = new + s["chapterNo"][len(old):]
                    break
    return out


def main():
    forms = read_forms()
    data = json.loads(SECTIONS.read_text(encoding="utf-8"))  # 읽으면 줄바꿈이 \n으로 바뀐다(내용은 같다)
    by_code = {d["code"]: d for d in data}
    sdp, sip, idd, sdd = (by_code[c]["sections"] for c in ("SDP", "SIP", "IDD", "SDD"))

    def pick(secs, pred):
        return [copy.deepcopy(s) for s in secs if pred(s["chapterNo"])]

    ch1 = pick(sdp, lambda n: n.split(".")[0] == "1")  # 1 개요, 1.1 적용범위, 1.2 체계개요(1.2.x), 1.3 문서개요(1.3.x)
    ch2 = pick(sdp, lambda n: n.split(".")[0] == "2")  # 2 관련문서, 2.1 정부 문서, 2.2 비정부 문서
    ch1_short = pick(sip, lambda n: n.split(".")[0] == "1")  # 1 개요, 1.1 적용범위, 1.2 문서개요(1.2.x): 체계개요·관련문서 장이 없는 문서(STrP·SIR)용
    tail = pick(sip, lambda n: n.split(".")[0] == "4")  # 참고사항/부록(필요시), 용어/약어 설명, 기타 참고자료

    report = ["# 별첨1-2 표준 목차 대조 결과", "",
              "> `server/scripts/build_standard_toc.py`가 만든다(`reference/format/2024-6/별첨1-2. 기술문서 작성서식.pdf`의 \"6. 기술문서 표준서식\" 기준). 직접 고치지 않는다.", ""]

    # ── 1) 새 문서 11종 ──────────────────────────────────────
    summary = []
    for n, (code, name_en) in NEW_DOCS.items():
        f = forms[n]
        log = []
        secs = normalize_numbers(parse_toc(f["lines"][1:]), log)  # 첫 줄은 문서 제목
        # 1장(과 2장 관련문서)은 기존 문서와 같은 구성·예시를 쓴다. 표준 목차의 2장이 관련문서가 아니면(STrP·SIR) 2장은 이 문서의 본문이고 1.2는 문서개요다.
        toc = {s["chapterNo"]: s["title"] for s in secs}
        short = not toc["2"].startswith("관련문서")
        assert toc["1.2"] == ("문서개요" if short else "체계개요"), (code, toc["1.2"])
        body = [s for s in secs if s["chapterNo"].split(".")[0] not in (("1",) if short else ("1", "2"))]
        last_no = body[-1]["chapterNo"] if body else "2"
        # 마지막 "참고사항/부록(필요시)" 장은 기존 문서처럼 용어/약어·기타 참고자료 절을 둔다
        tail_no = last_no.split(".")[0]
        assert body and body[-1]["title"].startswith("참고사항"), (code, body[-1:] if body else None)
        body = [s for s in body if s["chapterNo"] != tail_no]
        name_kr = re.sub(r"\s*\(.*", "", f["name"]).strip()
        chapters = ["개요"] + ([] if short else ["관련문서"]) + [s["title"] for s in body if "." not in s["chapterNo"]] + ["참고사항", "부록"]
        aim = [{"type": "text", "markdown": "본 %s{{PROJECT}}의 소프트웨어 형상항목(CSCI: Computer Software Configuration Item)에 대한 %s 등을 규정한 문서이다." % (name_kr + ("은 " if (ord(name_kr[-1]) - 0xAC00) % 28 else "는 "), ", ".join(chapters))}]
        if short:
            new_secs = copy.deepcopy(ch1_short)
            for s in new_secs:  # 복사한 설치계획서(SIP)의 문안을 이 문서의 이름·장 구성으로 바꾼다
                if s["title"] == "문서개요":
                    s["sample"] = [{"type": "text", "markdown": "본 문서는 {{PROJECT}}의 %s로서 [문서의 목적]을 기술함을 목적으로 하며, [보안등급] 등급으로 관리한다." % name_kr}]
                elif s["title"] == "문서목적":
                    s["sample"] = aim
        else:
            new_secs = copy.deepcopy(ch1) + copy.deepcopy(ch2)
            for s in new_secs:  # 복사한 개발계획서(SDP)의 문서목적을 이 문서의 이름·장 구성으로 바꾼다
                if s["title"] == "문서목적":
                    s["sample"] = aim
        for s in body:
            e = {"chapterNo": s["chapterNo"], "title": s["title"], "guidance": " ".join(s["notes"]) or None}
            new_secs.append(e)
        for t in copy.deepcopy(tail):
            t["chapterNo"] = tail_no + t["chapterNo"][1:]
            if t["title"] == "용어/약어 설명":  # 견본 표는 이 문서 자신의 약어로 바꾼다(복사한 SIP의 약어가 남지 않게)
                for b in t.get("sample", []):
                    if b.get("type") == "table":
                        b["rows"] = [[code, f"{name_kr}({name_en})"]]
            new_secs.append(t)
        entry = {"code": code, "sections": new_secs}
        if code in by_code:
            by_code[code].update(entry)
        else:
            data.append(entry)
            by_code[code] = entry
        summary.append((n, code, f["name"], f["stage"], len(new_secs), log))

    # ── 2) SDD 보강: 표준 목차에는 있고 템플릿에 없는 고정 절 ────────────
    have = {s["chapterNo"] for s in sdd}
    added = []

    def add_after(after_no, items):
        idx = next(i for i, s in enumerate(sdd) if s["chapterNo"] == after_no)
        # 같은 하위 트리의 끝으로 옮긴다
        j = idx + 1
        while j < len(sdd) and sdd[j]["chapterNo"].startswith(after_no + "."):
            j += 1
        for k, it in enumerate(items):
            sdd.insert(j + k, it)
            added.append(it["chapterNo"])

    idd_by = {s["chapterNo"]: s for s in idd}
    if "3.3.1" not in have:
        items = []
        for no, s in idd_by.items():
            if no == "3.1.1" or no.startswith("3.1.1."):
                c = copy.deepcopy(s)
                c["chapterNo"] = "3.3.1" + no[len("3.1.1"):]
                items.append(c)
        add_after("3.3", items)
    for k in ("1", "2", "3"):
        no = f"4.2.{k}"
        if no not in have and f"3.2.{k}" in idd_by:
            c = copy.deepcopy(idd_by[f"3.2.{k}"])
            c["chapterNo"] = no
            add_after("4.2" if k == "1" else f"4.2.{int(k) - 1}", [c])

    # 원본이 CRLF(줄바꿈 \r\n)이고 끝에 줄바꿈이 있다 — 그대로 보존해 diff가 바뀐 절만 보이게 한다
    with open(SECTIONS, "w", encoding="utf-8", newline="") as fh:
        fh.write(json.dumps(data, ensure_ascii=False, indent=2).replace("\n", "\r\n") + "\r\n")

    # ── 3) 대조 보고 ───────────────────────────────────────
    report += ["## 1. 기술문서 목록(별첨1-2 \"5. 기술문서 목록\") 대비", "",
               "| 서식 | 산출물 | 작성 단계 | 코드 | 절 수 | 상태 |", "|---|---|---|---|---|---|"]
    for n, (code, _en) in sorted({**{k: (v, "") for k, v in EXISTING.items()}, **NEW_DOCS}.items()):
        f = forms[n]
        state = "신규 추가" if n in NEW_DOCS else "기존(개별 서식에서 추출, 표준 목차와 대조 완료)"
        cnt = len(by_code[code]["sections"])
        report.append(f"| 서식-{n} | {f['name']} | {f['stage']} | {code} | {cnt} | {state} |")
    report += ["| 서식-10, 11 | (삭제) | - | - | - | 별첨1-2에서 삭제된 서식 |", ""]
    report += ["## 2. 새 문서 11종 처리 내용", "",
               "- 1장(개요)·2장(관련문서)은 SDP와 같은 구성·예시를 복사했다(표준 목차의 1.1 적용범위, 1.2 체계개요, 1.3 문서개요, 2.1 정부 문서, 2.2 비정부 문서와 번호·제목이 같다).",
               "- STrP·SIR은 표준 목차에 체계개요·관련문서가 없어(1.2가 문서개요) 1장은 SIP의 구성을 따르고 2장부터 표준 목차의 본문(STrP 2 소프트웨어 지원자원, SIR 2 설치 개요)이다.",
               "- 마지막 \"참고사항/부록(필요시)\" 장에는 기존 문서(SIP 등)처럼 용어/약어 설명·기타 참고자료 절을 두었다.",
               "- 표준 목차에서 번호 없이 붙은 설명(예: 4장 \"시험평가시 …\")은 해당 절의 작성 안내문(guidance)으로 옮겼다.",
               "- 개별 서식 파일이 없으므로 양식 예시(표·그림)는 없다. 절별 필수/선택 규칙은 기본값(필수)이며 사업관리부서 확인이 필요하다(`docs/rules/tailoring-rules.md`).", ""]
    for n, code, name, stage, cnt, log in summary:
        report.append(f"### {code} — {name} ({cnt}절)")
        report.append(f"- 작성 단계/기관: {stage}")
        if forms[n]["purpose"]:
            report.append(f"- 작성 목적: {forms[n]['purpose']}")
        for l in log:
            report.append(f"- 원본 보정: {l}")
        report.append("")
    report += ["## 3. 기존 11종 대조 결과", "",
               "- SDD: 표준 목차에 있는 고정 절 중 템플릿에 없던 `" + "`, `".join(added or SDD_ADDED) + "`를 IDD의 같은 절을 복사해 추가했다. 3.2.1·3.2.2·4.1.x는 CSC/CSU 자동 생성 절이다. 이미 만들어 둔 SDD 문서에는 자동으로 들어오지 않고 새로 만드는 문서부터 적용된다.",
               "- 이 외의 기존 문서는 개별 서식이 표준 목차보다 하위 절을 더 세분화했거나(예: SDP 1.2.1, SRS 1.2.x, DBDD 2.x), 반복 단위의 예시 인스턴스(SPS 2.1.1 HDEV-001, STD 7.1 등)가 표준 목차에만 있는 차이여서 고치지 않았다.",
               "- 제목 표기만 다른 절은 개별 서식의 표기를 따른다(예: SDP 5.8 \"체계(CSCI/HWCI) 통합 및 시험\", SIG 2 \"펌웨어 프로그램 지시사항\", 끝 장의 \"참고사항\" 표기).", ""]
    REPORT.write_text("\n".join(report), encoding="utf-8")
    print("새 문서:", ", ".join(f"{c}({n}절)" for _, c, _, _, n, _ in summary))
    print("SDD 추가:", added)


if __name__ == "__main__":
    sys.exit(main())
