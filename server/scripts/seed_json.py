#!/usr/bin/env python3
"""시드 자료(server/src/seed-data/*.json)를 쓰는 공통 방식: 짧은 묶음과 글자만 든 배열(표의 행)은 한 줄로, 나머지는 한 칸 들여 쓴다.
사람이 고치는 section-rules.json을 같은 모양으로 맞추려면: python3 -I server/scripts/seed_json.py server/src/seed-data/section-rules.json"""
import json
import sys
from pathlib import Path

WIDTH = 120


def dumps(value, depth=0):
    line = json.dumps(value, ensure_ascii=False)
    if not isinstance(value, (dict, list)) or len(line) <= WIDTH:
        return line
    if isinstance(value, list) and not any(isinstance(v, (dict, list)) for v in value):
        return line
    pad = " " * (depth + 1)
    if isinstance(value, dict):
        items = [f"{pad}{json.dumps(k, ensure_ascii=False)}: {dumps(v, depth + 1)}" for k, v in value.items()]
    else:
        items = [pad + dumps(v, depth + 1) for v in value]
    opening, closing = "{}" if isinstance(value, dict) else "[]"
    return opening + "\n" + ",\n".join(items) + "\n" + " " * depth + closing


def write(path, value):
    Path(path).write_text(dumps(value) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    for name in sys.argv[1:]:
        write(name, json.loads(Path(name).read_text(encoding="utf-8")))
