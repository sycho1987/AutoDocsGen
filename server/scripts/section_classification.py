#!/usr/bin/env python3
"""절 분류표 생성: format-sections.json(목차 템플릿) + section-rules.json(규칙) + 자동 생성 대상 → docs/rules/section-classification.csv(같은 폴더의 .md는 사람이 쓴 해설).
실행: python3 -I server/scripts/section_classification.py"""
import csv, json, re, sys, collections, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))  # python3 -I는 스크립트 폴더를 넣지 않는다
import seed_json
root = pathlib.Path(__file__).resolve().parents[2]
seed = root / "server/src/seed-data"
tpl = {d["code"]: d["sections"] for d in json.load(open(seed / "format-sections.json"))}
rules = {(r["doc"], r["chapterNo"]): r for r in json.load(open(seed / "section-rules.json"))["sections"]}
# 자동 생성 절(도식·표를 서버가 채움): generators.ts·tableDiagrams.ts·hardwareDiagrams.ts·structureDiagrams.ts·scheduleDiagrams.ts
AUTO_BLOCK = {("SDD","3.1"),("SDD","3"),("SPS","2"),("SCS","3.1"),("SCS","3.2"),("SCS","3.3"),("SDP","6"),
  ("IDD","3.1.1.1.1"),("IDD","3.1.1.1.2"),("IDD","3.1.1.2.1"),("IDD","3.1.1.2.2"),("SRS","2.3.1"),("STD","3.5.1"),("STD","5.1"),("STD","5.2")}
# 구성(CSC/CSU) 등록으로 하위 절이 만들어지는 절(unitSections.ts)
AUTO_CHILDREN = {("SDD","3.2"),("SDD","3.2.2"),("SDD","4.1")}
# 개별 서식이 없어 안내문·예시 없이 목차만 있는 문서: 하위 절만 있는 절을 "구분용"으로 단정할 근거가 없으므로 내용 제한(NO_CONTENT)을 걸지 않는다.
NEW_DOCS = {"SSRS","SSDD","ICD","SUM","SCOM","STrP","OTESP","OTESR","SIR","COM","CPM"}
DOCS = ["SDP","SRS","SDD","IDD","DBDD","STD","SIP","SIG","SVD","SPS","SCS",
  "SSRS","SSDD","ICD","SUM","SCOM","STrP","OTESP","OTESR","SIR","COM","CPM"]  # 뒤 11종: 별첨1-2 표준 목차(build_standard_toc.py)
def strs(o):
    if isinstance(o, str): yield o
    elif isinstance(o, list):
        for x in o: yield from strs(x)
    elif isinstance(o, dict):
        for k, v in o.items():
            if k != "type": yield from strs(v)
def has_placeholder(sec):  # 사용자가 채워야 하는 [자리표시자]가 있으면 표준 문안이 아니다
    return bool(re.search(r"\[[^\]\d]+\]", " ".join(strs(sec.get("sample") or []))))
HINT = re.compile(r"삭제|생략|필요시|필요한 경우|해당사항|없는 경우|경우에")
rows = []
for doc in DOCS:
    secs = tpl[doc]
    for i, s in enumerate(secs):
        no = s["chapterNo"]; g = (s.get("guidance") or "").strip(); has_sample = bool(s.get("sample"))
        has_child = i + 1 < len(secs) and secs[i+1]["chapterNo"].startswith(no + ".")
        r = rules.get((doc, no), {})
        if (doc, no) in AUTO_CHILDREN:
            cls, why = "하위 절 자동 생성", "CSC/CSU 등록에서 하위 절을 만든다"
        elif has_child and not g and not has_sample and doc in NEW_DOCS:
            cls, why = "필수(본문+하위 절)", "표준 목차만 있어 구분용인지 확인 필요(내용 제한 없음)"
        elif has_child and not g and not has_sample:
            cls, why = "구분용", "본문 없이 하위 절만 묶는다"
        elif r.get("level") == "OPTIONAL":
            cls, why = "선택", r.get("ruleNote") or "생략 가능"
        elif r.get("level") == "CONDITIONAL":
            cls, why = "조건부", r.get("ruleNote") or ""
        elif (doc, no) in AUTO_BLOCK:
            cls, why = "필수(도식·표 자동)", "서버가 구성·원천 표에서 도식을 만든다"
        elif has_child and (g or has_sample):
            cls, why = "필수(본문+하위 절)", "자체 본문이 있고 하위 절을 가진다"
        else:
            cls, why = "필수", ""
        flags = []
        if r.get("naAllowed"): flags.append("해당없음 허용")
        if r.get("contentFlexible"): flags.append("내용 유연")
        if cls == "필수" and HINT.search(g): flags.append("확인:안내문에 생략·조건 문구")
        # 내용 제한: 삽입 가능한 내용의 범위(양식에서 직접 확인한 것이 아니라 제목·안내문·자동 생성 여부로 추정한 후보)
        t = s["title"]
        lock = "NONE"
        if cls == "구분용":
            lim = "삽입 금지(하위 절만 묶음)"; lock = "NO_CONTENT"
        elif cls == "하위 절 자동 생성" or (doc, no) in AUTO_BLOCK:
            lim = "도구가 채움(직접 고치면 자동 갱신 중지)"
        elif re.search(r"^적용범위$|^문서목적$|보안 및 주의사항", t) and not has_placeholder(s):
            lim = "표준 문안(수정·추가·삭제 금지)"; lock = "FIXED"
        elif re.search(r"식별자|기능구분|디바이스 구분", t) and not has_placeholder(s) and no.startswith("1.") and no.count(".") >= 2:
            if r.get("contentFlexible"): lim = "고정 형식(첨삭만 허용)"; lock = "EDIT_ONLY"
            else: lim = "고정 형식(수정·추가·삭제 금지)"; lock = "FIXED"
        else:
            lim = "자유"
        rows.append(dict(doc=doc, no=no, title=s["title"], cls=cls, flags="; ".join(flags), why=why, lim=lim, lock=lock))
with open(root / "docs/rules/section-classification.csv", "w", newline="", encoding="utf-8-sig") as f:
    w = csv.writer(f); w.writerow(["문서","절","제목","분류","보조 표시","근거","내용 제한"])
    for r in rows: w.writerow([r["doc"], r["no"], r["title"], r["cls"], r["flags"], r["why"], r["lim"]])
locks = [dict(doc=r["doc"], chapterNo=r["no"], lock=r["lock"]) for r in rows if r["lock"] != "NONE"]
seed_json.write(seed / "section-locks.json", {"_comment": "절별 내용 제한(자동 생성: python3 -I server/scripts/section_classification.py). 시드(npm run seed)가 section_templates.content_lock에 넣는다. NO_CONTENT=구분용(내용 삽입 금지), FIXED=표준 문안·고정 형식(수정·추가·삭제 금지), EDIT_ONLY=기존 블록 첨삭만 허용.", "sections": locks})
cnt = collections.defaultdict(collections.Counter)
for r in rows: cnt[r["doc"]][r["cls"]] += 1
classes = ["필수","필수(본문+하위 절)","필수(도식·표 자동)","조건부","선택","구분용","하위 절 자동 생성"]
print("| 문서 | 합계 | " + " | ".join(classes) + " |")
print("|---|---|" + "---|" * len(classes))
for d in DOCS: print(f"| {d} | {sum(cnt[d].values())} | " + " | ".join(str(cnt[d][c]) for c in classes) + " |")
print("확인:", sum(1 for r in rows if "확인" in r["flags"]))
for r in rows:
    if "확인" in r["flags"]: print(r["doc"], r["no"], r["title"])

lc = collections.Counter(r["lim"] for r in rows); print(lc)
for r in rows:
    if r["lim"].startswith(("표준","고정")): print(r["doc"], r["no"], r["title"], "|", r["lim"])
