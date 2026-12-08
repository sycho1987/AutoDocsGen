# 설치판 아이콘(AutoDocsGen.ico)을 국방과학연구소 엠블럼(web/public/favicon.png)으로 만든다.
# 엠블럼의 안쪽은 투명이라 어두운 바탕화면·작업 표시줄에서 비어 보이므로, 노란 테두리 밑에 흰 원을 깔아 공식 엠블럼처럼 보이게 한다.
# 사용: python3 -I packaging/windows/make_icon.py   (Pillow 필요, 결과는 packaging/windows/assets/AutoDocsGen.ico)
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "web" / "public" / "favicon.png"
OUT = ROOT / "packaging" / "windows" / "assets" / "AutoDocsGen.ico"
SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256]

emblem = Image.open(SRC).convert("RGBA")
w, h = emblem.size
side = max(w, h)
canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
cx, cy = side / 2, side / 2
r = side / 2 * 0.95  # 노란 테두리(바깥 반지름의 약 90~100%) 밑까지만 흰색
ImageDraw.Draw(canvas).ellipse((cx - r, cy - r, cx + r, cy + r), fill=(255, 255, 255, 255))
canvas.alpha_composite(emblem, ((side - w) // 2, (side - h) // 2))
base = canvas.resize((256, 256), Image.LANCZOS)
OUT.parent.mkdir(parents=True, exist_ok=True)
base.save(OUT, format="ICO", sizes=[(s, s) for s in SIZES])
print(f"wrote {OUT}")
