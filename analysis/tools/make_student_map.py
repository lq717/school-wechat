#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
生成「脱敏哈希 → 明文标识」对照表。

为什么需要
----------
分析数据里的学生标识是 HMAC 哈希（`S00022799F8B7`），
但队友库里的 `fitness.students.student_no` 存的是明文。

两边用的是**同一份老师给的表** —— 那列标着「学号」，实际装的是身份证号
（99.3% 是 18 位）。所以只要把原始表里的值按同一套规则再哈希一遍，
就能把两边对上。

用法
----
    python tools/make_student_map.py --raw-dir E:\\体测原始数据\\2026H1

输出
----
    data/export/student_map.json      {"S000...": "510824200511277011"}

⚠️ 这个文件含身份证号，**只用于一次性导入，不要提交、导完删掉**。

输出还会打印覆盖率：分析数据里的哈希有多少能在原始表里找到。
覆盖率不是 100% 说明原始数据不全（或盐不一致），需要排查。
"""

import argparse
import hashlib
import hmac
import io
import json
import os
import sys
from collections import Counter

BASE = (os.environ.get("FITNESS_BASE")
        or os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(BASE, "libs"))

SALT_FILE = os.path.join(BASE, "data", ".anon_salt")
ANALYSIS = os.path.join(BASE, "data", "analysis", "analysis.json")
DEFAULT_OUT = os.path.join(BASE, "data", "export", "student_map.json")

# 与 src/s0_anonymize.py 的 SID_KEYWORDS 一致
SID_KEYWORDS = ["学号", "student_id", "studentid", "学号/工号", "编号"]


def load_salt():
    if not os.path.exists(SALT_FILE):
        raise SystemExit("找不到脱敏盐：%s" % SALT_FILE)
    with io.open(SALT_FILE, "r", encoding="utf-8") as fp:
        return fp.read().strip().encode("utf-8")


def hash_id(salt, value):
    """与 s0_anonymize.hash_id 完全一致。"""
    s = str(value).strip()
    if not s or s.lower() == "nan":
        return ""
    h = hmac.new(salt, s.encode("utf-8"), hashlib.sha256).hexdigest()
    return "S" + h[:12].upper()


def find_sid_col(columns):
    for c in columns:
        cs = str(c).strip().lower().replace(" ", "").replace("_", "")
        for kw in SID_KEYWORDS:
            if kw.lower() in cs:
                return c
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw-dir", required=True,
                    help="原始表格目录（可以是批次目录的上级，会递归找 xls/xlsx）")
    ap.add_argument("--out", default=DEFAULT_OUT)
    args = ap.parse_args()

    import pandas as pd

    salt = load_salt()
    print("盐已加载（%d 字符）" % len(salt))

    # ---------- ① 扫原始表，收集所有标识 ----------
    files = []
    for dp, dns, fns in os.walk(args.raw_dir):
        for fn in fns:
            if fn.lower().endswith((".xls", ".xlsx", ".csv")):
                files.append(os.path.join(dp, fn))
    if not files:
        raise SystemExit("目录里没找到表格：%s" % args.raw_dir)
    print("找到表格 %d 个" % len(files))

    ids = Counter()
    for p in files:
        try:
            if p.lower().endswith(".csv"):
                df = pd.read_csv(p, dtype=str)
            else:
                engine = "xlrd" if p.lower().endswith(".xls") else "openpyxl"
                df = pd.read_excel(p, engine=engine)
            col = find_sid_col(df.columns)
            if not col:
                print("  - 跳过（没有学号列）: %s" % os.path.basename(p))
                continue
            for v in df[col].dropna().tolist():
                s = str(v).strip()
                if s and s.lower() != "nan":
                    ids[s] += 1
        except Exception as e:
            print("  ! 读不了 %s: %s" % (os.path.basename(p), e))

    print("去重后标识数: %d" % len(ids))

    # ---------- ② 哈希 ----------
    mapping = {}
    for raw in ids:
        mapping[hash_id(salt, raw)] = raw

    os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
    io.open(args.out, "w", encoding="utf-8", newline="\n").write(
        json.dumps(mapping, ensure_ascii=False, indent=0) + "\n")
    print()
    print("√ %s" % args.out)
    print("  %d 条" % len(mapping))

    # ---------- ③ 覆盖率校验 ----------
    if os.path.exists(ANALYSIS):
        doc = json.load(io.open(ANALYSIS, encoding="utf-8"))
        hashes = {s["学号"] for s in (doc.get("students") or [])}
        hit = hashes & set(mapping.keys())
        miss = hashes - set(mapping.keys())
        rate = len(hit) * 100.0 / max(1, len(hashes))
        print()
        print("覆盖率校验（拿 analysis.json 对）")
        print("  分析数据里的哈希: %d" % len(hashes))
        print("  能对上          : %d  (%.1f%%)" % (len(hit), rate))
        if miss:
            print("  对不上          : %d" % len(miss))
            print("  样例: %s" % list(miss)[:5])
            if rate < 99:
                print("  ⚠ 覆盖率偏低，检查：原始数据是否完整、盐是否被换过")
        else:
            print("  ✓ 全部对上")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
