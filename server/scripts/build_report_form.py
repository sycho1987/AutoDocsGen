#!/usr/bin/env python3
"""일반보고서(「보고서 작성 및 관리요령」 별지 제1호 평문 보고서) 서식을 규정 한글 파일에서 뽑는다.

  python3 -I server/scripts/build_report_form.py [규정 파일(.hwp 또는 .hwpx)] [--out 폴더]
  파일을 생략하면 reference/format/report/ 의 .hwpx·.hwp를 쓴다. .hwp는 rhwp(server/tools/)로 .hwpx로 바꿔 읽는다.

규정의 서식은 저장소에 올리지 않는다: 결과(server/report-form/)와 원본(reference/)은 .gitignore에 있다.
서식이 없는 서버에는 일반보고서 메뉴가 나오지 않는다. 읽는 쪽은 src/services/docExport/reportForm.ts.

서식의 작성 안내(빨간 글자), 견본 이름·서명 그림, 승급논문·비밀 보고서 부분은 빼고, 값이 들어갈 자리는 {{이름}}으로 바꾼다.
"""
import argparse
import glob
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = os.path.join(ROOT, "server", "report-form")
SRC = os.path.join(ROOT, "reference", "format", "report")


def fail(msg):
    sys.exit(f"서식을 뽑지 못했습니다: {msg}")


def to_hwpx(path, tmp):
    if path.lower().endswith(".hwpx"):
        return path
    tools = sorted(glob.glob(os.path.join(ROOT, "server", "tools", "rhwp-*", "rhwp", "rhwp")))
    if not tools:
        fail(".hwp를 읽으려면 rhwp가 필요합니다(server/scripts/install_rhwp.sh). 한글에서 .hwpx로 저장한 파일을 써도 됩니다.")
    out = os.path.join(tmp, "rule.hwpx")
    subprocess.run([tools[-1], "export-hwpx", os.path.abspath(path), out], check=True, stdout=subprocess.DEVNULL, timeout=180)
    return out


def top_paragraphs(xml):
    """구역의 맨 위 문단(표 안의 문단은 제외)을 차례대로. 줄 배치 정보는 한글이 다시 만들므로 뺀다."""
    body = xml[xml.index(">", xml.index("<hs:sec")) + 1 : xml.rindex("</hs:sec>")]
    out, depth, start = [], 0, 0
    for m in re.finditer(r"<hp:p [^>]*?(/?)>|</hp:p>", body):
        if m.group(0) == "</hp:p>":
            depth -= 1
            if depth == 0:
                out.append(re.sub(r"<hp:linesegarray>.*?</hp:linesegarray>", "", body[start : m.end()], flags=re.S))
        elif m.group(1) != "/":
            if depth == 0:
                start = m.start()
            depth += 1
    return out


def text_of(p):
    return "".join(re.findall(r"<hp:t>([^<]*)", p))


def find(paras, needle, start=0):
    key = needle.replace(" ", "")
    for i in range(start, len(paras)):
        if key in text_of(paras[i]).replace(" ", ""):
            return i
    fail(f"'{needle}' 문단이 없습니다(별지 제1호의 구성이 바뀐 것으로 보입니다).")


def sub1(xml, old, new):
    if old not in xml:
        fail(f"'{old}' 자리를 찾지 못했습니다.")
    return xml.replace(old, new, 1)


class Header:
    def __init__(self, xml):
        self.xml = xml
        self.next = {t: max(int(i) for i in re.findall(rf'<hh:{t} id="(\d+)"', xml)) + 1 for t in ("charPr", "paraPr", "borderFill")}
        self.extra = {t: [] for t in self.next}

    def get(self, tag, i):
        m = re.search(rf'<hh:{tag} id="{i}"[\s\S]*?</hh:{tag}>', self.xml)
        return m.group(0) if m else fail(f"{tag} {i}이 없습니다.")

    def add(self, tag, xml):
        i = self.next[tag]
        self.next[tag] += 1
        self.extra[tag].append(re.sub(r'id="\d+"', f'id="{i}"', xml, count=1))
        return i

    def char(self, base, height):
        return self.add("charPr", re.sub(r'height="\d+"', f'height="{height}"', self.get("charPr", base), count=1))

    @staticmethod
    def margin(xml, key, value):
        # 같은 값이 두 번 있다: HwpUnitChar 단위(그대로)와 옛 단위(두 배).
        vals = iter((value, value * 2))
        return re.sub(rf'(<hc:{key} value=")-?\d+', lambda m: m[1] + str(next(vals)), xml)

    def para(self, base, align=None, line=None, break_latin=False, plain=False, **margins):
        x = self.get("paraPr", base)
        if align:
            x = re.sub(r'horizontal="\w+"', f'horizontal="{align}"', x)
        if line:
            x = re.sub(r'(type="PERCENT" value=")\d+', rf"\g<1>{line}", x)
        if break_latin:
            x = x.replace('breakLatinWord="KEEP_WORD"', 'breakLatinWord="BREAK_WORD"')
        if plain:
            x = re.sub(r'<hh:heading type="\w+" idRef="\d+" level="\d+"', '<hh:heading type="NONE" idRef="0" level="0"', x)
        for k, v in margins.items():
            x = self.margin(x, k, v)
        return self.add("paraPr", x)

    def style(self, name):
        m = re.search(rf'<hh:style id="(\d+)" type="PARA" name="{re.escape(name)}"', self.xml)
        return int(m.group(1)) if m else fail(f"'{name}' 스타일이 없습니다.")

    def build(self, styles):
        h = self.xml
        for tag, group in (("charPr", "charProperties"), ("paraPr", "paraProperties"), ("borderFill", "borderFills")):
            h = h.replace(f"</hh:{group}>", "".join(self.extra[tag]) + f"</hh:{group}>")
            h = re.sub(rf'(<hh:{group} itemCnt=")(\d+)', lambda m, t=tag: m[1] + str(int(m[2]) + len(self.extra[t])), h)
        h = h.replace("</hh:styles>", "".join(styles) + "</hh:styles>")
        return re.sub(r'(<hh:styles itemCnt=")(\d+)', lambda m: m[1] + str(int(m[2]) + len(styles)), h)


def p(para, char, text="", style=0, page_break=0, lead=""):
    return (
        f'<hp:p id="0" paraPrIDRef="{para}" styleIDRef="{style}" pageBreak="{page_break}" columnBreak="0" merged="0">{lead}'
        f'<hp:run charPrIDRef="{char}"><hp:t>{text}</hp:t></hp:run></hp:p>'
    )


def heading_ref(paras, level, style_id):
    """서식의 견본에서 그 개요 스타일을 쓴 문단의 문단·글자 모양."""
    for x in paras:
        m = re.match(rf'<hp:p [^>]*paraPrIDRef="(\d+)" styleIDRef="{style_id}"[^>]*>', x)
        if m:
            c = re.search(r'<hp:run charPrIDRef="(\d+)"><hp:t>[^<]', x)
            if c:
                return int(m.group(1)), int(c.group(1))
    return fail(f"개요 {level}의 견본이 없습니다.")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("source", nargs="?")
    ap.add_argument("--out", default=OUT)
    args = ap.parse_args()
    source = args.source or next(iter(sorted(glob.glob(os.path.join(SRC, "*.hwpx"))) + sorted(glob.glob(os.path.join(SRC, "*.hwp")))), None)
    if not source:
        fail("규정 파일을 적거나 reference/format/report/에 두세요.")
    with tempfile.TemporaryDirectory() as tmp:
        zf = zipfile.ZipFile(to_hwpx(source, tmp))
        names = sorted((n for n in zf.namelist() if re.fullmatch(r"Contents/section\d+\.xml", n)), key=lambda n: int(re.findall(r"\d+", n)[0]))
        xmls = [zf.read(n).decode("utf8") for n in names]
        header = zf.read("Contents/header.xml").decode("utf8")
        hpf = zf.read("Contents/content.hpf").decode("utf8")
        bins = {m[0]: zf.read(m[1]) for m in re.findall(r'<opf:item id="(image\d+)" href="([^"]+)"', hpf)}
    at = next((i for i, x in enumerate(xmls) if re.search(r"별지\s*제1호", text_of(top_paragraphs(x)[0]))), None)
    if at is None or len(xmls) < at + 3:
        fail("별지 제1호 서식을 찾지 못했습니다.")
    cov, mid, body = (top_paragraphs(x) for x in xmls[at : at + 3])
    ns = re.search(r"<hs:sec ([^>]*)>", xmls[at]).group(1)
    h = Header(header)
    guide = set(re.findall(r'<hh:charPr id="(\d+)" height="\d+" textColor="#(?:FF0000|0000FF)"', header))
    clean = lambda x: re.sub(r'<hp:run charPrIDRef="(\d+)"><hp:t>[^<]*</hp:t></hp:run>', lambda m: "" if m[1] in guide else m[0], x)
    sec_pr = lambda x: re.search(r"<hp:secPr[\s\S]*?</hp:secPr>", x).group(0)
    col_pr = lambda x: (re.search(r"<hp:ctrl><hp:colPr[^>]*/></hp:ctrl>", x) or [""])[0]

    # 1) 표지, 작성 및 확인사항
    i_no, i_grade = find(cov, "ADDR-000-000000"), find(cov, "관리등급")
    i_title, i_date = find(cov, "최종 결과보고서"), find(cov, "2015. 3.")
    i_org = find(cov, "AGENCY FOR DEFENSE DEVELOPMENT")
    i_page2 = find(cov, "보고서 제목")
    lead = f'<hp:run charPrIDRef="28">{col_pr(cov[0])}{sec_pr(cov[0])}</hp:run>'
    grade = clean(cov[i_grade])
    grade = re.sub(r"관리등급 ‘[^’]*’", "관리등급 ‘ ’", grade)
    texts = re.findall(r"<hp:t>([^<]+)</hp:t>", grade)
    for t in texts[1:]:
        grade = sub1(grade, f"<hp:t>{t}</hp:t>", "<hp:t></hp:t>")
    title = cov[i_title]
    a, z = title.index("<hp:p ", 5), title.index("</hp:subList>")
    tp, tc = re.search(r'paraPrIDRef="(\d+)"', title[a:]).group(1), re.search(r'charPrIDRef="(\d+)"><hp:t>체계개발', title).group(1)
    sp, sc = re.findall(r'<hp:p [^>]*paraPrIDRef="(\d+)"', title[a:z])[-1], re.search(r'charPrIDRef="(\d+)"><hp:t>\(항법', title).group(1)
    title = title[:a] + p(tp, tc, "{{SYSTEM}}<hp:lineBreak/>{{DOC}}") + p(sp, sc) + p(sp, sc, "{{VERSION}}") + title[z:]
    title = re.sub(r'height="7[24]\d0"', 'height="13000"', title)
    logo_ref = re.search(r'binaryItemIDRef="(image\d+)"', cov[i_org]).group(1)
    empties = lambda para, char, n: p(para, char) * n
    lab = lambda k, v: p(41, 168, k).replace("</hp:run></hp:p>", f'</hp:run><hp:run charPrIDRef="165"><hp:t> {v}</hp:t></hp:run></hp:p>')
    sign = p(43, 19, "소속:                 직급:            성명:             (서명)")
    cover = (
        p(4, 28, lead=lead) + sub1(clean(cov[i_no]), "ADDR-000-000000", "ADDR-     -         ") + grade + "".join(cov[i_grade + 1 : i_title]) + title
        + cov[i_title + 1] + sub1(clean(cov[i_date]), "2015. 3.", "{{COVER_DATE}}") + empties(27, 28, 8)
        + cov[i_org].replace(f'binaryItemIDRef="{logo_ref}"', 'binaryItemIDRef="reportlogo"')
        + lab("보고서 제목:", "{{TITLE}}").replace('pageBreak="0"', 'pageBreak="1"', 1) + lab("보고서 번호:", "ADDR -      -            ") + lab("작성 년월일:", "{{DATE}}")
        + empties(41, 57, 4) + p(41, 168, "작성자:") + sign * 2 + empties(43, 57, 5) + p(41, 168, "확인자:") + sign * 2
    )
    if i_page2 <= i_org:
        fail("표지와 작성 및 확인사항의 순서가 예상과 다릅니다.")

    # 2) 주의, 차례
    head = clean(mid[0])
    num = re.search(r"<hp:t>(ADDR-[^<]*)</hp:t>", head).group(1)
    head = sub1(head, num, "ADDR-")
    sample = re.search(r"<hp:t>(\s*○○○[^<]*)</hp:t>", head).group(1)
    head = sub1(head, sample, "{{TITLE}}")
    i_note, i_toc = find(mid, "주 의"), find(mid, "제목 차례")
    i_tt, i_tf = find(mid, "표 차 례"), find(mid, "그림차례")
    front = head + "".join(mid[1 : i_note + 1]) + p(37, 40) + clean(mid[i_toc]) + "{{TOC_TITLE}}" + mid[i_tt] + "{{TOC_TABLE}}" + mid[i_tf].replace('pageBreak="0"', 'pageBreak="{{FIGURE_BREAK}}"', 1) + "{{TOC_FIGURE}}"

    # 3) 본문 첫 문단의 설정, 부록 구역, 참고문헌
    ctl = re.search(r"<hp:ctrl><hp:pageNum[\s\S]*?</hp:ctrl><hp:ctrl><hp:newNum[^>]*/></hp:ctrl>", body[0]).group(0)
    foot = next(re.search(r"<hp:ctrl><hp:footer[\s\S]*?</hp:footer></hp:ctrl>", x).group(0) for x in body[:5] if "<hp:footer" in x)
    body_lead = f'<hp:run charPrIDRef="40">{col_pr(body[0])}{sec_pr(body[0])}</hp:run><hp:run charPrIDRef="40">{ctl}{foot}</hp:run>'
    odd = sub1(sec_pr(body[0]), 'pageStartsOn="BOTH"', 'pageStartsOn="ODD"')  # 부록 표지는 홀수 쪽에서 시작한다
    i_ref, i_app = find(body, "참 고 문 헌"), find(body, "부                록")
    i_blank, i_bib = find(body, "이 면은 공백임"), find(body, "보고서 서지사항")
    fp, fc = re.search(r'paraPrIDRef="(\d+)"', body[i_ref]).group(1), re.search(r'charPrIDRef="(\d+)"', body[i_ref]).group(1)
    st = {k: h.style(k) for k in ("본문", "표 제목", "그림제목")}
    first_new = max(int(x) for x in re.findall(r'<hh:style id="(\d+)"', header)) + 1
    FRONT = first_new + 5
    styled = lambda x: re.sub(r'styleIDRef="\d+"', f'styleIDRef="{FRONT}"', x, count=1)
    appendix = (
        p(37, 92, lead=f'<hp:run charPrIDRef="40">{col_pr(body[0])}{odd}</hp:run>') + empties(37, 92, 7) + styled(body[i_app])
        + p(37, 82, page_break=1) + empties(37, 82, 7) + body[i_blank]
    )

    # 4) 서지사항(국문·영문). 사람이 정하는 값은 모두 빈칸으로 둔다.
    kr, en = body[i_bib], body[i_bib + 1]
    en = en[: en.index("</hp:tbl>", en.index('name="Abstract_EN"')) + len("</hp:tbl>")] + "</hp:run></hp:p>"  # 뒤에 붙은 별지 제2호(비밀 보고서)는 뺀다
    org_kr, org_en = "국방과학연구소", "Agency for Defense Development"
    kr = re.sub(r"<hp:t>\s*" + org_kr + "</hp:t>", "<hp:t>@ORG@</hp:t>", kr)
    en = re.sub(r"<hp:t>\s*" + org_en + "</hp:t>", "<hp:t>@ORG@</hp:t>", en)
    kr, en = (re.sub(r"<hp:t>ADDR[^<]*</hp:t>", "<hp:t>ADDR -      -       </hp:t>", x) for x in (kr, en))
    kr = sub1(kr, "○○○ 체계개발 최종 결과보고서", "{{TITLE}}")
    keep = lambda x, org: re.sub(r'(<hp:run charPrIDRef="\d+"><hp:t>)@ORG@', rf"\g<1> {org}", x)
    kr = keep(re.sub(r'(<hp:run charPrIDRef="(?:68|180|210|211|212|213)"><hp:t>)(?!@ORG@|ADDR)([^<]*)(</hp:t>)', lambda m: m[1] + m[3], kr), org_kr)
    en = keep(re.sub(r'(<hp:run charPrIDRef="(?:68|180|210|211|212|213)"><hp:t>)(?!@ORG@|ADDR)([^<]*)(</hp:t>)', lambda m: m[1] + m[3], en), org_en)
    biblio = kr + en

    # 5) 스타일: 제목은 다음 내용과 떨어지지 않게 하고 앞에 간격을 둔다.
    heads = []
    for lv in range(1, 8):
        sid = h.style(f"개요 {lv}")
        if lv == 1:
            # 개요 1의 견본은 번호 붙은 "본 론" 문단
            para, char = heading_ref([x for x in body if "본" in text_of(x)[:3] or "론" in text_of(x)[:8]], lv, sid)
        else:
            para, char = heading_ref(body, lv, sid)
        old = h.get("paraPr", para)
        if lv == 1:
            new = h.margin(old, "next", 1000)
        else:
            new = h.margin(old, "prev", 1000)
        h.xml = h.xml.replace(old, new.replace('keepWithNext="0"', 'keepWithNext="1"'))
        heads.append({"para": para, "style": sid, "char": char})
    body_para, body_char = 96, 131
    cap = lambda sid, fallback: next(((int(m[1]), int(m[2])) for x in body for m in [re.search(rf'paraPrIDRef="(\d+)" styleIDRef="{sid}"[^>]*><hp:run charPrIDRef="(\d+)"', x)] if m), fallback)
    table_cap, figure_cap = cap(st["표 제목"], (105, 147)), (111, 176)
    form = {
        "version": 1,
        "ns": ns,
        "textWidth": 45352,
        "char": {
            "body": body_char, "bold": 163, "cellHead": h.char(83, 1000), "cell": h.char(body_char, 1000),
            "cellHeadSmall": h.char(83, 800), "cellSmall": h.char(body_char, 800), "tableCaption": table_cap[1], "figureCaption": figure_cap[1], "toc": 68, "front": int(fc),
        },
        "para": {
            "body": body_para, "bodyLeft": h.para(body_para, "LEFT"),
            "list": [h.para(body_para, left=1000 * d + 800, intent=-800) for d in (1, 2, 3)],
            "listLeft": [h.para(body_para, "LEFT", left=1000 * d + 800, intent=-800) for d in (1, 2, 3)],
            "cellLeft": h.para(106, "LEFT", 130, True), "cellCenter": h.para(109, "CENTER", 130, True),
            "object": h.para(37, line=100, prev=300), "gap": h.para(106, line=100),
            "tableCaption": table_cap[0], "figureCaption": figure_cap[0], "front": int(fp),
            "appendixHeading": h.para(heads[1]["para"], plain=True), "toc": [69, 70, 49, 50, 51], "tocList": 53,
        },
        "style": {"body": st["본문"], "tableCaption": st["표 제목"], "figureCaption": st["그림제목"], "front": FRONT, "frontName": "참고문헌부록제목"},
        "headings": heads,
        "borders": [],
    }
    base = h.get("borderFill", 11)
    for k in range(16):  # 왼쪽 8 · 오른쪽 4 · 위 2 · 아래 1: 바깥선은 0.4mm, 안쪽은 0.12mm
        x = base
        for bit, side in ((8, "left"), (4, "right"), (2, "top"), (1, "bottom")):
            x = re.sub(rf'(<hh:{side}Border type="SOLID" width=")[^"]*', rf'\g<1>{"0.4 mm" if k & bit else "0.12 mm"}', x)
        form["borders"].append(h.add("borderFill", x))
    mk = lambda i, name, para, char: f'<hh:style id="{i}" type="PARA" name="{name}" engName="" paraPrIDRef="{para}" charPrIDRef="{char}" nextStyleIDRef="{i}" langID="1042" lockForm="0"/>'
    styles = [mk(first_new + i, f"차례 {i + 1}", para, 68) for i, para in enumerate(form["para"]["toc"])] + [mk(FRONT, form["style"]["frontName"], fp, fc)]

    parts = {"header.xml": h.build(styles), "cover.xml": cover, "front.xml": front, "body-lead.xml": body_lead, "appendix.xml": appendix, "biblio.xml": biblio}
    for name, x in parts.items():
        if name == "header.xml":
            continue
        left = [t for t in re.findall(r"<hp:t>([^<]*)", x) if re.search(r"○○|홍\s*길\s*동|임\s*꺽\s*정|김\s*치\s*국|S E C R E T|비밀보고서|승급|W10|T99|\(개요|급\)", t)]
        if left:
            fail(f"{name}에 견본 글이 남았습니다: {left[:3]}")
        other = set(re.findall(r'binaryItemIDRef="([^"]+)"', x)) - {"reportlogo"}
        if other:
            fail(f"{name}에 견본 그림이 남았습니다: {sorted(other)}")
    logo = bins[logo_ref]
    ext = "png"
    try:
        from PIL import Image

        buf = io.BytesIO()
        Image.open(io.BytesIO(logo)).convert("RGB").save(buf, "PNG")
        logo = buf.getvalue()
    except ImportError:  # Pillow가 없으면 원본 형식 그대로 넣는다(한글은 TIFF도 읽는다)
        ext = {b"\x89PNG": "png", b"II*\x00": "tif", b"MM\x00*": "tif", b"\xff\xd8\xff\xe0": "jpg"}.get(logo[:4]) or ("bmp" if logo[:2] == b"BM" else fail("로고 그림의 형식을 알 수 없습니다."))
    form["logo"] = f"logo.{ext}"
    os.makedirs(args.out, exist_ok=True)
    for old in glob.glob(os.path.join(args.out, "logo.*")):
        os.remove(old)
    for name, x in parts.items():
        with open(os.path.join(args.out, name), "w", encoding="utf8") as f:
            f.write(x)
    with open(os.path.join(args.out, form["logo"]), "wb") as f:
        f.write(logo)
    with open(os.path.join(args.out, "form.json"), "w", encoding="utf8") as f:
        json.dump(form, f, ensure_ascii=False, indent=2)
    print(f"{args.out}: " + ", ".join([*parts, form["logo"], "form.json"]))


if __name__ == "__main__":
    main()
