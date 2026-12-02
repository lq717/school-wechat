# -*- coding: utf-8 -*-
r"""
把 plans.json（数值方案）和 narrative.json（模型文案）合并成
「学生实际看到的样子」，输出一份 Markdown 样例。

用途：
  ① 验证两边的数据能正确拼上（字段名、学号对齐）
  ② 给做前端/公众号的队友一个渲染参照
  ③ 开会时直接给人看效果

合并逻辑（也是前端的渲染逻辑）：
    数值、项目名、动作清单  ←  plans.json
    解读文字、训练建议措辞  ←  narrative.json
    两边按「学号 + 测试日期」对齐

用法：
  python tools\make_sample_view.py --limit 3
"""

import os
import sys
import json
import argparse

# 项目根目录：优先读环境变量，否则从本文件位置推导
# （src/ 和 tools/ 都在项目根的一级子目录下，所以取两级 dirname）
BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))
PLANS    = os.path.join(BASE, "data", "plans", "plans.json")
NARR     = os.path.join(BASE, "data", "plans", "narrative.json")
OUT      = os.path.join(BASE, "output", "样例_学生报告.md")

# 严重程度 -> 展示用的标签
SEV_BADGE = {"重度": "重度", "中度": "中度", "轻度": "轻度"}


def load():
    if not os.path.exists(PLANS):
        raise FileNotFoundError("找不到 %s，请先运行 agent3.py" % PLANS)
    with open(PLANS, encoding="utf-8") as fp:
        plans_doc = json.load(fp)
    narr_doc = None
    if os.path.exists(NARR):
        with open(NARR, encoding="utf-8") as fp:
            narr_doc = json.load(fp)
    return plans_doc, narr_doc


def fmt_score(v):
    if v is None:
        return "—"
    if isinstance(v, float) and v == int(v):
        return str(int(v))
    return str(v)


def render_one(plan, narr, lib=None):
    """渲染一个学生的完整报告

    lib：动作库（plans.json 顶层的「动作库」）。
         plans 里每天只存「动作ID」（如 "800米跑/重度"），动作文本在库里，
         这是为了避免 3753 个学生重复嵌入相同的动作文本（32MB → 11MB）。
    """
    L = []
    lib = lib or {}
    name = plan.get("姓名") or plan.get("学号", "")[:10]
    L.append("# %s · 体测分析与训练建议" % name)
    L.append("")

    # ---- 概要 ----
    L.append("| 项目 | 内容 |")
    L.append("|---|---|")
    L.append("| 学号 | `%s` |" % plan.get("学号", ""))
    L.append("| 性别 | %s |" % plan.get("性别", ""))
    L.append("| 测试日期 | %s |" % plan.get("测试日期", ""))
    L.append("| 体测总分 | **%s** |" % fmt_score(plan.get("总分")))
    L.append("| 等级 | **%s** |" % plan.get("等级", ""))
    L.append("| 已测项目数 | %s 项 |" % plan.get("已测项目数", "—"))
    L.append("")

    # ---- 模型写的总体评价（如果有）----
    if narr:
        L.append("> %s" % narr.get("总体评价", ""))
        L.append("")

    # ---- 短板 ----
    shorts = plan.get("短板清单") or []
    weaks = plan.get("待提升项") or []
    if shorts:
        L.append("## 主要短板")
        L.append("")
        L.append("| 项目 | 成绩 | 得分 | 严重程度 | 群体平均分 |")
        L.append("|---|---|---|---|---|")
        for x in shorts:
            L.append("| %s | %s | %s | %s | %s |" % (
                x.get("项目", ""), fmt_score(x.get("成绩")),
                fmt_score(x.get("得分")), SEV_BADGE.get(x.get("严重程度"), ""),
                fmt_score(x.get("群体平均分"))))
        L.append("")
    if weaks:
        L.append("**待提升（及格但偏弱）**：%s"
                 % "、".join("%s（%s分）" % (x.get("项目"), fmt_score(x.get("得分")))
                            for x in weaks[:5]))
        L.append("")

    # ---- 模型写的解读 ----
    if narr:
        L.append("## 短板解读")
        L.append("")
        L.append(narr.get("短板解读", ""))
        L.append("")
        L.append("## 训练重点")
        L.append("")
        L.append(narr.get("训练重点", ""))
        L.append("")

    # ---- 个人能力图（如果已经渲染过）----
    chart_dir = os.path.join(BASE, "output", "charts")
    sid12 = plan.get("学号", "")[:12]
    radar = os.path.join(chart_dir, "05_学生雷达图_%s.png" % sid12)
    cmp_ = os.path.join(chart_dir, "06_群体对比_%s.png" % sid12)
    if os.path.exists(radar) or os.path.exists(cmp_):
        L.append("## 能力画像")
        L.append("")
        for p, cap in ((radar, "能力雷达图（红色虚线为及格线）"),
                       (cmp_, "个人 vs 群体平均")):
            if os.path.exists(p):
                # Markdown 引用相对路径（相对本文件所在的 output 目录）
                L.append("![%s](charts/%s)" % (cap, os.path.basename(p)))
                L.append("")
                L.append("*%s*" % cap)
                L.append("")

    # ---- 四周计划（数值 + 动作清单，来自 plans.json）----
    weeks = plan.get("四周计划") or []
    if weeks:
        L.append("## 四周训练安排")
        L.append("")
        for w in weeks:
            L.append("### 第 %d 周 · %s（组数增量 %+d）"
                     % (w.get("第几周"), w.get("阶段", ""), w.get("组数增量", 0)))
            L.append("")
            if w.get("本周要点"):
                L.append("> %s" % w["本周要点"])
                L.append("")
            L.append("| 天 | 项目 | 强度 | 时长 | 动作 |")
            L.append("|---|---|---|---|---|")
            for d in w.get("安排") or []:
                # plans 里存的是「动作ID」，动作文本要查动作库
                aid = d.get("动作ID")
                acts = []
                if aid and lib.get(aid.split("/")[0], {}).get(aid.split("/")[-1]):
                    acts = lib[aid.split("/")[0]][aid.split("/")[-1]]
                elif d.get("动作"):
                    acts = d.get("动作") or []
                txt = "；".join(acts) if acts else "—"
                L.append("| 第 %s 天 | %s | %s | %s 分钟 | %s |" % (
                    d.get("日"), d.get("项目", ""),
                    SEV_BADGE.get(d.get("严重程度"), d.get("严重程度", "")),
                    d.get("预计耗时分钟"), txt))
            L.append("")
    else:
        L.append("> 当前无短板项目，无需专项训练计划。")
        L.append("")

    # ---- 每周提示 + 注意事项 ----
    if narr:
        L.append("## 每周提示")
        L.append("")
        for s in narr.get("每周提示") or []:
            L.append("- %s" % s)
        L.append("")
        L.append("## 注意事项")
        L.append("")
        L.append(narr.get("注意事项", ""))
        L.append("")

    L.append("---")
    L.append("")
    src = "大模型生成 + 规则引擎" if narr else "规则引擎（无模型文案）"
    L.append("*文案来源：%s ｜ 数值与动作清单：规则引擎（确定性计算）*" % src)
    L.append("")
    return "\n".join(L)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=3, help="输出几个学生的样例")
    ap.add_argument("--student", help="指定学号")
    ap.add_argument("--out", default=OUT)
    args = ap.parse_args()

    plans_doc, narr_doc = load()
    plans = plans_doc["plans"]
    print("读入方案：%d 个" % len(plans))

    narr_map = {}
    if narr_doc:
        for it in narr_doc.get("items") or []:
            narr_map[(it.get("学号"), it.get("测试日期", ""))] = it
        print("读入模型文案：%d 条（后端 %s，模型成功 %d，降级 %d）"
              % (len(narr_map), narr_doc["meta"].get("backend"),
                 narr_doc["meta"].get("llm_ok", 0),
                 narr_doc["meta"].get("fallback", 0)))
    else:
        print("[!] 没有 narrative.json，只渲染规则内容")

    if args.student:
        targets = [p for p in plans if p["学号"] == args.student]
    else:
        # 挑不同类型的：有短板 / 有模型文案的优先
        with_narr = [p for p in plans
                     if (p.get("学号"), p.get("测试日期", "")) in narr_map]
        targets = (with_narr or plans)[:max(1, args.limit)]

    if not targets:
        print("× 没有可渲染的学生")
        return 1

    blocks = ["# 学生体测报告 · 渲染样例", "",
              "> 本文档演示「plans.json（数值）+ narrative.json（文字）」合并后的效果。",
              "> 前端/公众号按同样方式渲染即可。", "", "---", ""]
    lib = plans_doc.get("动作库") or {}
    for p in targets:
        narr = narr_map.get((p.get("学号"), p.get("测试日期", "")))
        blocks.append(render_one(p, narr, lib))
        blocks.append("")

    txt = "\n".join(blocks)
    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as fp:
        fp.write(txt)

    matched = sum(1 for p in targets
                  if (p.get("学号"), p.get("测试日期", "")) in narr_map)
    print()
    print("√ 已生成：%s" % args.out)
    print("  学生数：%d" % len(targets))
    print("  其中有模型文案：%d 个" % matched)
    print("  字符数：%d" % len(txt))
    return 0


if __name__ == "__main__":
    sys.exit(main())
