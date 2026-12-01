#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
把 personal.json 转成可以直接 \\copy 进数据库的 CSV。

配合 docs/后端接入补丁.md 使用。

输出格式
--------
    student_no,test_date,payload
    S00022799F8B7,2026-05-30,"{""分析"":{...},""建议"":{...}}"

导入
----
    psql "$DATABASE_URL" -c "\\copy fitness.analysis_personal(student_no,test_date,payload) FROM 'personal.csv' WITH (FORMAT csv, HEADER true)"

关于学号
--------
分析数据里的学生标识是 **HMAC 哈希**（原始 Excel 的「学号」列其实是身份证号）。
如果你们库里的 student_no 是别的格式，需要用 `--student-map` 传一份对照表：

    student-map.json:
      { "S00022799F8B7": "510824200511277011" }

对照表怎么来：拿原始 Excel 加同一份盐重算一遍即可（联系我们那边生成）。
**对照表里有身份证号，只用于一次性导入，导完请删掉。**
"""

import argparse
import csv
import io
import json
import os

BASE = (os.environ.get("FITNESS_BASE")
        or os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PERSONAL = os.path.join(BASE, "data", "export", "personal.json")
OUT = os.path.join(BASE, "data", "export", "personal.csv")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--personal", default=PERSONAL)
    ap.add_argument("--out", default=OUT)
    ap.add_argument("--student-map", default=None,
                    help="哈希 → 明文 学号 的 JSON 对照表（可选）")
    args = ap.parse_args()

    doc = json.load(io.open(args.personal, encoding="utf-8"))
    records = doc["records"]

    mapping = {}
    if args.student_map:
        mapping = json.load(io.open(args.student_map, encoding="utf-8"))
        print("已加载学号对照表: %d 条" % len(mapping))

    os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
    written = 0
    unmapped = 0
    with io.open(args.out, "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["student_no", "test_date", "payload"])
        for key, val in records.items():
            hashed, date = key.split("|", 1)
            student_no = mapping.get(hashed, hashed)
            if args.student_map and hashed not in mapping:
                unmapped += 1
            w.writerow([
                student_no,
                date,
                json.dumps(val, ensure_ascii=False, separators=(",", ":")),
            ])
            written += 1

    size = os.path.getsize(args.out)
    print()
    print("√ %s" % args.out)
    print("  %d 行 · %.1f MB" % (written, size / 1024 / 1024))
    if unmapped:
        print("  ⚠ %d 条没在对照表里，沿用了哈希" % unmapped)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
