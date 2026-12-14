# -*- coding: utf-8 -*-
"""画系统架构图（给老师/汇报用）。

输出：docs/系统架构图.png
"""

import os
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import FancyBboxPatch, FancyArrowPatch

plt.rcParams["font.sans-serif"] = ["Microsoft YaHei", "SimHei"]
plt.rcParams["axes.unicode_minus"] = False

BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(BASE, "docs", "系统架构图.png")

C = {"user": "#dbeafe", "edge": "#bfdbfe", "svc": "#ddd6fe",
     "db": "#fde68a", "eng": "#bbf7d0", "src": "#e5e7eb"}
TXT, LINE, MUTED = "#1f2937", "#4b5563", "#6b7280"

fig, ax = plt.subplots(figsize=(11.2, 14.2), dpi=150)
ax.set_xlim(0, 100)
ax.set_ylim(0, 126)
ax.axis("off")


def band(y, h, color, label, sub=""):
    ax.add_patch(FancyBboxPatch((2.5, y), 95, h,
                                boxstyle="round,pad=0.35,rounding_size=1.0",
                                linewidth=0, facecolor=color, alpha=0.55))
    ax.text(4.5, y + h - 2.2, label, fontsize=10.5, color=TXT,
            fontweight="bold", va="top")
    if sub:
        ax.text(4.5, y + h - 4.6, sub, fontsize=8.0, color=MUTED, va="top")


def node(x, y, w, h, text, fs=10.5, bold=True, fc="#ffffff"):
    ax.add_patch(FancyBboxPatch((x, y), w, h,
                                boxstyle="round,pad=0.3,rounding_size=0.9",
                                linewidth=1.3, edgecolor=LINE, facecolor=fc))
    ax.text(x + w / 2, y + h / 2, text, ha="center", va="center",
            fontsize=fs, color=TXT, fontweight="bold" if bold else "normal",
            linespacing=1.5)


def arrow(x1, y1, x2, y2, text="", color=LINE, ls="-", fs=8.5,
          tx=None, ty=None, ha="center", tb=True):
    ax.add_patch(FancyArrowPatch((x1, y1), (x2, y2), arrowstyle="-|>",
                                 mutation_scale=15, linewidth=1.6,
                                 color=color, linestyle=ls,
                                 shrinkA=1, shrinkB=1))
    if text:
        kw = dict(fontsize=fs, color="#374151", ha=ha, va="center")
        if tb:
            kw["bbox"] = dict(boxstyle="round,pad=0.3", fc="white",
                              ec="none", alpha=0.95)
        ax.text(tx if tx is not None else (x1 + x2) / 2,
                ty if ty is not None else (y1 + y2) / 2, text, **kw)


# ═════════ ① 用户层 ═════════
band(112, 12, C["user"], "① 用户层")
node(26, 114.2, 20, 6.4, "老师")
node(56, 114.2, 20, 6.4, "学生")

# ═════════ ② 接入层 ═════════
band(99, 10.5, C["edge"], "② 接入层", "腾讯云")
node(28, 101.2, 46, 5.8, "微信小程序 / 网页前端")

# ═════════ ③ 服务层 ═════════
band(84, 12.5, C["svc"], "③ 服务层", "腾讯云后端")
node(20, 88.2, 62, 5.8, "接口服务 ＋ 身份鉴权 ＋ 权限过滤")
ax.text(51, 86.0, "学生：扫码登录 → 只返回本人　　老师：白名单开通 → 可看全体",
        fontsize=8.4, color="#374151", ha="center", va="center")

# ═════════ ④ 数据层 ═════════
band(63, 18, C["db"], "④ 数据层", "云数据库 PG")
node(15, 69.5, 32, 7.6, "原始体测数据\n（含实名 · 唯一副本）", 9.5)
node(55, 69.5, 32, 7.6, "分析结果\n（分数 / 等级 / 计划）", 9.5)
ax.text(51, 65.6, "分析引擎只读写这两个库，不在本地落明文身份证号",
        fontsize=8.4, color="#92400e", ha="center", va="center")

# ═════════ ⑤ 计算层 ═════════
band(42, 18, C["eng"], "⑤ 计算层")
node(22, 48.5, 58, 8.6,
     "数据分析引擎\n清洗 → 评分 → 短板 → 趋势 → 训练计划 → 报告", 10.5)
ax.text(51, 43.2, "当前跑在笔记本　·　服务器到位后迁到学校服务器",
        fontsize=8.4, color=MUTED, ha="center", va="center")

# ═════════ ⑥ 输入 ═════════
band(27.5, 11.5, C["src"], "⑥ 输入")
node(28, 29.8, 46, 5.6, "原始体测 Excel（多批、格式不一）", 9.5)

# ═════════ 箭头 ═════════
arrow(36, 114.0, 36, 107.2, "上传 Excel", tx=36, ty=110.6, ha="right")
arrow(66, 114.0, 66, 107.2, "查询 / 看报告", tx=66, ty=110.6, ha="left")
arrow(51, 101.0, 51, 94.2, "HTTPS", tx=51, ty=97.6)
arrow(51, 88.0, 51, 77.3, "SQL", tx=51, ty=73.0)

# 数据层 → 引擎（拉取原始）
arrow(31, 69.3, 31, 57.3, "① 拉取原始数据", tx=31, ty=63.3, ha="right")
# 引擎 → 数据层（写回结果）
arrow(71, 57.3, 71, 69.3, "② 写入分析结果", tx=71, ty=63.3, ha="left")
# Excel → 引擎（导入）
arrow(51, 36.2, 51, 48.3, "导入", tx=54.0, ty=46.4, ha="left")

# ═════════ 底部说明 ═════════
ax.text(51, 20.0,
        "结果分流　　老师：看全体统计 ＋ 学生个人明细（白名单）\n"
        "　　　　　　学生：只能看到本人（登录后按 openid 过滤）",
        fontsize=9.0, color=TXT, ha="center", va="center", linespacing=1.9,
        bbox=dict(boxstyle="round,pad=0.6", fc="#f9fafb", ec="#d1d5db"))

ax.text(51, 10.5,
        "注：分析为「批次」执行（导入后跑一次），前端查询读的是已算好的结果，不是实时计算",
        fontsize=8.6, color=MUTED, ha="center", va="center")

ax.text(51, 124.5, "学生体质健康数据分析系统 · 总体架构",
        fontsize=15.5, fontweight="bold", color="#111827",
        ha="center", va="center")

os.makedirs(os.path.dirname(OUT), exist_ok=True)
fig.savefig(OUT, bbox_inches="tight", facecolor="white")
print("已生成：%s" % OUT)
print("大小：%.0f KB" % (os.path.getsize(OUT) / 1024))
