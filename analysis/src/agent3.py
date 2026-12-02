# -*- coding: utf-8 -*-
r"""
Agent3 · 个性化训练方案生成 + 图表数据

输入：data\analysis\analysis.json    （Agent2 的短板清单）
输出：
  data\plans\plans.json          每个学生的 4 周训练方案
  data\plans\chart_data.json     图表数据（给前端/公众号渲染）
  output\plans_report.txt        汇总报告

=== 设计原则 ===
    数据由代码算   —— 所有数值、评级、图表数据点，全部由本脚本计算
    文案由模型写   —— LLM 只负责把结构化方案润色成自然语言（可选）
    样式由配置定   —— 图表类型/标题/配色由配置决定，模型不碰数值

本脚本目前是【离线规则模式】：不调用任何 API，全部方案由规则引擎生成。

【大模型接入状态：尚未实现】
    规划中的方案是让大模型负责"文案润色"：把结构化方案
    （哪些项目、什么强度、哪些动作）交给模型，由它写成人话。
    但当前版本没有实现这一步，方案文本全部来自 LIB 动作库。

    将来接入时的正确位置是 build_student_plan() 返回之前：
      1. 规则引擎先生成结构化方案（现在就有的这部分）
      2. 把结构化方案喂给大模型，让它写"进阶说明"和"注意事项"
      3. 模型返回的文本要过校验：不能出现动作库以外的动作，不能改动数值
    数值永远由代码算，模型只碰文字——这条原则不能破。
"""

import sys
import datasource
import os
import re
import json
import argparse
from datetime import datetime
from collections import Counter, defaultdict

sys.path.insert(0, os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "libs"))

# 项目根目录：优先读环境变量，否则从本文件位置推导
# （src/ 和 tools/ 都在项目根的一级子目录下，所以取两级 dirname）
BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))
ANALYSIS  = os.path.join(BASE, "data", "analysis", "analysis.json")
OUT_PLANS = os.path.join(BASE, "data", "plans", "plans.json")
OUT_CHART = os.path.join(BASE, "data", "plans", "chart_data.json")
REPORT    = os.path.join(BASE, "output", "plans_report.txt")

# 一次最多针对几项短板（多了训练量不现实）
MAX_FOCUS = 3

# ================================================================
#  训练动作库
#  按短板项目 × 严重程度 分级。得分越低，越从基础动作开始。
# ================================================================
LIB = {
    "立定跳远": {
        "方向": "下肢爆发力",
        "重度": ["双腿深蹲 3组×15次", "原地纵跳 3组×10次", "台阶单腿蹬伸 2组×10次/腿"],
        "中度": ["深蹲跳 4组×12次", "蛙跳 3组×15米", "单腿跳 3组×10次/腿", "提踵 3组×20次"],
        "轻度": ["负重深蹲 4组×8次", "箱式跳 4组×8次", "连续立定跳远 5组×5次"],
        "要点": "落地时屈膝缓冲，起跳时摆臂配合，每组间休息 60-90 秒",
    },
    "50米跑": {
        "方向": "速度",
        "重度": ["高抬腿 4组×20米", "后蹬跑 3组×30米", "30米加速跑 4组"],
        "中度": ["30米起跑冲刺 5组", "60米加速跑 4组", "小步跑 3组×30米", "摆臂练习 3组×20次"],
        "轻度": ["60米全力冲刺 5组", "坡度冲刺 4组×40米", "牵引跑 3组×30米"],
        "要点": "起跑前脚掌着地，身体前倾 15-20 度，组间充分休息 2-3 分钟",
    },
    "800米跑": {
        "方向": "有氧耐力",
        "重度": ["快走+慢跑交替 20 分钟", "匀速慢跑 15 分钟（能说话的速度）"],
        "中度": ["匀速跑 25 分钟", "400米间歇跑 4组（快跑1圈+慢走半圈）"],
        "轻度": ["600米间歇跑 5组", "变速跑 3公里（快慢交替）"],
        "要点": "控制呼吸节奏（两步一吸两步一呼），跑后必须拉伸小腿和大腿",
    },
    "1000米跑": {
        "方向": "有氧耐力",
        "重度": ["快走+慢跑交替 25 分钟", "匀速慢跑 20 分钟"],
        "中度": ["匀速跑 30 分钟", "400米间歇跑 5组"],
        "轻度": ["800米间歇跑 4组", "变速跑 4公里"],
        "要点": "前 400 米不要冲太猛，匀速分配体力，最后 200 米加速",
    },
    "肺活量": {
        "方向": "呼吸机能",
        "重度": ["腹式深呼吸 每天3组×10次", "慢跑 15 分钟", "吹气球 3组×10次"],
        "中度": ["游泳 30 分钟（如有泳池，可替代本条慢跑）", "慢跑 25 分钟", "深呼吸+屏气练习 3组"],
        "轻度": ["间歇跑 20 分钟", "游泳 40 分钟（如有泳池，可替代本条间歇跑）", "呼吸肌训练器 3组×20次"],
        "要点": "用鼻子吸气、嘴呼气，呼气时间要长于吸气时间（1:2）",
    },
    "引体向上": {
        "方向": "上肢拉力",
        "重度": ["悬垂 3组×20秒", "弹力带辅助引体 3组×5次", "斜身引体 3组×8次"],
        "中度": ["弹力带辅助引体 4组×6次", "离心引体（只做下放）3组×5次", "俯卧撑 3组×10次"],
        "轻度": ["标准引体向上 4组×力竭", "负重引体 3组×5次", "划船动作 4组×10次"],
        "要点": "肩胛骨先下沉再拉，不要靠摆动借力，每周训练 3 次间隔休息",
    },
    "一分钟仰卧起坐": {
        "方向": "核心力量",
        "重度": ["卷腹 3组×15次", "仰卧屈膝抬腿 3组×12次", "平板支撑 3组×30秒"],
        "中度": ["快速仰卧起坐 4组×20次", "仰卧举腿 3组×15次", "俄罗斯转体 3组×20次"],
        "轻度": ["负重仰卧起坐 4组×25次", "悬垂举腿 3组×12次", "V字支撑 3组×40秒"],
        "要点": "起身时呼气，不要用手抱头硬拉脖子，靠腹部发力",
    },
    "坐位体前屈": {
        "方向": "柔韧性",
        "重度": ["坐姿体前屈静态拉伸 3组×30秒", "站姿体前屈 3组×30秒", "腿后侧拉伸 3组×30秒/腿"],
        "中度": ["PNF 拉伸（收缩-放松）3组", "瑜伽下犬式 3组×40秒", "劈叉渐进练习 5分钟"],
        "轻度": ["动态拉伸 10 分钟", "瑜伽 30 分钟", "泡沫轴放松腿后侧 5 分钟"],
        "要点": "拉到有牵拉感但不痛，保持呼吸不要憋气，每次保持 30 秒以上",
    },
    "BMI": {
        "方向": "体重管理",
        "重度": ["饮食记录 每天", "快走 40 分钟 每周5次"],
        "中度": ["有氧运动 40 分钟 每周4次", "力量训练 2 次/周"],
        "轻度": ["规律作息 + 控制晚餐碳水", "每周 3 次有氧 + 2 次力量"],
        "要点": "BMI 偏低要增肌（多蛋白+力量训练），偏高要减脂（有氧+控糖）",
    },
}

# 一次训练的时长（分钟），按严重程度
DURATION = {"重度": 25, "中度": 35, "轻度": 45}      # 已废弃，仅保留兼容旧数据

# ================================================================
#  时长估算
# ================================================================
# 为什么不能再用固定表
# ----------------------------------------------------------------
# 原来 DURATION 按「严重程度」给固定时长（重度25/中度35/轻度45），
# 但动作库里的动作本身就要花多少时间，跟严重程度没有固定关系。
# 结果出现「时段 25 分钟，但动作合计 35 分钟」这种自相矛盾：
#   800米跑重度：快走+慢跑交替 20 分钟 + 匀速慢跑 15 分钟 = 35 分钟
#   1000米跑重度：动作合计 45 分钟
#   肺活量轻度：动作合计 60 分钟
#
# 改法：时长从动作文本反推。宁可给一个诚实的长时长，
#       也不要给一个漂亮但自相矛盾的数字。
# ================================================================

WARMUP_COOLDOWN_MIN = 10     # 热身 5 + 拉伸 5，每次训练固定包含


def estimate_duration(actions, add_sets=0):
    """从动作文本估算一次训练多少分钟。

    动作库里的写法很杂，这里逐类处理：
      "慢跑 15 分钟"              → 直接 15 分钟
      "深蹲 3组×15次"             → 3 组 × 15 次 × 3 秒 + 组间休息
      "单腿跳 3组×10次/腿"        → 次数翻倍（左右腿各一遍）
      "冲刺 4组×40米"             → 按 4 米/秒折算
      "400米间歇跑 4组（...）"    → 每组按 90 秒
      "饮食记录 每天"             → 不算进单次训练时长（是日常习惯）
      "力量训练 2 次/周"          → 是频率不是时长，不算
    """
    total_sec = 0
    for a in actions or []:
        s = str(a)

        # ① 标注了「可替代」的动作是备选项，不叠加计时。
        #    ★ 这条必须放在最前面：下面的「分钟」规则会先 continue，
        #      放在后面就永远执行不到（第一次改就踩了这个坑）。
        if "替代" in s:
            continue

        # ② 显式分钟数最可靠
        mins = re.findall(r"(\d+)\s*分钟", s)
        if mins:
            total_sec += sum(int(x) for x in mins) * 60
            continue

        # ③ 频率类描述（"每天"、"2 次/周"）不算进单次时长
        if re.search(r"每天|每周\s*\d+\s*次|\d+\s*次/周", s) and "组" not in s:
            total_sec += 60          # 记 1 分钟，避免完全为 0
            continue

        # ④ "N组×M次[/腿]" 或 "N组×M米" 或 "N组×M秒"
        m = re.search(r"(\d+)\s*组\s*[×xX*]\s*(\d+)\s*(次|米|秒)", s)
        if m:
            groups = int(m.group(1)) + add_sets
            n = int(m.group(2))
            unit = m.group(3)
            if unit == "次":
                work_sec = n * 3.0
            elif unit == "米":
                work_sec = n / 4.0        # 冲刺约 4 米/秒
            else:
                work_sec = float(n)
            if "/腿" in s or "单腿" in s:
                work_sec *= 2             # 左右各一遍
            total_sec += groups * (work_sec + 45)     # 45 秒组间休息
            continue

        # ④ "N组（...）" 无次数 —— 多为间歇跑，每组按 90 秒
        m = re.search(r"(\d+)\s*组", s)
        if m:
            groups = int(m.group(1)) + add_sets
            total_sec += groups * 90
            continue

        # ⑤ 兜底：认不出来的按 5 分钟
        total_sec += 300

    return max(5, int(round(total_sec / 60.0))) + WARMUP_COOLDOWN_MIN


# 四周的进阶方式
# ----------------------------------------------------------------
# 原来靠「时长 ×1.15」制造进阶，但时长本身是假的，乘出来还是假的。
# 改成：时长由动作决定（诚实），进阶体现在「组数增量」上（可执行）。
WEEK_PROGRESSION = {
    1: {"阶段": "适应期",   "组数增量": 0,
        "要点": "按给定组数完成，动作标准优先于数量，练完不该有明显酸痛"},
    2: {"阶段": "加量期",   "组数增量": 1,
        "要点": "每个力量动作增加 1 组，跑步类保持时长不变、略微提速"},
    3: {"阶段": "强化期",   "组数增量": 2,
        "要点": "每个力量动作再加 1 组，或把组间休息从 45 秒压到 30 秒"},
    4: {"阶段": "减量复测期", "组数增量": 0,
        "要点": "回落到第 1 周的量，让身体充分恢复，然后做复测"},
}



def severity(score):
    """判定单项的严重程度。

    < 30  重度短板（不及格且差距大）→ 从基础动作练起
    30-59 中度短板（不及格）
    60-79 轻度（及格但偏弱）→ 归入「待提升项」，不算短板
    >= 80 无明显问题
    """
    if score is None:
        return None
    if score < 30:
        return "重度"
    if score < 60:
        return "中度"
    if score < 80:
        return "轻度"
    return None


def build_weekly_plan(focus_items):
    """根据短板项生成 4 周训练安排。

    focus_items: [(项目, 严重程度, 得分), ...]  最多 MAX_FOCUS 个

    【体积优化】每天只输出「动作ID」（形如 "立定跳远/中度"），动作文本统一放在
    plans.json 顶层的「动作库」里。否则 3753 个学生 × 4 周 × 3 天 × 3 个动作，
    文本会被重复几十万次，文件能到 30MB 以上。
    """
    if not focus_items:
        return [], "无短板，维持现状即可"

    # 主攻项按严重程度排序（重度优先）
    order = {"重度": 0, "中度": 1, "轻度": 2}
    items = sorted(focus_items, key=lambda x: order[x[1]])[:MAX_FOCUS]

    weeks = []
    # 4 周，每周 3-4 次训练
    for w in range(1, 5):
        prog_cfg = WEEK_PROGRESSION[w]
        add_sets = prog_cfg["组数增量"]
        days = []
        for i, (proj, sev, sc) in enumerate(items):
            lib = LIB.get(proj)
            if not lib:
                continue
            acts = lib.get(sev) or []
            days.append({
                "周": w,
                "日": i + 1,
                "项目": proj,
                "严重程度": sev,
                "动作ID": "%s/%s" % (proj, sev),
                # 时长从动作文本反推，不再用固定表
                "预计耗时分钟": estimate_duration(acts, add_sets),
                "本周组数增量": add_sets,
            })
        # 综合日：第一主攻项做高一档强度
        if items:
            proj, sev, sc = items[0]
            if LIB.get(proj):
                next_sev = {"重度": "中度", "中度": "轻度", "轻度": "轻度"}[sev]
                acts2 = LIB[proj].get(next_sev) or []
                days.append({
                    "周": w,
                    "日": len(days) + 1,
                    "项目": proj,
                    "严重程度": next_sev,
                    "动作ID": "%s/%s" % (proj, next_sev),
                    "预计耗时分钟": estimate_duration(acts2, add_sets),
                    "本周组数增量": add_sets,
                    "备注": "综合强化：用高一档强度，注意身体反应",
                })
        weeks.append({
            "第几周": w,
            "阶段": prog_cfg["阶段"],
            "组数增量": add_sets,
            "本周要点": prog_cfg["要点"],
            "安排": days,
        })

    prog = ("第 1-2 周以适应为主，动作标准优先于数量；"
            "第 2-3 周逐步加组，第 4 周减量后复测。"
            "每周至少休息 2 天，训练后必须拉伸。")
    return weeks, prog


def build_student_plan(stu, group_avg):
    """为单个学生生成方案"""
    # 短板 = 得分 < 60（不及格）；待提升 = 60-79（及格但偏弱）
    shorts, weaks = [], []
    for proj, d in stu["明细"].items():
        sc = d["score"]
        sev = severity(sc)
        if sev is None:
            continue
        rec = (proj, sev, sc, d["value"])
        if sc < 60:
            shorts.append(rec)
        else:
            weaks.append(rec)

    shorts.sort(key=lambda x: x[2])      # 最弱的优先
    weaks.sort(key=lambda x: x[2])

    # 重点提升：先排真短板，不足 3 项再用待提升项补
    focus = [(p, s, sc) for p, s, sc, v in shorts[:MAX_FOCUS]]
    if len(focus) < MAX_FOCUS:
        focus += [(p, s, sc) for p, s, sc, v in weaks[:MAX_FOCUS - len(focus)]]

    weeks, prog = build_weekly_plan(focus)

    return {
        "report_id": stu.get("report_id"),
        "batch_id": stu.get("batch_id"),
        "学号": stu["学号"],
        "姓名": stu["姓名"],
        "性别": stu["性别"],
        "测试日期": stu.get("测试日期", ""),
        "总分": stu["总分"],
        "等级": stu["等级"],
        "已测项目数": stu["已测项目数"],
        "短板清单": [
            {"项目": p, "成绩": v, "得分": sc, "严重程度": s,
             "群体平均分": group_avg.get(p)}
            for p, s, sc, v in shorts
        ],
        "待提升项": [
            {"项目": p, "成绩": v, "得分": sc, "严重程度": s,
             "群体平均分": group_avg.get(p)}
            for p, s, sc, v in weaks
        ],
        "重点提升": [p for p, _, _ in focus],
        "四周计划": weeks,
        "进阶说明": prog,
        "免责声明": "本方案由规则引擎生成，仅作锻炼参考，如有伤病请遵医嘱",
    }


def build_chart_data(students, plans, a):
    """生成图表数据。所有数值由代码算好，前端只负责渲染。"""
    # ① 群体等级分布（饼图/柱状图）
    lv = Counter(s["等级"] for s in students)

    # ② 各项目平均分 + 不及格率（柱状图）
    projs = ["BMI", "肺活量", "50米跑", "坐位体前屈", "立定跳远",
             "引体向上", "一分钟仰卧起坐", "1000米跑", "800米跑"]
    proj_stats = []
    for p in projs:
        sc = [s["明细"][p]["score"] for s in students
              if p in s["明细"] and s["明细"][p]["score"] is not None]
        if not sc:
            continue
        proj_stats.append({
            "项目": p,
            "有效人数": len(sc),
            "平均分": round(sum(sc) / len(sc), 1),
            "不及格人数": sum(1 for x in sc if x < 60),
            "不及格率": round(sum(1 for x in sc if x < 60) * 100.0 / len(sc), 1),
        })

    # ③ 短板排行（横向柱状图）—— 用 plans 里的「短板清单」
    short_cnt = Counter()
    for s in plans:
        for item in s["短板清单"]:
            short_cnt[item["项目"]] += 1
    short_rank = [{"项目": k, "人数": v,
                   "占比": round(v * 100.0 / max(1, len(students)), 1)}
                  for k, v in short_cnt.most_common()]

    # ④ 每个学生的雷达图 + 对比图
    avg_by_proj = {st["项目"]: st["平均分"] for st in proj_stats}
    student_charts = []
    for s in students:
        labels, vals = [], []
        for p in projs:
            d = s["明细"].get(p)
            if d and d["score"] is not None:
                labels.append(p)
                vals.append(d["score"])
        if len(labels) < 3:
            continue
        student_charts.append({
            "学号": s["学号"],
            "姓名": s["姓名"],
            "雷达图": {"labels": labels, "values": vals,
                       "满分": 100, "标题": "各项能力画像"},
            "群体对比": {"labels": labels, "self": vals,
                         "avg": [avg_by_proj.get(p, 0) for p in labels],
                         "标题": "个人 vs 群体平均"},
        })

    return {
        "meta": {
            "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "students": len(students),
            "source": a["meta"].get("standard_source", ""),
        },
        "群体图表": {
            "等级分布": {"type": "pie", "title": "体质等级分布",
                          "labels": list(lv.keys()), "values": list(lv.values())},
            "项目平均分": {"type": "bar", "title": "各项目平均分",
                            "labels": [x["项目"] for x in proj_stats],
                            "values": [x["平均分"] for x in proj_stats],
                            "及格线": 60},
            "项目不及格率": {"type": "bar", "title": "各项目不及格率(%)",
                              "labels": [x["项目"] for x in proj_stats],
                              "values": [x["不及格率"] for x in proj_stats]},
            "短板排行": {"type": "hbar", "title": "短板人数排行",
                          "labels": [x["项目"] for x in short_rank],
                          "values": [x["人数"] for x in short_rank]},
        },
        "群体明细": proj_stats,
        "学生图表": student_charts,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0, help="只处理前 N 个学生（调试用）")
    args = ap.parse_args()

    # 走统一读入口：本地 JSON 或 PG 都行（由 FITNESS_RESULT/FITNESS_SINK 决定）
    import datasource
    a = datasource.load_result("analysis")
    if not a:
        print("× 找不到分析结果。先说「分析一下」。")
        return 1
    students = a["students"]
    if args.limit:
        students = students[:args.limit]
    print("读入分析结果: %d 个学生（%d 条记录）" % (len(students), len(a["students"])))

    # 群体各项平均分（用于个人对比）
    projs = ["BMI", "肺活量", "50米跑", "坐位体前屈", "立定跳远",
             "引体向上", "一分钟仰卧起坐", "1000米跑", "800米跑"]
    group_avg = {}
    for p in projs:
        sc = [s["明细"][p]["score"] for s in a["students"]
              if p in s["明细"] and s["明细"][p]["score"] is not None]
        if sc:
            group_avg[p] = round(sum(sc) / len(sc), 1)

    plans = [build_student_plan(s, group_avg) for s in students]
    charts = build_chart_data(students, plans, a)

    os.makedirs(os.path.dirname(REPORT), exist_ok=True)
    _plans_doc = {"meta": {"generated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                            "students": len(plans),
                            "note": "每天只给「动作ID」，动作文本在顶层「动作库」里，避免重复膨胀"},
                   "动作库": LIB,
                   "plans": plans}
    datasource.write_json(_plans_doc, OUT_PLANS, compact=True)
    datasource.write_json(charts, OUT_CHART, compact=True)

    # 轻量索引：列表页/查询用，不需要加载完整方案
    index = [{
        "学号": p["学号"], "姓名": p["姓名"], "性别": p["性别"],
        "等级": p["等级"], "总分": p["总分"],
        "重点提升": p["重点提升"],
        "短板": [x["项目"] for x in p["短板清单"]],
        "短板数": len(p["短板清单"]),
    } for p in plans]
    datasource.write_json({"meta": {"students": len(index)}, "students": index},
                          os.path.join(BASE, "data", "plans", "plans_index.json"),
                          compact=True)

    # 动作库单独一份（前端渲染训练动作时加载）
    datasource.write_json(LIB, os.path.join(BASE, "data", "plans", "exercise_lib.json"))

    # ---------- 报告 ----------
    L = []
    L.append("=" * 64)
    L.append("Agent3 训练方案生成报告")
    L.append("=" * 64)
    L.append("生成时间：%s" % datetime.now().strftime("%Y-%m-%d %H:%M:%S"))
    L.append("学生数：%d" % len(plans))
    L.append("")
    L.append("【一、真短板分布（单项得分 < 60，不及格）】")
    c_real = Counter()
    for p in plans:
        for f in p["短板清单"]:
            c_real[f["项目"]] += 1
    if c_real:
        for k, v in c_real.most_common():
            L.append("  %-14s %5d 人（%.1f%%）" % (k, v, v * 100.0 / len(plans)))
    else:
        L.append("  （无）")
    L.append("")
    L.append("【一·补、重点提升项分布（含 60-79 分的待提升项，最多 3 项/人）】")
    c = Counter()
    for p in plans:
        for f in p["重点提升"]:
            c[f] += 1
    for k, v in c.most_common():
        L.append("  %-14s %5d 人（%.1f%%）" % (k, v, v * 100.0 / len(plans)))
    L.append("")
    L.append("【二、短板数量分布】")
    n = Counter(len(p["短板清单"]) for p in plans)
    for k in sorted(n):
        L.append("  %d 项短板: %5d 人" % (k, n[k]))
    L.append("")
    L.append("【三、学生方案示例（前 3 人）】")
    for p in plans[:3]:
        L.append("  ── %s %s（%s）总分 %s [%s]"
                 % (p["学号"][:13], p["姓名"], p["性别"], p["总分"], p["等级"]))
        L.append("     重点提升：%s" % ("、".join(p["重点提升"]) or "无"))
        if p["短板清单"]:
            L.append("     短板：" + "、".join(
                "%s(%s分/%s)" % (x["项目"], x["得分"], x["严重程度"])
                for x in p["短板清单"]))
        if p["四周计划"]:
            w1 = p["四周计划"][0]["安排"]
            L.append("     第1周安排：")
            for d in w1:
                lib = LIB.get(d["项目"], {})
                acts = lib.get(d["严重程度"], [])
                L.append("       第%d天 %s · %s（%s强度，%d分钟）"
                         % (d["日"], d["项目"], lib.get("方向", ""),
                            d["严重程度"], d["预计耗时分钟"]))
                L.append("         动作：%s" % "；".join(acts))
                if lib.get("要点"):
                    L.append("         要点：%s" % lib["要点"])
        L.append("")
    L.append("【四、输出文件】")
    L.append("  plans.json        每个学生的 4 周训练方案")
    L.append("  chart_data.json   图表数据（等级分布/项目均分/短板排行/个人雷达图）")
    L.append("")
    L.append("【五、说明】")
    L.append("  · 方案由规则引擎生成，所有数值由代码计算，不经过大模型")
    L.append("  · 一次最多针对 3 项短板，优先得分最低的")
    L.append("  · 4 周训练量逐周增加 15%，第 4 周复测对比")
    L.append("  · 【大模型接入：尚未实现】当前版本不调用任何模型接口；")
    L.append("    规划中由大模型负责把结构化方案润色成自然语言，数值仍由代码计算")

    report = "\n".join(L)
    with open(REPORT, "w", encoding="utf-8") as fp:
        fp.write(report)
    print()
    print(report)


if __name__ == "__main__":
    main()