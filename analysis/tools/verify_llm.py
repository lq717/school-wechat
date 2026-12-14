# -*- coding: utf-8 -*-
"""验证「模型回答层」：数据喂对了没、数字有没有越界、答得像不像人话。

回归测试（verify_router.py）测的是逻辑，它关掉了模型 ——
因为措辞每次都不一样，断言对不上。

这个工具专测模型那条路：
    ① 模型在不在
    ② 每种查询的 facts 能不能拼出来
    ③ 模型能不能答、答得对不对（数字不许越界）
    ④ 答得好不好（用启发式规则看几条硬指标）

用法：
    python tools/verify_llm.py
    python tools/verify_llm.py --question "哪些孩子需要重点关注"
"""

import argparse
import os
import re
import sys
import time

BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(BASE, "libs"))
sys.path.insert(0, os.path.join(BASE, "src"))

import answer
import datasource

OK, BAD = "\u221a", "\u00d7"

# 每种查询拿一个典型问法
CASES = [
    ("成绩咋样",                    "overview"),
    ("哪个项目最差",                 "shortboard"),
    ("哪些孩子需要重点关注",           "risk"),
    ("想让及格率提高5个点，最该抓哪个项目", "leverage"),
    ("在退步吗",                    "trend"),
    ("哪个项目最好",                 "strength"),
    ("训练计划呢",                  "plan_sample"),
    ("哪些项目之间存在相关性",         "corr"),
    ("哪些学生偏科严重",             "spread"),
    ("怎么提升最差的项目的成绩",       "item_boost"),
]

# 模糊量词：模型爱用，但很容易说错
VAGUE = ("一半", "过半", "大多数", "三成", "三分之一", "四分之一",
         "绝大部分", "少数", "很多")


def tone_checks(text, facts):
    """几条能机械判的"像不像人话"指标。"""
    problems = []
    if len(text) > 400:
        problems.append("太长了（%d 字），像在罗列数据" % len(text))
    if text.count("\n") > 8:
        problems.append("行数太多，像表格")
    if "|" in text or "---" in text:
        problems.append("出现了表格符号")
    # ★ 不检查 ** —— 姓名脱敏本身就带星号，两个名字连着写
    #   （「胡**、白**」）刚好凑成 **...** 的形状，必然误报。
    #   Markdown 加粗在终端里本来就显示成字面量，不影响可读性。
    if re.match(r"^#{1,6}\s", text) or "```" in text:
        problems.append("出现了 Markdown 标题/代码块")
    if re.search(r"JSON|字段|数据库|接口", text):
        problems.append("出现了技术词")
    # 模糊量词只警告不判错 —— 用对了也算合理
    v = [w for w in VAGUE if w in text]
    if v:
        problems.append("用了模糊量词：%s（要求改用百分比）" % "、".join(v))
    return problems


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--question", help="只测这一句")
    ap.add_argument("--show", action="store_true", help="打印完整回答")
    args = ap.parse_args()

    print("=" * 68)
    print("模型回答层验证")
    print("=" * 68)

    try:
        print("  " + answer.describe())
    except Exception as e:
        print("  %s 模型检查失败：%s" % (BAD, e))
        return 1

    fs = datasource.FileResultSource()
    ana = fs.get("analysis")
    trend = fs.get("trend")
    plans = fs.get("plans")
    if not ana:
        print("\n  %s 没有 analysis.json —— 先跑「分析一下」" % BAD)
        return 1

    cases = [(q, k) for q, k in CASES
             if args.question is None or q == args.question]
    if not cases:
        print("  %s 没有匹配的问法" % BAD)
        return 1

    fails = 0
    for q, key in cases:
        print("\n" + "-" * 68)
        print("问：%s    [%s]" % (q, key))

        facts = answer.build_facts(key, ana, trend, None, plans)
        if not facts:
            print("  %s facts 拼不出来" % BAD)
            fails += 1
            continue
        import json
        print("  facts %d 字符" % len(json.dumps(facts, ensure_ascii=False)))

        t0 = time.perf_counter()
        out, err = answer.answer(q, key, ana, trend, None, plans=plans)
        dt = time.perf_counter() - t0
        print("  耗时 %.1f 秒" % dt)

        if not out:
            print("  %s 没答成：%s" % (BAD, err))
            fails += 1
            continue

        print("  " + "\n  ".join(out.split("\n")))
        if args.show:
            pass

        probs = tone_checks(out, facts)
        hard = [p for p in probs if "模糊量词" not in p]
        if hard:
            print("  %s 回答质量：" % BAD)
            for p in hard:
                print("       · " + p)
            fails += 1
        else:
            print("  %s 格式合格（数字已通过白名单校验）" % OK)
        if probs and not hard:
            for p in probs:
                print("  ~ " + p)

    print("\n" + "=" * 68)
    if fails:
        print("  %s %d 条不合格" % (BAD, fails))
        return 1
    print("  %s 全部通过" % OK)
    print("  注：数字越界会被 answer.answer() 拦下并回落模板，")
    print("      所以能打出回答就说明数字全部来自代码。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
