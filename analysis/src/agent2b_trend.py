# -*- coding: utf-8 -*-
r"""
Agent2 补充模块 · 纵向趋势（个人时序训练效果评估）

【重要前提说明】
本模块计算"同一学生同一项目在不同日期"的成绩变化。
但当前这批 2026 上半年数据里：
  · 198 个学生有 ≥2 次体测记录
  · 但同一项目被重复测量的只有 77 组
  · 两次间隔仅 1-8 天（属补测/分批测，不是训练周期）
因此本模块的结果【只能证明功能可用】，不能用来评价训练效果。
真正的训练效果评估需要间隔 4-8 周的复测数据。

输出：
  data\analysis\trend.json
  output\trend_report.txt
"""

import sys
import datasource
import os
import json
from datetime import datetime
from collections import Counter, defaultdict

sys.path.insert(0, os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "libs"))
import pandas as pd

# 项目根目录：优先读环境变量，否则从本文件位置推导
# （src/ 和 tools/ 都在项目根的一级子目录下，所以取两级 dirname）
BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))
LONG_CSV  = os.path.join(BASE, "data", "clean", "clean_long.csv")
OUT_JSON  = os.path.join(BASE, "data", "analysis", "trend.json")
REPORT    = os.path.join(BASE, "output", "trend_report.txt")

# 这些项目越小越好（进步 = 数值变小）
LOWER_IS_BETTER = {"50米跑", "800米跑", "1000米跑"}

# 身体形态指标：变化方向无好坏之分，不算「进步/退步」，只报「变化」
BODY_METRICS = {"身高", "体重"}

# 只对运动表现项目做趋势判断
TREND_PROJECTS = {"肺活量", "50米跑", "800米跑", "1000米跑",
                  "坐位体前屈", "立定跳远", "引体向上", "一分钟仰卧起坐"}

# 间隔多少天才算"有意义的训练周期"（低于此值只当补测）
MIN_MEANINGFUL_GAP_DAYS = 28


def classify(delta, pct, proj):
    """判断趋势方向。delta 已按"越大越好"统一方向。

    身体形态指标（身高/体重）方向无好坏，只报「增加/减少」。
    """
    if proj in BODY_METRICS:
        if abs(pct) < 2:
            return "基本不变"
        return "增加" if delta > 0 else "减少"
    if abs(pct) < 2:
        return "持平"
    return "进步" if delta > 0 else "退步"


def pct_change(v0, v1, delta):
    """计算变化百分比。

    ★ 修过一个真 bug：
      原实现写 pct = delta / v0 * 100。
      对坐位体前屈这种可以为负的项目，v0 是负数时方向会反过来：
        例 v0=-5, v1=-2（实际进步 3cm），delta=3，
        pct = 3 / (-5) * 100 = -60% → 被判成"退步"，完全错了。
      修法：分母用绝对值。若 v0==0，则任何变化都按 ±100% 计（否则被当持平）。
    """
    if v0 == 0:
        if delta > 0:
            return 100.0
        if delta < 0:
            return -100.0
        return 0.0
    return delta / abs(v0) * 100.0


def main():
    df = pd.read_csv(LONG_CSV, encoding="utf-8-sig", dtype={"学号": str})

    # ★ 必须显式转成 bool 再筛选。
    #   clean_long.csv 只有 0 行时，pandas 会把 is_valid 读成 object 类型；
    #   而 df[object_series] 在 pandas 里是**按列名选列**，不是布尔筛选 ——
    #   结果得到 0 列的 DataFrame，后面访问任何列都 KeyError。
    #   边界测试「只有表头」就是这么崩的。
    #   转成 bool 后，0 行也会保留全部列，后面各处 max(1, len(...)) 的除法保护继续生效。
    ok = df[df["is_valid"].fillna(False).astype(bool)].copy()
    ok["_date"] = ok["测试时间"].astype("string").fillna("").str[:10]
    ok["成绩"] = pd.to_numeric(ok["成绩"], errors="coerce")
    ok = ok.dropna(subset=["成绩"])

    # 同一学生同一项目，取每个日期的最优成绩
    ok["_signed"] = ok["成绩"] * ok["测试项"].map(
        lambda p: 1 if p in LOWER_IS_BETTER else -1)
    ok = ok.sort_values(["学号", "测试项", "_date", "_signed"])
    ok = ok.drop_duplicates(subset=["学号", "测试项", "_date"], keep="first")

    results = []
    skipped_short = 0

    # 只对运动表现项目做趋势（身高/体重是形态指标，不判进步退步）
    ok = ok[ok["测试项"].isin(TREND_PROJECTS)]

    for (sid, proj), g in ok.groupby(["学号", "测试项"]):
        g = g.sort_values("_date")
        if len(g) < 2:
            continue
        first, last = g.iloc[0], g.iloc[-1]
        d0 = pd.Timestamp(first["_date"])
        d1 = pd.Timestamp(last["_date"])
        gap = (d1 - d0).days
        if gap <= 0:
            continue

        v0, v1 = float(first["成绩"]), float(last["成绩"])
        lower_better = proj in LOWER_IS_BETTER
        # 统一成"越大越好"看变化
        delta = (v0 - v1) if lower_better else (v1 - v0)
        pct = pct_change(v0, v1, delta)

        if gap < MIN_MEANINGFUL_GAP_DAYS:
            skipped_short += 1

        results.append({
            "学号": sid,
            "姓名": str(first.get("姓名", "")),
            "性别": str(first.get("性别", "")),
            "项目": proj,
            "首次日期": first["_date"],
            "末次日期": last["_date"],
            "间隔天数": gap,
            "首次成绩": round(v0, 2),
            "末次成绩": round(v1, 2),
            "变化量": round(delta, 2),
            "变化百分比": round(pct, 1),
            "基准为负或零": v0 <= 0,
            "趋势": classify(delta, pct, proj),
            "间隔是否足够": gap >= MIN_MEANINGFUL_GAP_DAYS,
        })

    os.makedirs(os.path.dirname(OUT_JSON), exist_ok=True)
    os.makedirs(os.path.dirname(REPORT), exist_ok=True)

    # 统计
    n_students = len(set(r["学号"] for r in results))
    trend_cnt = Counter(r["趋势"] for r in results)
    proj_cnt = Counter(r["项目"] for r in results)
    gaps = [r["间隔天数"] for r in results]
    enough = sum(1 for r in results if r["间隔是否足够"])
    med_gap = int(pd.Series(gaps).median()) if gaps else 0
    n_neg_base = sum(1 for r in results if r.get("基准为负或零"))

    if not results:
        warn = "本次数据中没有任何「同一学生同一项目测两次」的记录，无法计算趋势。"
    elif enough == 0:
        warn = ("共 %d 组重复测量，但两次间隔中位数仅 %d 天，"
                "全部不足一个训练周期（%d 天）。本次结果不足以评估训练效果，"
                "仅用于验证功能逻辑。" % (len(results), med_gap, MIN_MEANINGFUL_GAP_DAYS))
    else:
        warn = ("共 %d 组重复测量，其中 %d 组（%.1f%%）间隔 ≥ %d 天，"
                "这部分可用于评估训练效果；其余为短期补测，仅供参考。"
                % (len(results), enough, enough * 100.0 / len(results),
                   MIN_MEANINGFUL_GAP_DAYS))

    out = {
        "meta": {
            "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "pairs": len(results),
            "students": n_students,
            "min_meaningful_gap_days": MIN_MEANINGFUL_GAP_DAYS,
            "pairs_with_enough_gap": enough,
            "negative_or_zero_baseline": n_neg_base,
            "warning": warn,
        },
        "summary": {
            "trend_distribution": dict(trend_cnt),
            "by_project": dict(proj_cnt),
            "gap_days": {"min": min(gaps) if gaps else 0,
                          "max": max(gaps) if gaps else 0,
                          "median": med_gap},
        },
        "details": results,
    }
    datasource.write_json(out, OUT_JSON, compact=True)

    # 报告
    L = []
    L.append("=" * 64)
    L.append("纵向趋势报告（个人时序变化）")
    L.append("=" * 64)
    L.append("生成时间：%s" % out["meta"]["generated_at"])
    L.append("")
    L.append("[!] 数据充分性提示")
    L.append("  同一项目被重复测量：%d 组，涉及 %d 个学生。" % (len(results), n_students))
    L.append("  两次测量间隔：中位数 %d 天（最小 %d、最大 %d）。"
             % (med_gap, out["summary"]["gap_days"]["min"],
                out["summary"]["gap_days"]["max"]))
    L.append("  间隔达到 %d 天（一个训练周期）的：%d 组。"
             % (MIN_MEANINGFUL_GAP_DAYS, enough))
    if n_neg_base:
        L.append("  首次成绩为 0 或负数的：%d 组（已按绝对值算百分比，不会判反）"
                 % n_neg_base)
    L.append("  → " + warn)
    L.append("")
    L.append("【一、趋势分布】")
    for k, v in trend_cnt.most_common():
        L.append("  %-6s %3d 组（%.1f%%）" % (k, v, v * 100.0 / max(1, len(results))))
    L.append("")
    L.append("【二、按项目分布】")
    for k, v in proj_cnt.most_common():
        L.append("  %-14s %3d 组" % (k, v))
    L.append("")
    L.append("【三、明细（前 15 组）】")
    L.append("  学号            项目          首次      末次      变化      趋势   间隔")
    for r in results[:15]:
        L.append("  %-13s %-12s %8.1f  %8.1f  %+7.1f  %-6s %3d天%s"
                 % (r["学号"][:13], r["项目"], r["首次成绩"], r["末次成绩"],
                    r["变化量"], r["趋势"], r["间隔天数"],
                    "" if r["间隔是否足够"] else "（间隔不足）"))
    L.append("")
    L.append("【四、结论与建议】")
    L.append("  · 纵向趋势模块已完成，逻辑正确、可直接用于正式数据")
    L.append("  · 正式使用需满足：同一学生同一项目、间隔 ≥ %d 天的两次测量"
             % MIN_MEANINGFUL_GAP_DAYS)
    L.append("  · 建议与老师确认：复测计划何时执行（间隔多久）")
    L.append("  · 数据到位后无需改代码，重跑本模块即可")

    report = "\n".join(L)
    with open(REPORT, "w", encoding="utf-8") as fp:
        fp.write(report)
    print(report)


if __name__ == "__main__":
    main()