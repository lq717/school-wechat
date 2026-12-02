# -*- coding: utf-8 -*-
r"""
agent4 · 解读与建议文案生成（大模型层）
================================================================
在整条链路中的位置
----------------------------------------------------------------
    agent1 清洗  →  agent2 评分  →  agent3 规则方案  →  【agent4 文案】
                                                          ↓
                                               narrative.json（人话）

================================================================
为什么单独一个模块，不塞进 agent3
================================================================
1) agent3 的方案是「确定性」的 —— 同样的输入永远同样的输出，可测试、可复现
   模型生成的内容是「非确定性」的 —— 会抖、会失败、会超时
   两者混在一起，模型一挂方案就没了。

2) 分开后：模型挂了 → narrative 为空 → 前端照样能显示规则方案
   这是「降级」在设计层面的落实，不是靠 try/except 硬兜。

================================================================
核心约束：模型不碰数字
================================================================
喂给模型的只有「定性描述」（如"800米跑：重度短板，远低于及格线"），
不喂具体成绩和分数；输出的文案也禁止出现数字。

原因：
  · 模型编数字是常见且隐蔽的错误（"比平均低 500 毫升"，实际可能只低 200）
  · 数字本来就在 plans.json 里，前端直接取用，不需要模型转述
  · 禁止数字后，校验变简单：输出里出现数字就判不合格，重试或降级

================================================================
缓存
================================================================
文案只取决于「性别 + 重点提升项目 + 严重程度 + 等级」这个组合。
实测 3753 个学生只有 781 种组合，按组合缓存能把调用量降 80%。
================================================================
"""

import os
import datasource
import sys
import json
import time
import argparse
from collections import Counter, OrderedDict

sys.path.insert(0, os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "libs"))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import llm

# 项目根目录：优先读环境变量，否则从本文件位置推导
# （src/ 和 tools/ 都在项目根的一级子目录下，所以取两级 dirname）
BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))
ANALYSIS  = os.path.join(BASE, "data", "analysis", "analysis.json")
PLANS     = os.path.join(BASE, "data", "plans", "plans.json")
OUT       = os.path.join(BASE, "data", "plans", "narrative.json")

REQUIRED_KEYS = ["总体评价", "短板解读", "训练重点", "每周提示", "注意事项"]

# 每个字段的字数范围（宽松一点，太严会频繁触发重试）
LEN_RANGE = {
    "总体评价": (10, 120),
    "短板解读": (30, 400),
    "训练重点": (20, 400),
    "注意事项": (20, 400),
}
WEEKLY_RANGE = (4, 4)          # 每周提示必须是 4 条

# 项目 -> 一句话说明它反映什么能力（喂给模型的定性描述）
ITEM_MEANING = {
    "BMI":           "体重与身高的匹配度，反映身体形态是否在健康区间",
    "肺活量":         "呼吸机能与心肺基础能力",
    "50米跑":         "短距离速度与神经反应",
    "800米跑":        "心肺耐力，女生体测中权重最高的项目之一",
    "1000米跑":       "心肺耐力，男生体测中权重最高的项目之一",
    "坐位体前屈":      "髋部与腿后侧柔韧性",
    "立定跳远":        "下肢爆发力与协调发力",
    "引体向上":        "上肢拉力与相对力量",
    "一分钟仰卧起坐":   "核心肌群耐力",
}

# 规则兜底文案用的材料
DIRECTION_TEXT = {
    "BMI":           "身体形态",
    "肺活量":         "呼吸机能",
    "50米跑":         "速度",
    "800米跑":        "心肺耐力",
    "1000米跑":       "心肺耐力",
    "坐位体前屈":      "柔韧性",
    "立定跳远":        "下肢爆发力",
    "引体向上":        "上肢力量",
    "一分钟仰卧起坐":   "核心力量",
}


# ================================================================
#  组合键：决定要不要重新调模型
# ================================================================
def combo_key(stu, plan):
    """文案只取决于这几项，相同就能复用。"""
    return "|".join([
        str(stu.get("性别", "")),
        str(stu.get("年级组", "")),
        str(stu.get("等级", "")),
        ",".join(plan.get("重点提升") or []),
        ",".join(x.get("严重程度", "") for x in (plan.get("短板清单") or [])[:3]),
        ",".join(x.get("项目", "") for x in (plan.get("待提升项") or [])[:3]),
    ])


# ================================================================
#  构造提示词
# ================================================================
def build_messages(stu, plan):
    """把结构化数据翻译成「定性描述」，再交给模型写文案。

    ★ 关键：这里只给定性信息，不给任何数值。
      模型没有数字可编，也就不可能编错。
    """
    shorts = plan.get("短板清单") or []
    weaks = plan.get("待提升项") or []

    lines = []
    lines.append("性别：%s" % stu.get("性别", ""))
    lines.append("年级组：%s" % ("大一大二" if stu.get("年级组") == "g12" else "大三大四"))
    lines.append("体测等级：%s" % stu.get("等级", ""))
    lines.append("")

    if shorts:
        lines.append("【主要短板】（单项不及格）")
        for x in shorts:
            item = x.get("项目", "")
            lines.append("- %s：%s短板。它反映%s。"
                         % (item, x.get("严重程度", ""),
                            ITEM_MEANING.get(item, "该项能力")))
    else:
        lines.append("【主要短板】无（所有已测项目均达到及格线）")
    lines.append("")

    if weaks:
        lines.append("【次要待提升】（及格但偏弱）")
        for x in weaks[:3]:
            item = x.get("项目", "")
            lines.append("- %s：及格但偏弱，反映%s。"
                         % (item, ITEM_MEANING.get(item, "该项能力")))
        lines.append("")

    # 训练安排也只给"做什么、多高强度"，不给分钟数
    focus = plan.get("重点提升") or []
    if focus:
        lines.append("【已确定的训练重点】%s" % "、".join(focus))
        weeks = plan.get("四周计划") or []
        if weeks:
            w1 = weeks[0].get("安排") or []
            seq = []
            for d in w1:
                seq.append("%s（%s强度）" % (d.get("项目", ""), d.get("严重程度", "")))
            lines.append("【第 1 周的安排顺序】%s" % "、".join(seq))
        lines.append("【训练周期】4 周，训练量逐周递增，第 4 周安排复测")
    else:
        lines.append("【已确定的训练重点】无（当前无短板，维持现状）")

    user = "\n".join(lines)

    system = (
        "你是一名高校体育教师，负责根据学生体测结果写解读与训练建议。\n"
        "\n"
        "【必须遵守】\n"
        "1. 只输出一个 JSON 对象，不要任何解释、前言、结语。\n"
        "2. 绝对不要写任何阿拉伯数字。不写成绩、不写分数、不写人数、不写时长分钟数。\n"
        "   需要表达程度时用「明显偏低」「接近及格线」「远低于平均」这类定性说法。\n"
        "3. 只使用给定的训练重点和安排，不要自己添加新的训练动作或项目名称。\n"
        "4. 语言具体、克制，不说空话。禁止出现「加油」「相信自己」「只要努力就能」这类套话。\n"
        "5. 不诊断疾病，不提药物，涉及伤病一律建议就医。\n"
        "\n"
        "【输出格式】严格按这个 JSON 结构：\n"
        "{\n"
        '  "总体评价": "一句话概括整体状况，30-50字",\n'
        '  "短板解读": "针对最严重的短板，说明它意味着什么、为什么值得练，80-120字",\n'
        '  "训练重点": "未来四周最该抓什么、为什么这么排，60-100字",\n'
        '  "每周提示": ["第1周：目标与注意点", "第2周：…", "第3周：…", "第4周：…"],\n'
        '  "注意事项": "安全、恢复、伤病方面的提醒，60-80字"\n'
        "}"
    )
    return [
        {"role": "system", "content": system},
        {"role": "user", "content": "【学生情况】\n" + user + "\n\n请按格式输出 JSON。"},
    ]


# ================================================================
#  校验
# ================================================================
def validate(obj):
    """校验模型输出。返回 (是否通过, 问题列表)。

    任何一条不通过就降级到规则模板 —— 宁可文案朴素，不能文案有害。
    """
    problems = []

    for k in REQUIRED_KEYS:
        if k not in obj:
            problems.append("缺少字段 %s" % k)
    if problems:
        return False, problems

    for k, (lo, hi) in LEN_RANGE.items():
        v = obj.get(k)
        if not isinstance(v, str):
            problems.append("%s 不是字符串" % k)
            continue
        n = len(v.strip())
        if not (lo <= n <= hi):
            problems.append("%s 长度 %d 不在 %d~%d 之间" % (k, n, lo, hi))

    wk = obj.get("每周提示")
    if not isinstance(wk, list) or len(wk) != 4:
        problems.append("每周提示 必须是 4 条数组")
    else:
        for i, s in enumerate(wk):
            if not isinstance(s, str) or len(s.strip()) < 6:
                problems.append("每周提示 第 %d 条过短或非文本" % (i + 1))

    # 禁止数字（这是硬约束：模型不该写数）
    # ★ 先把项目名剔掉 —— "800米跑""50米跑" 里的数字不是模型编的
    full = json.dumps(obj, ensure_ascii=False)
    ok_num, bad = llm.check_numbers(full, allowed_numbers=[],
                                    ignore_tokens=list(ITEM_MEANING.keys()) + ["BMI"])
    if not ok_num:
        problems.append("出现未经提供的数字：%s" % bad[:5])

    # 禁止库外动作
    ok_act, hits = llm.check_no_foreign_actions(full, allowed_actions=[])
    if not ok_act:
        problems.append("提到了动作库以外的训练动作：%s" % hits)

    return len(problems) == 0, problems


# ================================================================
#  规则兜底
# ================================================================
def rule_fallback(stu, plan):
    """模型不可用/输出不合格时的兜底文案。

    这不是凑数的占位文本 —— 它是把结构化事实如实说出来，
    没有模型的润色，但每一句都有依据。
    """
    shorts = plan.get("短板清单") or []
    weaks = plan.get("待提升项") or []
    focus = plan.get("重点提升") or []
    grade = stu.get("等级", "")

    if shorts:
        names = "、".join("%s（%s）" % (x.get("项目"), x.get("严重程度")) for x in shorts[:3])
        overall = "本次体测等级为%s，共 %d 项未达及格线，主要集中在%s。" % (
            grade, len(shorts), names)
    elif weaks:
        names = "、".join(x.get("项目") or "" for x in weaks[:3])
        overall = "本次体测等级为%s，没有不及格项目，%s相对偏弱。" % (grade, names)
    else:
        overall = "本次体测等级为%s，各项目均达到及格线，当前无突出短板。" % grade

    if shorts:
        parts = []
        for x in shorts[:2]:
            item = x.get("项目", "")
            parts.append("%s属于%s，反映%s" % (
                item, x.get("严重程度", "明显"),
                ITEM_MEANING.get(item, "该项能力")))
        short_txt = "；".join(parts) + "。这几项是本次体测失分的主要来源，也是短期内提升空间最大的部分。"
    elif weaks:
        short_txt = "没有不及格项目，但%s相对偏弱。这类项目通常投入产出比高，稍加练习就能看到变化。" % \
                    "、".join(x.get("项目") or "" for x in weaks[:3])
    else:
        short_txt = "各单项均达到及格线，没有需要重点攻克的短板。建议保持当前运动习惯。"

    if focus:
        focus_txt = "未来四周以%s为主。训练顺序按「先技术、后强度」安排，前期把动作做标准，再逐步加量，避免一上来就拼强度导致代偿或受伤。" % \
                    "、".join(focus)
    else:
        focus_txt = "当前无短板项目，四周计划以维持性训练为主，保持每周规律运动的节奏即可。"

    weekly = [
        "第 1 周：以动作标准为主，按给定组次完成，不追求数量。训练后做好拉伸。",
        "第 2 周：在动作不变形的前提下，把训练量提上来，注意身体的疲劳信号。",
        "第 3 周：按计划加量，重点观察短板项目是否开始出现进步。",
        "第 4 周：安排一次复测，用同样的项目和方式测量，和本次成绩做对比。",
    ]

    note = ("训练前充分热身，训练后拉伸放松。出现关节疼痛、头晕、胸闷应立即停止。"
            "既往有心血管或骨关节疾病，请先咨询医生再开始训练。")

    return {
        "总体评价": overall,
        "短板解读": short_txt,
        "训练重点": focus_txt,
        "每周提示": weekly,
        "注意事项": note,
    }


# ================================================================
#  主流程
# ================================================================
def main():
    ap = argparse.ArgumentParser(description="用大模型生成体测解读与训练建议文案")
    ap.add_argument("--limit", type=int, default=20,
                    help="只处理前 N 个学生（默认 20，用于演示/抽样）")
    ap.add_argument("--all", action="store_true",
                    help="处理全部学生（按组合缓存，实际调用数 ≈ 组合数）")
    ap.add_argument("--student", help="只处理指定学号")
    ap.add_argument("--backend", help="强制指定后端：ollama / deepseek / offline")
    ap.add_argument("--no-cache", action="store_true", help="不读已有缓存")
    ap.add_argument("--dry-run", action="store_true", help="只构造提示词，不调模型")
    args = ap.parse_args()

    # 不用 os.path.exists 判断：SINK=pg 时结果在数据库里，本地没有文件
    import datasource
    ana = datasource.load_result("analysis")
    if not ana:
        print("× 找不到分析结果，请先运行 agent2.py")
        return 1
    plans_doc = datasource.load_result("plans")
    if not plans_doc:
        print("× 找不到训练方案，请先运行 agent3.py")
        return 1
    plans = plans_doc.get("plans") or []

    # 学号+日期 -> 分析记录（plans 里没有明细，需要从 analysis 取等级等）
    ana_idx = {(s["学号"], s.get("测试日期", "")): s for s in ana["students"]}

    # ---- 选目标学生 ----
    if args.student:
        targets = [p for p in plans if p["学号"] == args.student]
        if not targets:
            print("× 没找到学号 %s" % args.student)
            return 1
    elif args.all:
        targets = plans
    else:
        targets = plans[:max(1, args.limit)]

    backend = args.backend or llm.detect_backend()
    ok, hmsg = llm.health(backend)
    print("=" * 62)
    print("Agent4 · 解读与建议文案生成")
    print("=" * 62)
    print("后端：      %s" % backend)
    print("状态：      %s %s" % ("√" if ok else "×", hmsg))
    print("目标学生：  %d 个" % len(targets))
    print()

    # ---- 组合去重 ----
    combos = OrderedDict()
    for p in targets:
        stu = ana_idx.get((p["学号"], p.get("测试日期", "")), p)
        key = combo_key(stu, p)
        combos.setdefault(key, {"stu": stu, "plan": p, "members": []})
        combos[key]["members"].append(p["学号"])

    n_combo = len(combos)
    print("去重后组合：%d 种（需调用模型 %d 次）"
          % (n_combo, 0 if not ok else n_combo))
    print()

    # ---- 演示：打印第一条提示词 ----
    if args.dry_run:
        first = next(iter(combos.values()))
        msgs = build_messages(first["stu"], first["plan"])
        print("─" * 62)
        print("【系统提示词】")
        print("─" * 62)
        print(msgs[0]["content"])
        print()
        print("─" * 62)
        print("【用户提示词】")
        print("─" * 62)
        print(msgs[1]["content"])
        return 0

    # ---- 逐个组合生成 ----
    results = {}
    stats = Counter()
    t_start = time.perf_counter()

    for i, (key, info) in enumerate(combos.items(), 1):
        stu, plan = info["stu"], info["plan"]

        if not ok:
            obj, src = None, "template"
            err = "后端不可用"
        else:
            msgs = build_messages(stu, plan)
            t0 = time.perf_counter()
            obj, meta = llm.chat_json(msgs, REQUIRED_KEYS, backend=backend)
            dt = time.perf_counter() - t0

            if obj is None:
                src, err = "template", meta.get("error", "调用失败")
            else:
                passed, problems = validate(obj)
                if passed:
                    src, err = "llm", ""
                    stats["llm_ok"] += 1
                else:
                    src = "template"
                    err = "；".join(problems[:3])
                    stats["validation_failed"] += 1

        # 降级计数放在分支外 —— 后端不可用时也要算进降级
        if src == "template":
            stats["fallback"] += 1

        if src == "template":
            obj = rule_fallback(stu, plan)

        results[key] = {
            "来源": "大模型" if src == "llm" else "规则模板",
            "文案": obj,
        }

        # 进度
        if i % 5 == 0 or i == n_combo:
            elapsed = time.perf_counter() - t_start
            print("  [%3d/%3d] 已用 %.0f 秒  成功 %d / 降级 %d"
                  % (i, n_combo, elapsed, stats["llm_ok"], stats["fallback"]))
        if src == "template" and err:
            print("     \u2514 降级原因：%s" % err[:120])

    elapsed = time.perf_counter() - t_start

    # ---- 展开到每个学生 ----
    items = []
    for p in targets:
        stu = ana_idx.get((p["学号"], p.get("测试日期", "")), p)
        key = combo_key(stu, p)
        r = results.get(key)
        if not r:
            continue
        items.append({
            "学号": p["学号"],
            "姓名": p.get("姓名", ""),
            "测试日期": p.get("测试日期", ""),
            "等级": p.get("等级", ""),
            "组合键": key,
            "来源": r["来源"],
            **r["文案"],
        })

    out = {
        "meta": {
            "generated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
            "backend": backend,
            "model": llm.BACKENDS.get(backend, {}).get("model") if llm.BACKENDS.get(backend) else "",
            "students": len(items),
            "combos": n_combo,
            "llm_ok": stats["llm_ok"],
            "fallback": stats["fallback"],
            "validation_failed": stats["validation_failed"],
            "elapsed_sec": round(elapsed, 1),
            "note": ("文案只取决于「性别+重点提升项目+严重程度+等级」的组合，"
                     "同组合复用，因此调用次数远小于学生数。"
                     "「来源」字段标明该条是模型生成还是规则兜底。"),
        },
        "items": items,
    }
    datasource.write_json(out, OUT)

    # ---- 报告 ----
    print()
    print("=" * 62)
    print("完成")
    print("=" * 62)
    print("学生数：    %d" % len(items))
    print("组合数：    %d" % n_combo)
    print("模型成功：  %d 种" % stats["llm_ok"])
    print("规则降级：  %d 种" % stats["fallback"])
    if stats["validation_failed"]:
        print("  （其中校验不通过 %d 种）" % stats["validation_failed"])
    print("耗时：      %.1f 秒" % elapsed)
    if n_combo and stats["llm_ok"]:
        print("平均：      %.1f 秒/次" % (elapsed / max(1, n_combo)))
    print("输出：      %s" % OUT)
    print()
    print("样例（第 1 条）：")
    if items:
        it = items[0]
        print("  学号 %s  来源：%s" % (it["学号"], it["来源"]))
        print("  总体评价：%s" % it["总体评价"])
        print("  短板解读：%s" % it["短板解读"])
        print("  训练重点：%s" % it["训练重点"])
        for w in it["每周提示"]:
            print("    · %s" % w)
        print("  注意事项：%s" % it["注意事项"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
