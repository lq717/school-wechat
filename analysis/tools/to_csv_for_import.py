#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""导出 report_id,payload CSV（含表头），只接受主系统报告关联。"""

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
    args = ap.parse_args()

    with io.open(args.personal, encoding="utf-8") as fp:
        doc = json.load(fp)
    records = doc["records"]

    # 必须从主系统导入，离线 Excel 的学号/日期不足以确定唯一报告。
    for val in records.values():
        if not val.get("reportId") or val.get("sourceVersion") is None:
            raise ValueError("缺少 reportId/sourceVersion，请先运行 import_school.py，不能按日期猜测批次")
    os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
    written = 0
    with io.open(args.out, "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["report_id", "payload"])
        for val in records.values():
            w.writerow([val["reportId"], json.dumps(val, ensure_ascii=False, separators=(",", ":"))])
            written += 1

    size = os.path.getsize(args.out)
    print()
    print("√ %s" % args.out)
    print("  %d 行 · %.1f MB" % (written, size / 1024 / 1024))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
