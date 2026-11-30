# -*- coding: utf-8 -*-
r"""
图表渲染 · 把 chart_data.json 变成真正的图片

================================================================
为什么需要这个工具
================================================================
项目一直在生成 `data\plans\chart_data.json`（图表**数据**），
但那是给前端/公众号用的 JSON —— **从来没有渲染成一张图片**。

结果就是：报告全是表格，开会时要现场解释"这个 41.1% 是长条图里的哪一根"。
有了这个工具，报告里能直接插图。

================================================================
输出
================================================================
    output\charts\
        01_等级分布.png          饼图
        02_项目平均分.png        柱状图（带及格线）
        03_项目不及格率.png      柱状图（按严重程度着色）
        04_短板排行.png          横向条形图
        05_学生雷达图_<学号>.png  单个学生的能力画像
        06_群体对比_<学号>.png    个人 vs 群体平均

================================================================
为什么用 D:\PYTHON
================================================================
matplotlib 只装在 `D:\PYTHON`（3.11.1），DSH 内置 Python 没有。
所以本工具必须用 D:\PYTHON 跑：

    D:\PYTHON\python.exe tools\make_charts.py

其他工具（清洗/评分/报告）用哪个 Python 都行，只有这个有要求。
================================================================
"""

import os
import sys
import json
import argparse

import matplotlib
matplotlib.use("Agg")           # 无界面后端，必须在 pyplot 之前设置
import matplotlib.pyplot as plt
from matplotlib import font_manager

# 项目根目录：优先读环境变量，否则从本文件位置推导
# （src/ 和 tools/ 都在项目根的一级子目录下，所以取两级 dirname）
BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))
CHART_JSON = os.path.join(BASE, "data", "plans", "chart_data.json")
OUT_DIR = os.path.join(BASE, "output", "charts")

# ---------------- 中文字体 ----------------
# matplotlib 默认字体没有中文，不设会显示成一堆方块
CN_FONTS = ["Microsoft YaHei", "微软雅黑", "SimHei", "SimSun", "DengXian"]


def setup_font():
    """挑一个系统里真有的中文字体"""
    installed = set()
    for f in font_manager.fontManager.ttflist:
        installed.add(f.name)
    for name in CN_FONTS:
        if name in installed:
            plt.rcParams["font.sans-serif"] = [name]
            plt.rcParams["axes.unicode_minus"] = False   # 负号显示成方块的问题
            return name
    # 一个都没有 —— 明确告警，不要静默出一堆方块
    print("  [!] 没找到中文字体，图上的中文会显示成方块")
    print("    已装字体里含中文的候选：%s"
          % [n for n in installed if any(c in n for c in ("Hei", "YaHei", "Song", "Kai"))][:5])
    plt.rcParams["axes.unicode_minus"] = False
    return None


# ---------------- 配色 ----------------
C_BLUE = "#4472C4"
C_ORANGE = "#ED7D31"
C_GRAY = "#A5A5A5"
C_GREEN = "#70AD47"
C_RED = "#C00000"
C_YELLOW = "#FFC000"

GRADE_COLORS = {
    "优秀": "#2E75B6",
    "良好": "#70AD47",
    "及格": "#FFC000",
    "不及格": "#C00000",
    "无法评定": "#A5A5A5",
}


def _has_data(cfg):
    """图表数据够不够画。不够就别画，返回 False 由调用方跳过。

    边界测试里「项目名全不认识」的情况：所有记录都判无效，
    等级分布全是 0 —— matplotlib 饼图会直接抛
    ValueError: All wedge sizes are zero，整个流程卡在画图这一步。
    这种「没数据」不是错误，是正常情况，应该降级成一句说明。
    """
    if not isinstance(cfg, dict):
        return False
    vals = cfg.get("values") or []
    labels = cfg.get("labels") or []
    if not vals or not labels:
        return False
    try:
        return sum(float(v) for v in vals) > 0
    except (TypeError, ValueError):
        return False


def _save(fig, name, dpi=150):
    os.makedirs(OUT_DIR, exist_ok=True)
    path = os.path.join(OUT_DIR, name)
    fig.savefig(path, dpi=dpi, bbox_inches="tight", facecolor="white")
    plt.close(fig)
    size = os.path.getsize(path) / 1024.0
    print("  √ %-28s %6.0f KB" % (name, size))
    return path


# ================================================================
#  群体图
# ================================================================
def draw_grade_pie(cfg):
    """等级分布饼图"""
    labels, values = cfg["labels"], cfg["values"]
    colors = [GRADE_COLORS.get(l, C_GRAY) for l in labels]

    fig, ax = plt.subplots(figsize=(7.2, 4.6))
    total = sum(values)
    wedges, texts, autotexts = ax.pie(
        values, labels=None, colors=colors, autopct="",
        startangle=90, counterclock=False,
        wedgeprops=dict(width=0.42, edgecolor="white", linewidth=2))

    # 百分比标在扇区上（太小就不标，避免重叠）
    for w, v in zip(wedges, values):
        pct = v * 100.0 / total
        if pct >= 3:
            ang = (w.theta2 + w.theta1) / 2.0
            import math
            x = 0.79 * math.cos(math.radians(ang))
            y = 0.79 * math.sin(math.radians(ang))
            ax.text(x, y, "%.1f%%" % pct, ha="center", va="center",
                    fontsize=10, color="white", fontweight="bold")

    ax.legend(wedges, ["%s  %d 人" % (l, v) for l, v in zip(labels, values)],
              loc="center left", bbox_to_anchor=(1.02, 0.5),
              frameon=False, fontsize=10)

    ax.set_title("%s（共 %d 人次）" % (cfg.get("title", "等级分布"), total),
                 fontsize=14, fontweight="bold", pad=16)
    ax.text(0, 0, "%d\n人次" % total, ha="center", va="center",
            fontsize=15, fontweight="bold", color="#333333")
    return _save(fig, "01_等级分布.png")


def draw_avg_bar(cfg):
    """各项目平均分柱状图 + 及格线"""
    labels, values = cfg["labels"], cfg["values"]
    line = cfg.get("及格线", 60)

    fig, ax = plt.subplots(figsize=(9.2, 4.6))
    colors = [C_GREEN if v >= 80 else (C_BLUE if v >= line else C_RED) for v in values]
    bars = ax.bar(range(len(labels)), values, color=colors, width=0.62,
                  edgecolor="white", linewidth=1.2)

    for b, v in zip(bars, values):
        ax.text(b.get_x() + b.get_width() / 2, v + 1.2, "%.1f" % v,
                ha="center", va="bottom", fontsize=9.5, fontweight="bold")

    ax.axhline(line, color=C_RED, linestyle="--", linewidth=1.4, alpha=0.7)
    ax.text(len(labels) - 0.4, line + 2, "及格线 %d" % line,
            color=C_RED, fontsize=9, ha="right")

    ax.set_xticks(range(len(labels)))
    ax.set_xticklabels(labels, fontsize=10)
    ax.set_ylim(0, 108)
    ax.set_ylabel("平均分", fontsize=11)
    ax.set_title(cfg.get("title", "各项目平均分"), fontsize=14,
                 fontweight="bold", pad=14)
    ax.grid(axis="y", alpha=0.25, linestyle=":")
    ax.set_axisbelow(True)
    for s in ("top", "right"):
        ax.spines[s].set_visible(False)
    return _save(fig, "02_项目平均分.png")


def draw_fail_rate(cfg):
    """各项目不及格率"""
    labels, values = cfg["labels"], cfg["values"]
    order = sorted(range(len(values)), key=lambda i: -values[i])
    labels = [labels[i] for i in order]
    values = [values[i] for i in order]

    fig, ax = plt.subplots(figsize=(9.8, 4.8))
    colors = [C_RED if v >= 40 else (C_ORANGE if v >= 20 else C_BLUE) for v in values]
    bars = ax.bar(range(len(labels)), values, color=colors, width=0.62,
                  edgecolor="white", linewidth=1.2)

    for b, v in zip(bars, values):
        ax.text(b.get_x() + b.get_width() / 2, v + 0.8, "%.1f%%" % v,
                ha="center", va="bottom", fontsize=9.5, fontweight="bold")

    ax.set_xticks(range(len(labels)))
    ax.set_xticklabels(labels, fontsize=10, rotation=18, ha="right")
    ax.set_ylabel("不及格率 (%)", fontsize=11)
    ax.set_title(cfg.get("title", "各项目不及格率"), fontsize=14,
                 fontweight="bold", pad=14)
    ax.grid(axis="y", alpha=0.25, linestyle=":")
    ax.set_axisbelow(True)
    for s in ("top", "right"):
        ax.spines[s].set_visible(False)
    return _save(fig, "03_项目不及格率.png")


def draw_shortboard(cfg):
    """短板人数排行（横向）"""
    labels, values = cfg["labels"], cfg["values"]
    order = sorted(range(len(values)), key=lambda i: values[i])
    labels = [labels[i] for i in order]
    values = [values[i] for i in order]

    fig, ax = plt.subplots(figsize=(8.4, 4.8))
    colors = [C_RED if i == len(values) - 1 else C_BLUE for i in range(len(values))]
    bars = ax.barh(range(len(labels)), values, color=colors, height=0.62,
                   edgecolor="white", linewidth=1.0)

    mx = max(values) if values else 1
    for b, v in zip(bars, values):
        ax.text(v + mx * 0.012, b.get_y() + b.get_height() / 2, "%d 人" % v,
                va="center", fontsize=9.5, fontweight="bold")

    ax.set_yticks(range(len(labels)))
    ax.set_yticklabels(labels, fontsize=10)
    ax.set_xlabel("不及格人数", fontsize=11)
    ax.set_xlim(0, mx * 1.16)
    ax.set_title(cfg.get("title", "短板人数排行"), fontsize=14,
                 fontweight="bold", pad=14)
    ax.grid(axis="x", alpha=0.25, linestyle=":")
    ax.set_axisbelow(True)
    for s in ("top", "right"):
        ax.spines[s].set_visible(False)
    return _save(fig, "04_短板排行.png")


# ================================================================
#  学生个人图
# ================================================================
def draw_radar(sc):
    """单个学生能力雷达图"""
    import math
    r = sc["雷达图"]
    labels, values = r["labels"], r["values"]
    n = len(labels)
    if n < 3:
        return None

    angles = [i * 2 * math.pi / n for i in range(n)]
    angles += angles[:1]
    vals = list(values) + [values[0]]

    fig, ax = plt.subplots(figsize=(6.2, 5.6), subplot_kw=dict(polar=True))

    ax.plot(angles, vals, color=C_BLUE, linewidth=2.2, zorder=3)
    ax.fill(angles, vals, color=C_BLUE, alpha=0.22, zorder=2)

    # 及格线参照环
    ax.plot(angles, [60] * (n + 1), color=C_RED, linewidth=1.2,
            linestyle="--", alpha=0.65, zorder=1)

    for a, v in zip(angles[:-1], values):
        ax.scatter([a], [v], color=C_BLUE, s=42, zorder=4)
        ax.text(a, min(v + 8, 112), "%g" % v, ha="center", va="center",
                fontsize=9.5, fontweight="bold", color=C_BLUE)

    ax.set_xticks(angles[:-1])
    ax.set_xticklabels(labels, fontsize=10)
    ax.set_ylim(0, 100)
    ax.set_yticks([20, 40, 60, 80, 100])
    ax.set_yticklabels(["20", "40", "60", "80", "100"], fontsize=8, color="#888888")
    ax.grid(alpha=0.35)

    name = sc.get("姓名") or sc["学号"][:10]
    ax.set_title("%s · %s\n（红色虚线为及格线 60）"
                 % (name, r.get("标题", "能力画像")),
                 fontsize=13, fontweight="bold", pad=24)
    return _save(fig, "05_学生雷达图_%s.png" % sc["学号"][:12])


def draw_compare(sc):
    """个人 vs 群体平均（分组柱状图）"""
    c = sc["群体对比"]
    labels = c["labels"]
    self_v, avg_v = c["self"], c["avg"]
    n = len(labels)
    x = range(n)
    w = 0.38

    fig, ax = plt.subplots(figsize=(9.2, 4.8))
    b1 = ax.bar([i - w / 2 for i in x], self_v, w, label="本人",
                color=C_BLUE, edgecolor="white")
    b2 = ax.bar([i + w / 2 for i in x], avg_v, w, label="群体平均",
                color=C_GRAY, edgecolor="white")

    for bars in (b1, b2):
        for b in bars:
            h = b.get_height()
            ax.text(b.get_x() + b.get_width() / 2, h + 1.2, "%g" % h,
                    ha="center", va="bottom", fontsize=8.5)

    ax.axhline(60, color=C_RED, linestyle="--", linewidth=1.3, alpha=0.7)
    ax.set_xticks(list(x))
    ax.set_xticklabels(labels, fontsize=10)
    ax.set_ylim(0, 112)
    ax.set_ylabel("得分", fontsize=11)
    ax.legend(frameon=False, fontsize=10, loc="upper right")
    ax.grid(axis="y", alpha=0.25, linestyle=":")
    ax.set_axisbelow(True)
    for s in ("top", "right"):
        ax.spines[s].set_visible(False)

    name = sc.get("姓名") or sc["学号"][:10]
    ax.set_title("%s · %s" % (name, c.get("标题", "个人 vs 群体平均")),
                 fontsize=14, fontweight="bold", pad=14)
    return _save(fig, "06_群体对比_%s.png" % sc["学号"][:12])


# ================================================================
def build_group_charts_from_analysis():
    """没有 chart_data.json 时，直接从 analysis.json 现算群体图数据。

    ★ 为什么要这个函数
      chart_data.json 是 agent3.py 生成的（训练方案那边顺带产出）。
      但「分析评分」这条流程只跑 agent1→agent2→agent2b→make_charts，
      **不跑 agent3** —— 从零开始跑分析评分时那个文件根本不存在，
      结果四步里最后一步直接失败。

      实际上四张群体图（等级分布 / 项目平均分 / 不及格率 / 短板排行）
      需要的数据全都在 analysis.json 里，完全可以现算。
      只有学生的个人雷达图需要 chart_data.json，那个缺了就跳过。

    返回 群体图表 的 dict，结构跟 chart_data.json 里的同名键一致。
    """
    import datasource
    ana = datasource.load_result("analysis")
    if not ana:
        return {}
    S = ana.get("students") or []
    if not S:
        return {}

    # ---- 等级分布 ----
    from collections import Counter
    cnt = Counter(s.get("等级") for s in S)
    order = ["优秀", "良好", "及格", "不及格", "无法评定"]
    grades = [g for g in order if cnt.get(g)]
    grades += [g for g in cnt if g not in order and g]      # 兜底：未知等级也画
    group = {
        "等级分布": {
            "labels": grades,
            "values": [cnt[g] for g in grades],
            "title": "体质等级分布",
        }
    }

    # ---- 各项目的平均分 / 不及格率 / 不及格人数 ----
    tot, ssum, bad = Counter(), Counter(), Counter()
    for s in S:
        for proj, d in (s.get("明细") or {}).items():
            sc = d.get("score")
            if sc is None:
                continue
            tot[proj] += 1
            ssum[proj] += float(sc)
            if sc < 60:
                bad[proj] += 1

    items = sorted(tot, key=lambda p: -tot[p])       # 按人数排，稳定的顺序
    if items:
        group["项目平均分"] = {
            "labels": items,
            "values": [round(ssum[p] / max(1, tot[p]), 1) for p in items],
            "及格线": 60,
            "title": "各项目平均分",
        }
        group["项目不及格率"] = {
            "labels": items,
            "values": [round(bad.get(p, 0) * 100.0 / max(1, tot[p]), 1)
                       for p in items],
            "title": "各项目不及格率",
        }
        group["短板排行"] = {
            "labels": items,
            "values": [bad.get(p, 0) for p in items],
            "title": "短板人数排行",
        }
    return group


def main():
    global OUT_DIR

    ap = argparse.ArgumentParser(description="把 chart_data.json 渲染成 PNG")
    ap.add_argument("--student", help="指定学号，只画这个学生")
    ap.add_argument("--samples", type=int, default=2,
                    help="画几个学生的个人图（默认 2）")
    ap.add_argument("--no-student", action="store_true", help="只画群体图")
    ap.add_argument("--out", default=OUT_DIR)
    args = ap.parse_args()

    OUT_DIR = args.out

    import datasource as _ds
    _chart_probe = _ds.load_result("chart_data")
    if _chart_probe is None:
        # chart_data.json 由 agent3.py 生成（训练方案那边顺带产出）。
        # 「分析评分」这条流程不跑 agent3，所以从零开始时这个文件不存在。
        #
        # 处理：群体图改从 analysis.json 现算，照样画；只有学生个人图跳过。
        # 不能直接 return 1 —— 那会让「分析评分」整条流程在最后一步失败。
        print("  [!] 没有 chart_data.json（agent3 还没跑过）")
        print("      群体图改为从 analysis.json 现算；学生个人图跳过")
        group_from_analysis = build_group_charts_from_analysis()
        if not group_from_analysis:
            print("× 连 analysis.json 也没有，画不了任何图")
            print("  请先运行 src\\agent1.py 和 src\\agent2.py")
            return 1
        chart_data = {"群体图表": group_from_analysis, "学生图表": []}
    else:
        import datasource
        chart_data = datasource.load_result("chart_data")
        if not chart_data:
            print("× 找不到 chart_data。先跑「方案」。")
            return 1

    print("=" * 62)
    print("图表渲染")
    print("=" * 62)

    # ★ 先清空输出目录。
    #   否则「这次没数据、一张图都没画」时，上次的旧图还留在目录里，
    #   后面生成 Word 报告会把旧图当成这次的图插进去 —— 静默的错误数据。
    if os.path.isdir(OUT_DIR):
        old = [f for f in os.listdir(OUT_DIR) if f.lower().endswith(".png")]
        for f in old:
            try:
                os.remove(os.path.join(OUT_DIR, f))
            except OSError:
                pass
        if old:
            print("已清空旧图 %d 张（避免报告误用上一次的图）" % len(old))
    else:
        os.makedirs(OUT_DIR, exist_ok=True)

    font = setup_font()
    print("中文字体：%s" % (font or "【未找到】"))
    print("输出目录：%s" % OUT_DIR)
    print()

    d = chart_data        # 上面已经决定好数据来源（文件 or 现算）
    made = []

    # ---- 群体图 ----
    print("【群体图】")
    group = d.get("群体图表") or {}
    plan = [
        ("等级分布", draw_grade_pie),
        ("项目平均分", draw_avg_bar),
        ("项目不及格率", draw_fail_rate),
        ("短板排行", draw_shortboard),
    ]
    for key, fn in plan:
        cfg = group.get(key)
        if cfg is None:
            print("  - %-14s 没有数据，跳过" % key)
            continue
        if not _has_data(cfg):
            print("  - %-14s 数据全为 0，跳过（没数据不是错误）" % key)
            continue
        try:
            made.append(fn(cfg))
        except Exception as e:
            print("  × %-14s 绘制失败：%s" % (key, e))
    print()

    # ---- 学生图 ----
    if not args.no_student:
        students = d.get("学生图表") or []
        if args.student:
            picked = [s for s in students if s["学号"] == args.student]
        else:
            # 挑「有短板、且有足够项目」的，图才有信息量
            picked = [s for s in students
                      if len(s["雷达图"]["labels"]) >= 5][:max(0, args.samples)]

        if picked:
            print("【学生个人图】")
            for sc in picked:
                try:
                    p = draw_radar(sc)
                    if p:
                        made.append(p)
                    p = draw_compare(sc); made.append(p)
                except Exception as e:
                    print("  × %s 绘图失败：%s" % (sc["学号"][:12], e))
            print()

    print("=" * 62)
    print("√ 共生成 %d 张图 → %s" % (len(made), OUT_DIR))
    for p in made:
        print("  %s" % os.path.basename(p))
    return 0


if __name__ == "__main__":
    sys.exit(main())
