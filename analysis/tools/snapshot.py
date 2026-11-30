# -*- coding: utf-8 -*-
r"""
回归基线：把当前各模块的关键输出抓成一份快照，改代码后对比。

用法：
  python tools\snapshot.py save before     # 改动前保存
  python tools\snapshot.py save after      # 改动后保存
  python tools\snapshot.py diff before after
"""
import os

# 项目根目录：优先读环境变量，否则从本文件位置推导
# （src/ 和 tools/ 都在项目根的一级子目录下，所以取两级 dirname）
BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))

import sys, os, json, hashlib

sys.path.insert(0, os.path.join(BASE, "libs"))
SNAPDIR = os.path.join(BASE, "tools", "snapshots")
import pandas as pd



def read_json(p):
    if not os.path.exists(p):
        return None
    with open(p, encoding="utf-8") as fp:
        return json.load(fp)


def json_safe(o):
    """把 numpy / pandas 的标量转成原生 Python 类型，方便 json.dump"""
    import numpy as np
    if isinstance(o, dict):
        return {str(k): json_safe(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [json_safe(v) for v in o]
    if isinstance(o, np.integer):
        return int(o)
    if isinstance(o, np.floating):
        return None if np.isnan(o) else float(o)
    if isinstance(o, np.bool_):
        return bool(o)
    return o


def build_snapshot():
    s = {}

    # ---- Agent1 清洗 ----
    long_csv = os.path.join(BASE, "data", "clean", "clean_long.csv")
    wide_csv = os.path.join(BASE, "data", "clean", "clean_wide.csv")
    if os.path.exists(long_csv):
        L = pd.read_csv(long_csv, encoding="utf-8-sig", dtype={"学号": str})
        s["agent1"] = {
            "long_rows": int(len(L)),
            "valid_rows": int(L["is_valid"].sum()) if "is_valid" in L.columns else None,
            "wide_students": None,
            "issues_by_kind": {},
        }
        if "_issues" in L.columns:
            cnt = {}
            for v in L["_issues"].fillna("").astype(str):
                for one in v.split("; "):
                    if one.strip():
                        k = one.split("(")[0]
                        cnt[k] = cnt.get(k, 0) + 1
            s["agent1"]["issues_by_kind"] = dict(sorted(cnt.items()))
        if os.path.exists(wide_csv):
            W = pd.read_csv(wide_csv, encoding="utf-8-sig", dtype={"学号": str})
            s["agent1"]["wide_rows"] = int(len(W))
            s["agent1"]["wide_students"] = int(W["学号"].nunique())
            s["agent1"]["wide_columns"] = list(W.columns)
            # 各项目非空人数
            proj = ["BMI","身高","体重","肺活量","50米跑","800米跑","1000米跑",
                    "坐位体前屈","立定跳远","引体向上","一分钟仰卧起坐"]
            s["agent1"]["nonnull_by_proj"] = {
                p: int(W[p].notna().sum()) for p in proj if p in W.columns
            }

    # ---- Agent2 分析 ----
    ana = read_json(os.path.join(BASE, "data", "analysis", "analysis.json"))
    if ana:
        s["agent2"] = {
            "students": ana["meta"]["students"],
            "level_distribution": ana["level_distribution"],
            "project_stats": {
                k: {"有效人数": v["有效人数"], "平均分": v["平均分"],
                    "不及格人数": v["不及格人数"]}
                for k, v in ana["project_stats"].items()
            },
            # 总分分布（判断整体是否偏移）
            "total_hist": {},
            # 前 20 个学生的总分+短板（逐人对比）
            "sample_students": [],
        }
        tot = [r["总分"] for r in ana["students"] if r["总分"] is not None]
        hist = {}
        for lo in range(0, 100, 10):
            hist["%d-%d" % (lo, lo + 10)] = sum(1 for x in tot if lo <= x < lo + 10)
        hist["100+"] = sum(1 for x in tot if x >= 100)
        s["agent2"]["total_hist"] = hist
        s["agent2"]["total_mean"] = round(sum(tot) / len(tot), 2) if tot else None
        s["agent2"]["total_median"] = round(sorted(tot)[len(tot)//2], 2) if tot else None
        # 固定取前 20 个（按学号排序，保证可比）
        std_sorted = sorted(ana["students"], key=lambda r: (r["学号"], r.get("测试日期","")))
        for r in std_sorted[:20]:
            s["agent2"]["sample_students"].append({
                "学号": r["学号"], "日期": r.get("测试日期",""),
                "总分": r["总分"], "等级": r["等级"],
                "短板": sorted(x["项目"] for x in r["短板"]),
                "明细得分": {k: v["score"] for k, v in sorted(r["明细"].items())},
            })

    # ---- Agent2b 趋势 ----
    tr = read_json(os.path.join(BASE, "data", "analysis", "trend.json"))
    if tr:
        s["agent2b"] = {
            "pairs": tr["meta"]["pairs"],
            "students": tr["meta"]["students"],
            "pairs_with_enough_gap": tr["meta"]["pairs_with_enough_gap"],
            "trend_distribution": tr["summary"]["trend_distribution"],
            "by_project": tr["summary"]["by_project"],
            "gap_days": tr["summary"]["gap_days"],
        }

    # ---- 待审核清单 ----
    rev_csv = os.path.join(BASE, "output", "待审核_记录明细.csv")
    if os.path.exists(rev_csv):
        R = pd.read_csv(rev_csv, encoding="utf-8-sig", dtype=str)
        s["review"] = {
            "rows": int(len(R)),
            "by_category": dict(R["类别"].value_counts()) if "类别" in R.columns else {},
            "collected": list(R.columns),
        }

    s["_files"] = {}
    for p in (long_csv, wide_csv,
              os.path.join(BASE, "data", "analysis", "analysis.json"),
              os.path.join(BASE, "data", "analysis", "trend.json"),
              rev_csv):
        if os.path.exists(p):
            s["_files"][os.path.basename(p)] = {
                "size": os.path.getsize(p),
            }
    return s


def cmd_save(name):
    os.makedirs(SNAPDIR, exist_ok=True)
    snap = build_snapshot()
    p = os.path.join(SNAPDIR, name + ".json")
    with open(p, "w", encoding="utf-8") as fp:
        json.dump(json_safe(snap), fp, ensure_ascii=False, indent=2)
    print("已保存基线: %s" % p)
    print("  学生数: %s" % snap.get("agent2", {}).get("students"))
    print("  等级分布: %s" % snap.get("agent2", {}).get("level_distribution"))
    print("  趋势组数: %s" % snap.get("agent2b", {}).get("pairs"))
    print("  待审核: %s" % snap.get("review", {}).get("rows"))


def cmd_diff(a, b):
    pa = os.path.join(SNAPDIR, a + ".json")
    pb = os.path.join(SNAPDIR, b + ".json")
    A = read_json(pa); B = read_json(pb)
    if not A or not B:
        print("缺少快照文件"); return

    def walk(x, y, path=""):
        diffs = []
        if type(x) != type(y):
            diffs.append((path, x, y)); return diffs
        if isinstance(x, dict):
            for k in sorted(set(x) | set(y)):
                if k not in x: diffs.append((path+"/"+k, "<缺失>", y[k]))
                elif k not in y: diffs.append((path+"/"+k, x[k], "<缺失>"))
                else: diffs += walk(x[k], y[k], path+"/"+k)
        elif isinstance(x, list):
            if x != y:
                diffs.append((path, x, y))
        else:
            if x != y:
                diffs.append((path, x, y))
        return diffs

    d = walk(A, B)
    if not d:
        print("√ 完全一致，没有任何变化")
        return
    print("共 %d 处差异：" % len(d))
    for path, x, y in d:
        xs, ys = str(x), str(y)
        if len(xs) > 120: xs = xs[:120] + "..."
        if len(ys) > 120: ys = ys[:120] + "..."
        print("  %s" % path)
        print("     %s -> %s" % (xs, ys))


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "save"
    if cmd == "save":
        cmd_save(sys.argv[2] if len(sys.argv) > 2 else "snap")
    elif cmd == "diff":
        cmd_diff(sys.argv[2], sys.argv[3])
    else:
        print("用法: python tools\\snapshot.py save <名字> | diff <a> <b>")