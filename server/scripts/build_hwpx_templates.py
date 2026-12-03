#!/usr/bin/env python3
"""국방 SW 기술문서 샘플(reference/format/<규정>/*.hwpx)에서 HWPX 내보내기용 템플릿을 뽑는다.

각 샘플의 "표지 → 경고 → (계약요구 자료목록) → 제·개정 이력서 → 목차" 앞부분과 본문 첫 쪽의 쪽 설정·머리말·꼬리말·쪽번호를
그대로 떼어 server/assets/hwpx/<문서코드>/ 에 저장한다. 서버(services/docExport/hwpxTemplate.ts)는 이 조각의 자리표시자
(AAA체계, YYYY.MM.DD 등)만 프로젝트 값으로 바꾸고 본문은 샘플의 스타일(header.xml)로 새로 만든다.

  python3 -I server/scripts/build_hwpx_templates.py            # reference/format/2024-6, 2022-6 의 샘플에서 다시 만든다
적용 규정(매뉴얼 판)마다 서식이 다르다: 2024-6호는 assets/hwpx/<문서코드>/, 2022-6호는 assets/hwpx/2022/<문서코드>/
(2022-6호는 시험 문서가 STP·STD(절차서)·STR 3종이다. services/manualVersions.ts).
결과물(assets/hwpx)은 저장소에 포함되므로 reference/format/ 없이도 서버가 동작한다.
"""
import glob
import json
import os
import re
import shutil
import sys
import unicodedata
import zipfile

from lxml import etree

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = os.path.join(ROOT, "server", "assets", "hwpx")
NS = {
    "hp": "http://www.hancom.co.kr/hwpml/2011/paragraph",
    "hs": "http://www.hancom.co.kr/hwpml/2011/section",
    "hc": "http://www.hancom.co.kr/hwpml/2011/core",
}
HP = "{%s}" % NS["hp"]

# 별첨1-2(기술문서 작성서식)의 "7. 기술문서 작성서식 예"(표지·경고·이력서·목차 견본)는 문서 종류마다 별도 서식 파일이 없는
# 문서(체계요구사항명세서 등)가 공통으로 쓰는 앞부분이다. assets/hwpx/COMMON 으로 뽑고, 서버가 문서 이름만 바꿔 쓴다.
COMMON = {"no": "1-2", "code": "COMMON", "sample_code": "SDD", "name_kr": "소프트웨어설계기술서"}

# 규정 → (원본 폴더, 출력 하위 폴더, 별첨 번호 → 문서 코드)
VERSIONS = [
    ("2024-6", "", {"1-3": "SDP", "1-4": "SRS", "1-5": "SDD", "1-6": "IDD", "1-7": "DBDD", "1-8": "STD", "1-11": "SIP", "1-12": "SIG", "1-13": "SVD", "1-14": "SPS", "1-16": "SCS"}),
    ("2022-6", "2022", {"1-3": "SDP", "1-4": "SRS", "1-5": "SDD", "1-6": "IDD", "1-7": "DBDD", "1-8": "STP", "1-9": "STD", "1-10": "STR", "1-11": "SIP", "1-12": "SIG", "1-13": "SVD", "1-14": "SPS"}),
]
CODES = "SDP|SRS|SDD|IDD|DBDD|STP|STD|STR|SIP|SIG|FIG|SVD|SPS|SCS"  # 2022 SIG 견본의 문서번호는 89050000FIG


def text_of(p):
    """문단의 본문 글자(머리말·꼬리말 안의 글자는 제외)."""
    out = []
    for t in p.iter(HP + "t"):
        anc = [a.tag for a in t.iterancestors()]
        if HP + "header" in anc or HP + "footer" in anc:
            continue
        out.append("".join(t.itertext()))
    return "".join(out).strip()


def has(p, tag):
    return next(p.iter(HP + tag), None) is not None


def strip_lineseg(root):
    for e in list(root.iter(HP + "linesegarray")):
        e.getparent().remove(e)


def level_of(text):
    m = re.match(r"^(\d+(?:\.\d+)*)\.?\s", text)
    if m:
        return m.group(1).count(".") + 1
    return 1  # 부록 "A 부록" 등


def build(no, code, path, common=False, sub=""):
    z = zipfile.ZipFile(path)
    secs = sorted([n for n in z.namelist() if re.match(r"Contents/section\d+\.xml$", n)], key=lambda n: int(re.findall(r"\d+", n)[0]))
    roots = [etree.fromstring(z.read(n)) for n in secs]
    flat = []  # (섹션번호, 섹션 안 순번, 문단)
    for si, r in enumerate(roots):
        for pi, p in enumerate([c for c in r if c.tag == HP + "p"]):
            flat.append((si, pi, p))
    texts = [text_of(p) for _, _, p in flat]

    def section_start(i):
        """i번째 문단이 속한 섹션에서, i 앞에 글자·표 없이 쪽 설정만 있는 문단들이 있으면 그 섹션 시작 번호."""
        s = i
        while s > 0 and flat[s - 1][0] == flat[i][0]:
            s -= 1
        if all(not texts[k] and not has(flat[k][2], "tbl") for k in range(s, i)):
            return s
        return i

    cover = next(i for i, t in enumerate(texts) if re.search(r"문서번호\s*:\s*(AAA|\d{8})\s*(%s)\b" % CODES, t))
    toc_title = next(i for i in range(cover, len(texts)) if re.match(r"^목\s*차$", texts[i]))
    # 공통 견본(별첨1-2)은 목차 뒤에 본문이 없고 표·그림 목차 견본으로 끝난다.
    # 표·그림 목차가 있으면 본문은 그 뒤에서 찾는다(2022 STR 견본은 목차 항목에 쪽번호가 없어 "1. 개요" 항목이 본문 제목처럼 보인다).
    all_lists = [i for i in range(toc_title + 1, len(texts)) if re.match(r"^(표|그림)\s*목\s*차$", texts[i])]
    is_body = lambda i: re.match(r"^1\s*\.?\s*개\s*요$", texts[i])
    first_body = next((i for i in range(toc_title + 1, len(texts)) if is_body(i)), None)
    after_lists = next((i for i in range((all_lists[-1] if all_lists else toc_title) + 1, len(texts)) if is_body(i)), None)
    body = len(texts) - 1 if common else (after_lists if all_lists and after_lists is not None and first_body < all_lists[0] else first_body)
    lists = [i for i in range(toc_title + 1, body) if re.match(r"^(표|그림)\s*목\s*차$", texts[i])]
    front_start = section_start(cover)
    front_end = section_start(lists[0]) if lists else section_start(body)
    # 본문이 새 섹션으로 시작하면 front_end == section_start(body), 목록 문단이 있으면 그 앞에서 끊는다.

    # 목차 항목 견본(수준별 첫 항목)
    entries = {}
    for i in range(toc_title + 1, front_end):
        t = texts[i]
        if not t or re.match(r"^…", t):
            continue
        entries.setdefault(level_of(t), flat[i][2])
    if not entries:
        raise SystemExit(f"{no}: 목차 견본 없음")

    # 첫 문단이 섹션 시작이 아니면(표지가 섹션 중간) 그 섹션의 쪽 설정(secPr, 쪽번호)을 앞에 붙인다.
    first_sec_root = roots[flat[front_start][0]]
    lead_p = next(c for c in first_sec_root if c.tag == HP + "p")
    prefix = []
    if not has(flat[front_start][2], "secPr"):
        prefix = [e for e in lead_p.iter(HP + "secPr")]
        prefix += [c for c in lead_p.iter(HP + "ctrl") if next(c.iter(HP + "pageNum"), None) is not None]

    # 본문 첫 쪽의 쪽 설정·머리말·꼬리말·쪽번호: 본문이 섹션 시작이면 그 섹션 첫 문단들, 아니면 그 섹션 시작 secPr + 목차 뒤~본문 앞 문단의 컨트롤
    body_start_sec = section_start(body)
    lo = body_start_sec if body_start_sec < body else front_end
    sec_lead = next(c for c in roots[flat[body][0]] if c.tag == HP + "p")
    lead_ctrls = [e for e in sec_lead.iter(HP + "secPr")]
    first_in_section = next(k for k in range(len(flat)) if flat[k][0] == flat[body][0])
    for k in range(max(lo, first_in_section), body + 1):
        for c in flat[k][2].iter(HP + "ctrl"):
            if c.getparent().tag == HP + "run":
                lead_ctrls.append(c)

    if common:
        # 본문이 없으므로, 표지 쪽에 정의된 쪽 설정·머리말·꼬리말·쪽번호를 본문 첫 쪽의 것으로 쓴다.
        sec_first = next(c for c in roots[flat[cover][0]] if c.tag == HP + "p")
        lead_ctrls = [e for e in sec_first.iter(HP + "secPr")]
        for k in range(front_start, toc_title):
            for c in flat[k][2].iter(HP + "ctrl"):
                if c.getparent().tag == HP + "run" and any(next(c.iter(HP + n), None) is not None for n in ("header", "footer", "pageNum")):
                    lead_ctrls.append(c)

    # 같은 종류의 컨트롤(머리말·꼬리말·쪽번호)이 겹치면 뒤의 것 하나만 남긴다(뒤의 것이 앞의 것을 대신한다).
    def kind(e):
        if e.tag == HP + "secPr":
            return "secPr"
        for name in ("header", "footer", "pageNum"):
            if next(e.iter(HP + name), None) is not None:
                return name
        return None
    keep = {}
    for i, e in enumerate(lead_ctrls):
        k = kind(e)
        keep[k if k else i] = e
    lead_ctrls = list(keep.values())

    outdir = os.path.join(OUT, sub, code)
    shutil.rmtree(outdir, ignore_errors=True)
    os.makedirs(os.path.join(outdir, "bin"))

    nsdecl = " ".join(f'xmlns:{k}="{v}"' for k, v in roots[0].nsmap.items())
    # front.xml
    front = etree.Element("{%s}sec" % NS["hs"], nsmap=roots[0].nsmap)
    import copy
    for i in range(front_start, front_end):
        if toc_title < i < front_end and i != toc_title:
            continue
        front.append(copy.deepcopy(flat[i][2]))
        if i == toc_title:
            front.append(etree.Comment("TOC"))
    first = front[0]
    if prefix:
        run = etree.Element(HP + "run", charPrIDRef="0")
        for e in prefix:
            run.append(copy.deepcopy(e) if e.tag != HP + "ctrl" else copy.deepcopy(e))
        first.insert(0, run)
    first.set("pageBreak", "0")
    strip_lineseg(front)

    lead = etree.Element("lead", nsmap=roots[0].nsmap)
    for e in lead_ctrls:
        lead.append(copy.deepcopy(e))
    strip_lineseg(lead)

    toc = etree.Element("toc", nsmap=roots[0].nsmap)
    for lv in sorted(entries):
        holder = etree.SubElement(toc, "level", n=str(lv))
        holder.append(copy.deepcopy(entries[lv]))
    strip_lineseg(toc)

    def write(name, el):
        with open(os.path.join(outdir, name), "wb") as f:
            f.write(etree.tostring(el, encoding="UTF-8", xml_declaration=True, standalone=True))

    write("front.xml", front)
    write("lead.xml", lead)
    write("toc.xml", toc)
    with open(os.path.join(outdir, "header.xml"), "wb") as f:
        f.write(z.read("Contents/header.xml"))

    # 쓰인 이미지
    xml_all = b"".join(etree.tostring(e) for e in (front, lead))
    ids = set(re.findall(rb'binaryItemIDRef="([^"]+)"', xml_all))
    hpf = z.read("Contents/content.hpf").decode("utf8")
    bins = []
    for bid in sorted(ids):
        bid = bid.decode()
        m = re.search(r'<opf:item id="%s" href="([^"]+)" media-type="([^"]+)"' % re.escape(bid), hpf)
        if not m:
            continue
        data = z.read(m.group(1))
        fname = os.path.basename(m.group(1))
        with open(os.path.join(outdir, "bin", fname), "wb") as f:
            f.write(data)
        bins.append({"id": bid, "file": fname, "mime": m.group(2)})
    with open(os.path.join(outdir, "meta.json"), "w", encoding="utf8") as f:
        json.dump({"source": f"별첨{no}", "bins": bins, "tocLevels": sorted(entries), "leadCtrls": len(lead_ctrls), "paragraphs": front_end - front_start}, f, ensure_ascii=False, indent=1)
    print(f"{sub or '2024'} {code}: front {front_start}-{front_end} body@{body} lead ctrls {len(lead_ctrls)} toc levels {sorted(entries)} bins {[b['file'] for b in bins]}")


def main():
    for folder, sub, files in VERSIONS:
        for path in sorted(glob.glob(os.path.join(ROOT, "reference", "format", folder, "*.hwpx"))):
            name = unicodedata.normalize("NFC", os.path.basename(path))
            m = re.search(r"별첨(1-\d+)\.", name)
            if not m:
                continue
            if m.group(1) in files:
                build(m.group(1), files[m.group(1)], path, sub=sub)
            elif m.group(1) == COMMON["no"]:
                build(COMMON["no"], COMMON["code"], path, common=True, sub=sub)


if __name__ == "__main__":
    sys.exit(main())
