# -*- coding: utf-8 -*-
r"""
agent0 · 调度中控 Agent
================================================================
对应《产品规划与技术设计草案》里老师要求的：
    「0. 调度中控 Agent（协调中枢，主控）」

================================================================
它到底解决什么问题
================================================================
现在要跑一套流程，用户得记住这些命令：

    $env:FITNESS_RAW_DIR = "..."
    python src\agent1.py
    python src\agent2.py
    python src\agent2b_trend.py
    python tools\run_all.py --with-llm --llm-limit 20

中控要做的是：**说一句话，它自己判断该跑什么、跑完汇报结果。**

    python src\agent0_router.py "分析一下这次体测"
    python src\agent0_router.py "给不及格的学生生成训练方案"
    python src\agent0_router.py "多少人不及格？"
    python src\agent0_router.py "全流程跑一遍，带文案"

================================================================
设计原则：规则优先，模型兜底
================================================================
    ① 先用关键词规则匹配（快、确定、可测试、断网可用）
    ② 规则拿不准时才问模型（慢、有随机性，但能处理没见过的说法）
    ③ 模型也不确定就明说不知道，并把可用意图列出来

**顺序不能反。** 如果先问模型，那么每句话都要多花 3 秒，
而且模型可能把"重新清洗"判成"重新分析"——这种错在确定性规则下不会发生。

================================================================
两类任务
================================================================
    pipeline   跑流程（调子进程，可能几分钟）
    query      查已有结果（只读 JSON，毫秒级，不改任何文件）

    "跑一遍分析"    → pipeline
    "多少人不及格"  → query

区分清楚很重要：用户问问题的时候，不该悄悄重跑一遍全流程。
================================================================
"""

import os
import re
import sys
import json
import time
import argparse
import subprocess

import tui
import answer as _answer
from tui import paint

sys.path.insert(0, os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "libs"))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

# 项目根目录：优先读环境变量，否则从本文件位置推导
# （src/ 和 tools/ 都在项目根的一级子目录下，所以取两级 dirname）
BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(BASE, "src")
TOOLS = os.path.join(BASE, "tools")

ANALYSIS = os.path.join(BASE, "data", "analysis", "analysis.json")
TREND = os.path.join(BASE, "data", "analysis", "trend.json")
PLANS = os.path.join(BASE, "data", "plans", "plans.json")
NARRATIVE = os.path.join(BASE, "data", "plans", "narrative.json")
WIDE = os.path.join(BASE, "data", "clean", "clean_wide.csv")

PY = sys.executable

# 子进程强制 UTF-8：Windows 中文环境下管道默认用 GBK，
# 脚本里印任何 GBK 编不了的字符都会 UnicodeEncodeError 崩掉。
# 设了这个之后子进程统一输出 UTF-8，父进程按 UTF-8 解码，不会再乱。
CHILD_ENV = {**os.environ, "PYTHONIOENCODING": "utf-8"}

# 自身 stdout 也容错：万一以后有人在代码里写了 emoji，不至于整个崩掉
for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(errors="replace")
    except Exception:
        pass


# ================================================================
#  意图定义
# ================================================================
# steps 里的名字对应 src 或 tools 下的脚本
PIPELINES = {
    "clean": {
        "name": "清洗数据",
        "keywords": ["清洗", "整理数据", "数据清理", "格式化", "脱敏后处理",
                     "重新清洗", "洗一下"],
        "steps": ["agent1.py"],
        "desc": "读取原始 Excel → 字段映射 → 校验 → 透视成宽表",
    },
    "analyze": {
        "name": "分析评分",
        "keywords": ["分析", "评分", "打分", "评级", "统计", "看结果",
                     "分析一下", "跑分析", "评估",
                     "重新跑一遍", "再跑一遍", "重跑一遍"],
        # ★ 不再渲染图表。
        #   分工：我们只出数据（export_frontend），图表由前端自己渲染。
        #   原来这一步是 make_charts.py，要 1~2 秒画 8 张 PNG，
        #   而那些图最终是给公众号/小程序用的 —— 那部分不归我们做。
        #   需要图时手动跑 tools\make_charts.py 即可。
        "steps": ["agent1.py", "agent2.py", "agent2b_trend.py",
                  "export_frontend.py"],
        "desc": "清洗 + 按国标评分 + 短板识别 + 纵向趋势 + 导出前端数据",
    },
    "plan": {
        "name": "生成训练方案",
        # ★ 不要放「训练计划」—— 它含「计划」(2 分)，两个一起匹配就是 6 分，
        #   会压过 plan_sample 的「训练计划」(4 分)，
        #   结果「训练计划呢」被当成"要重新生成方案"。
        "keywords": ["方案", "训练方案", "计划", "提升方案",
                     "生成训练计划", "做训练计划", "出个训练计划",
                     "给个方案", "训练建议"],
        "steps": ["agent1.py", "agent2.py", "agent3.py"],
        "desc": "清洗 + 评分 + 四周训练计划",
    },
    "narrative": {
        "name": "生成解读文案",
        "keywords": ["文案", "解读", "大模型", "生成解释", "生成文字",
                     "通俗解释", "人话"],
        "steps": ["agent4_narrative.py"],
        "desc": "用大模型把分析结果写成学生能看懂的话",
    },
    "report": {
        "name": "生成异常校验报告",
        "keywords": ["报告", "word", "文档", "异常报告", "校验报告"],
        "steps": ["agent1.py", "make_quality_report.py"],
        "desc": "清洗 + 生成 Word 版异常校验报告",
    },
    "review": {
        "name": "导出待审核清单",
        "keywords": ["待审核", "审核", "异常清单", "导出问题", "人工审核",
                     "异常记录", "导出异常", "问题记录", "人工看"],
        "steps": ["agent1.py", "export_review.py"],
        "desc": "清洗 + 导出需人工确认的记录（Excel）",
    },
    "full": {
        "name": "全流程",
        "keywords": ["全流程", "全部", "全都", "一键", "跑一遍", "完整",
                     "从头", "所有"],
        "steps": ["agent1.py", "agent2.py", "agent2b_trend.py",
                  "export_review.py", "agent3.py", "export_frontend.py",
                  "make_quality_report.py"],
        "desc": "清洗 → 评分 → 趋势 → 待审核 → 方案 → 导出前端数据 → 报告",
    },
}

# 查询类：不跑流程，只读已有结果
QUERIES = {
    "count_students": {
        "name": "学生人数",
        "keywords": ["多少学生", "多少人", "几个学生", "学生数", "总人数",
                     "多少同学", "几个人",
                     # 对抗测试补的同义说法
                     "一共几个", "一共多少", "共几个"],
    },
    "grade_dist": {
        "name": "等级分布",
        "keywords": [
                     "等级分布",
                     "及格率",
                     "优秀率",
                     "多少人不及格",
                     "多少不及格",
                     "不及格多少人",
                     "几个不及格",
                     "等级情况",
                     "分布",
                     "挂科",
                     "不及格的比例",
                     "不及格占比",
                     "及格比例"],
    },
    "shortboard": {
        "name": "短板统计",
        "keywords": ["短板", "最差", "哪个项目", "什么项目", "弱项",
                     "哪些项目最", "问题最多", "最弱",
                     # 「及格的人最少」「通过的最少」问的是同一件事
                     "人最少", "最少的人", "及格的最少", "通过的少",
                     "及格率最低", "通过率最低",
                     # 对抗测试补的同义说法
                     "考得差", "考得不好", "得分低"],
    },
    "missing": {
        "name": "缺失情况",
        "keywords": ["缺失", "没测", "漏测", "多少人没", "完整度", "缺测",
                     # 对抗测试补的同义说法
                     "缺数据", "齐不齐", "数据全不全", "有没有缺"],
    },
    "strength": {
        "name": "最强项目",
        # ★ 「哪个项目最好」跟「谁最好」是**完全不同的两件事**：
        #     哪个项目最好 → 项目层面的统计，不涉及任何个人 → 学生也能查
        #     谁最好       → 个人排名，流出去就是排名榜             → 禁止
        #   当初为了禁后者，把「最好」这个词整个封了，结果连前者也答不了 ——
        #   用户问「女生成绩最好的项目」，系统回答的却是「最差的项目」。
        #   删过头了。
        "keywords": ["最好的项目", "最强项目", "哪个项目最好", "什么项目最好",
                     "哪些项目最好", "强项", "优秀率最高", "项目最好",
                     "成绩最好", "哪方面最好", "哪个项目优秀",
                     # 口语里很少带「项目」两个字，这两个更常用
                     "最好的是", "最强的是", "最厉害", "最好的是哪个"],
    },
    "status": {
        "name": "数据状态",
        "keywords": ["状态", "数据情况", "有没有数据", "跑过没有",
                     "生成了吗", "结果在哪"],
    },
    "plan_sample": {
        "name": "训练计划",
        # 把生成好的计划展示出来。
        # 原来「生成训练方案」跑完只输出「√ 全部完成」，用户问「训练计划呢？」
        # —— 干了活不给结果，跟「问怎么样却跑流程」是同一类毛病。
        "keywords": ["训练计划", "看计划", "计划呢", "训练方案是什么",
                     "怎么练", "该怎么练", "练什么", "给个计划"],
    },
    "charts": {
        "name": "查看图表",
        # 「看看图表」不是让你重新画一遍，是让我把已经画好的列出来/打开。
        # 之前这句被当成流程，又跑了 9 秒 —— 纯浪费。
        "keywords": ["图表", "看看图", "看图", "图片", "画的图", "雷达图",
                     "柱状图", "饼图", "图呢", "生成图"],
    },
    "overview": {
        "name": "整体情况",
        # 「怎么样」「如何」这类开放式问法，用户其实想看个概括。
        # 之前没这类意图，规则匹配不到就甩给模型，模型判成「分析评分」，
        # 于是跑了一整条 8 秒的流程 —— 用户等半天什么答案也没得到。
        #
        # ★ 关键词必须带「实质名词」，不能只放「怎么样」「如何」。
        #   实测：「数据状态怎么样」被 overview 抢走（「怎么样」3 分 > 「状态」2 分），
        #   用户想看数据状态却得到了学生概况。
        #   泛问句不该压过明确的名词。
        "keywords": ["成绩怎么样", "成绩如何", "成绩情况", "成绩咋样", "学生成绩",
                     "学生怎么样", "整体", "总体", "概况", "表现",
                     "什么水平", "水平怎么样", "多少分", "平均分",
                     # 对抗测试补的同义说法
                     "啥水平", "水平咋样", "什么档次"],
    },
    "risk": {
        "name": "重点关注学生",
        # 老师最常问的一句 —— 原来规则一个都不命中。
        # ★ 注意关键词别跟 shortboard 的「哪个项目」抢：
        #   这里只收指向「人」的说法。
        "keywords": ["重点关注", "需要关注", "该关注", "风险", "高风险",
                     "哪些孩子", "哪些学生需要", "问题学生", "该管",
                     "要不要盯", "需要盯", "谁需要", "哪些人需要",
                     "重点关注谁", "要盯的"],
    },
    "leverage": {
        "name": "提升空间",
        # 「怎么提分最划算」——这是策略问题，不是统计问题。
        # ★ 必须比 grade_dist 的「及格率」更具体，否则会被抢走：
        #   用户说「想让及格率提高5个点」时，要答的是策略而不是现状。
        # ★ 「怎么提高 / 如何提升」这类泛词**不能放这里** ——
        #   它们跟 plan 流程的关键词撞车，会把「怎么提高引体向上」
        #   这种训练方法问题也拽过来。
        #   这里只收明确带「及格率」或明确问「该抓哪个」的说法。
        "keywords": ["提高及格率", "提升及格率", "及格率提高", "及格率提升",
                     "拉升及格率", "及格率怎么提", "及格率如何提",
                     "该抓哪个", "抓哪个", "最该抓", "优先抓",
                     "性价比", "投入产出", "见效最快", "最有效",
                     "提升空间", "提高几个点"],
    },
    "item_boost": {
        "name": "项目提升建议",
        # 「怎么提升最差的项目的成绩」——问的是**项目整体**怎么练，
        # 不是某个学生。原来这四个字被 plan 流程吃掉，答成个人计划。
        "keywords": ["怎么提升", "怎么提高", "如何提升", "如何提高",
                     "怎么改善", "如何改善", "怎么练", "训练方法",
                     "提升方法", "提高成绩", "提升成绩", "怎么练好",
                     "成绩怎么上", "怎么才能提高"],
    },
    "spread": {
        "name": "偏科识别",
        # 「哪些学生偏科严重」原来模型只能选 risk，答的是风险分层，不对。
        # ★ 复合词比单词分高：「偏科的有多少人」里「多少人」会抢走意图，
        #   加上「多少人偏科」这类长词才能压过它。
        "keywords": ["偏科", "不均衡", "均衡度", "单项拖累", "被拖累",
                     "某项特别差", "严重偏", "哪方面薄弱", "弱项集中",
                     "多少人偏科", "偏科多少人", "偏科的人数",
                     "偏科严重的有多少", "偏科的有", "偏科有多"],
    },
    "corr": {
        "name": "项目相关性",
        # 「哪些项目之间存在相关性」原来规则 0 命中，模型只能从别的意图里挑一个。
        # ★ 关键词只收明确问"关系"的说法，别跟 shortboard 的「哪个项目」抢。
        "keywords": ["相关性", "相关", "关联", "有关系", "没有关系",
                     "相互影响", "互相影响", "项目之间", "哪些项目有关"],
    },
    "trend": {
        "name": "纵向趋势",
        # ★ 这个意图原来**不存在** —— 趋势数据算出来了（65 组），
        #   但 9 个查询里没有一个能读它，用户永远问不到。
        #   「跟上次比呢」「在退步吗」「有没有进步」全都落空。
        #
        # ★ 关键词注意：不能用光秃秃的「对比」——
        #   「男女对比」要被 parse_group_signal 抢走做分性别对比，
        #   这里放「对比」会让两件事打架。所以只收明确指向"时间/先后"的说法。
        "keywords": [
                     "趋势",
                     "退步",
                     "进步",
                     "变好",
                     "变差",
                     "变强",
                     "变弱",
                     "跟上次比",
                     "和上次比",
                     "比上次",
                     "跟上回比",
                     "跟去年比",
                     "和去年比",
                     "比去年",
                     "上一次",
                     "纵向",
                     "复测",
                     "两次成绩",
                     "有没有提高",
                     "有没有变化",
                     "提高了没",
                     "成绩变化",
                     "变化大吗",
                     "上一批",
                     "上一期",
                     "前一批",
                     "上一轮",
                     "跟上一"],
    },
}

# 参数提取：从自然语言里抠出筛选条件
FILTER_PATTERNS = {
    "grade": [
        (r"不及格", "不及格"), (r"及格但|及格", "及格"),
        (r"良好", "良好"), (r"优秀", "优秀"),
    ],
    "gender": [
        (r"男生|男同学|男的|男神", "男"),      # 男神 = 男生 的常见手误
        (r"女生|女同学|女的|女神", "女"),
    ],
    "limit": [
        r"前\s*(\d+)\s*个", r"(\d+)\s*个学生", r"限\s*(\d+)", r"只(?:要|看)\s*(\d+)",
    ],
}


# ================================================================
#  项目名识别（含错别字容错）
# ================================================================
# 用户不会照着字段名念。实测收到过「中因体能拉10个」这种输入
# （想说的是"引体向上拉 10 个"）。所以别名表要覆盖口语说法。
ITEM_QUERY_ALIASES = {
    "引体向上": ["引体向上", "引体", "向上拉", "拉单杠", "单杠", "拉几个",
                 "能拉", "体能拉", "拉"],
    "一分钟仰卧起坐": ["一分钟仰卧起坐", "仰卧起坐", "仰卧", "起坐", "situp"],
    "立定跳远": ["立定跳远", "跳远", "立跳", "跳多远"],
    "50米跑": ["50米跑", "50米", "50m", "五十米", "短跑"],
    "800米跑": ["800米跑", "800米", "800m", "八百米"],
    "1000米跑": ["1000米跑", "1000米", "1000m", "一千米", "一千"],
    "坐位体前屈": ["坐位体前屈", "体前屈", "前屈", "柔韧"],
    "肺活量": ["肺活量", "吹气"],
    "身高": ["身高", "多高"],
    "体重": ["体重", "多重"],
    "BMI": ["bmi", "体质指数", "身体质量指数"],
}

# 比较运算符，长的放前面（"及以上"必须先于"以上"匹配）
THRESHOLD_OPS = [
    ("及以上", ">="), ("或以上", ">="), ("不低于", ">="), ("达到", ">="),
    ("以上", ">="), ("至少", ">="),
    ("及以下", "<="), ("或以下", "<="), ("不超过", "<="), ("不高于", "<="),
    ("以内", "<="), ("分内", "<="), ("秒内", "<="), ("以下", "<="), ("之内", "<="),
    ("超过", ">"), ("大于", ">"), ("高于", ">"), ("多于", ">"),
    ("少于", "<"), ("小于", "<"), ("低于", "<"),
]

OP_TEXT = {">=": "≥", "<=": "≤", ">": ">", "<": "<"}


def find_item(text):
    """在自然语言里找测试项目名，容忍口语和错别字。

    返回 (标准项目名, 命中的别名) 或 (None, None)。
    别名按长度降序尝试，长的优先（避免"拉"抢了"拉单杠"的匹配）。
    """
    best = (None, None, 0)
    low = str(text).lower()
    for item, aliases in ITEM_QUERY_ALIASES.items():
        for a in sorted(aliases, key=len, reverse=True):
            if a.lower() in low:
                if len(a) > best[2]:
                    best = (item, a, len(a))
    return best[0], best[1]


def parse_threshold_query(text):
    """解析「某项目达到某数值的有多少人」。

    例：
      "男生中引体向上拉10个及以上的有多少人"  → 男 · 引体向上 ≥ 10
      "立定跳远超过240的人"                 → 立定跳远 > 240
      "肺活量不到3000的"                    → 肺活量 < 3000   （"不到"要单独处理）

    返回 dict 或 None。
    """
    s = str(text)

    # ① 运算符
    op = None
    for kw, o in THRESHOLD_OPS:
        if kw in s:
            op = o
            break
    if op is None:
        # "不到" 单独处理（"以下"会误命中）
        if "不到" in s:
            op = "<"
        else:
            return None

    # ② 项目
    item, alias = find_item(s)
    if not item:
        return None

    # ③ 数值 —— 必须先把项目名从文本里剔掉
    #    否则 "50米跑达到9秒" 里的 50 会被当成阈值
    rest = s
    for a in sorted(ITEM_QUERY_ALIASES[item], key=len, reverse=True):
        rest = rest.replace(a, " ")
    rest = rest.lower()

    # 时间格式 "4分30秒" 单独处理
    tm = re.search(r"(\d+)\s*分\s*(\d+)\s*秒", rest)
    if tm:
        threshold = int(tm.group(1)) * 60 + int(tm.group(2))
        unit = "秒"
    else:
        # "4分钟" / "4分内" / "5分钟以内" —— 跑步类项目按分钟理解
        tm2 = re.search(r"(\d+(?:\.\d+)?)\s*分(?:钟)?", rest)
        if tm2 and item in ("800米跑", "1000米跑", "50米跑"):
            threshold = float(tm2.group(1)) * 60
            if threshold == int(threshold):
                threshold = int(threshold)
            unit = "秒"
        else:
            nm = re.search(r"(\d+(?:\.\d+)?)", rest)
            if not nm:
                return None
            threshold = float(nm.group(1))
            if threshold == int(threshold):
                threshold = int(threshold)
            unit = ""
            for u in ("个", "次", "厘米", "cm", "秒", "毫升", "ml", "千克", "kg"):
                if u in rest:
                    unit = u
                    break

    return {
        "项目": item,
        "别名": alias,
        "运算符": op,
        "阈值": threshold,
        "单位": unit,
    }


# ================================================================
#  解析
# ================================================================
def parse_by_rules(text):
    """关键词规则解析。返回**所有**命中的意图，按得分降序。

    为什么返回全部而不是只返回一个：
        用户会说复合句 ——「男生成绩最差的项目是什么，有什么训练方法去提升」。
        这句话既是查询（最差项目）又是任务（给训练方法）。
        只返回最像的那一个，就会像之前那样只回答一半。

    得分 = 命中的关键词长度之和，用来排序。
    "全流程" 这种长词天然权重更高，符合直觉。
    """
    s = str(text).strip()

    hits = []

    for key, cfg in QUERIES.items():
        kw = [k for k in cfg["keywords"] if k in s]
        if kw:
            hits.append(("query", key, sum(len(k) for k in kw),
                         "命中查询关键词：%s" % "、".join(kw)))

    for key, cfg in PIPELINES.items():
        kw = [k for k in cfg["keywords"] if k in s]
        if kw:
            hits.append(("pipeline", key, sum(len(k) for k in kw),
                         "命中流程关键词：%s" % "、".join(kw)))

    hits.sort(key=lambda x: -x[2])
    return hits


def _llm_health():
    """查一下模型是否可用，供「没听懂」时解释原因用。"""
    try:
        sys.path.insert(0, os.path.join(BASE, "libs"))
        import llm
        return llm.health()
    except Exception as e:
        return False, "无法加载模型接入层：%s" % e


def parse_by_llm(text):
    """规则拿不准时，问模型。严格限制只能从给定意图里选。"""
    try:
        import llm
    except Exception:
        return None, None, "无法加载 llm 模块"

    ok, _ = llm.health()
    if not ok:
        return None, None, "模型不可用"

    options = {**{k: v["name"] for k, v in PIPELINES.items()},
               **{k: v["name"] for k, v in QUERIES.items()},
               "unknown": "无法判断"}

    # 提示词按行拼。用 chr(10) 而不是反斜杠 n —— 后者在多层脚本里容易被
    # 当成换行，把字符串字面量撕碎（已经踩过）。
    sys_lines = [
        "你是体测数据分析系统的调度中枢。",
        "把用户的话归类到下面某个意图，只输出 JSON。",
        "可选意图（key: 含义）:",
    ]
    sys_lines += ["- %s: %s" % (k, v) for k, v in options.items()]
    sys_lines += [
        "",
        '输出格式：{"意图": "上面某个 key", "理由": "不超过20字"}',
        "判断要点：",
        "· 【最重要】先判断用户是在问问题还是要你去做事：",
        "  - 问问题（怎么样、多少、哪个、是什么、为什么、吗、呢、谁）→ 选查询类",
        "  - 要你做事（跑一下、生成、导出、清洗、重新来）→ 选流程类",
        "· 注意：问「成绩怎么样」「情况如何」属于查询（overview），不是让你重新跑流程，数据已经算好了直接读结果",
        "· 【第二重要】拿不准就选 unknown。宁可说不知道，也不要为了凑答案硬选一个。",
        "  下面这些一律选 unknown：",
        "  - 问预测（「练一个月能提高多少」「明年会怎么样」）—— 没有训练记录，预测不了",
        "  - 问外部对比（「跟国家标准比差多少」「比其他学校怎么样」）—— 没有对照数据",
        "  - 问原因（「为什么这么差」）—— 除非他在追问上一轮结果",
        "  - 和体测数据无关的话（天气、写论文、闲聊）",
        "· 【特别注意】流程类会**真的执行任务**（跑清洗、跑分析、生成方案，要几十秒）。",
        "  只有用户**明确要求去做**时才选流程类；只是问问题绝不能选流程。",
        "· 问数量和比例 → count_students / grade_dist",
        "· 问哪个项目最差、哪些项目弱 → shortboard",
        "· 完全无关的话 → unknown",
    ]
    system = chr(10).join(sys_lines)

    obj, meta = llm.chat_json(
        [{"role": "system", "content": system},
         {"role": "user", "content": text}],
        ["意图"], max_tokens=120, retry=1)

    if not obj:
        return None, None, meta.get("error", "模型未返回")
    key = str(obj.get("意图", "")).strip()
    if key not in options:
        return None, None, "模型返回了不在选项里的意图：%s" % key

    kind = "query" if key in QUERIES else ("pipeline" if key in PIPELINES else None)
    return kind, key, obj.get("理由", "")


def parse_group_signal(text):
    """判断用户是不是要「分组对比」而不是筛单一性别。

    ★ 为什么需要
      「男女生那个项目最差」原来被认成「女生」—— 因为「女生」是「男女生」
      的子串，正则直接命中了。结果只统计女生，男生那边直接丢了。

      这类说法（男女生 / 男女 / 男生和女生 / 分别看）表达的是
      **两边都要、分开列出来**，不是一个筛选条件。

    返回 "gender" 或 None。
    """
    s = str(text)
    # 同时提到男女 → 分组
    if re.search(r"男女生|男生女生|男女|男和女|男生和女生|男生与女生|"
                 r"男生\s*[、,，]\s*女生|男女同学|男生跟女生|"
                 r"哪个性别|男生还是女生|男生女生谁|谁更", s):
        return "gender"
    # 「分别看」「分开看」「对比一下」
    if re.search(r"分别|分开看|各自|对比", s) and re.search(r"男|女", s):
        return "gender"
    return None


def extract_filters(text):
    """从自然语言里抠筛选条件。"""
    s = str(text)
    f = {}
    # ★ 有分组信号（男女生/男女）时**不抽性别** ——
    #   否则「男女生」里的「女生」会被抽成 gender=女，男生那边直接丢掉。
    _grp = parse_group_signal(s)
    for k, pats in FILTER_PATTERNS.items():
        if k == "limit":
            for p in pats:
                m = re.search(p, s)
                if m:
                    f["limit"] = int(m.group(1))
                    break
        else:
            for pat, val in pats:
                if re.search(pat, s):
                    f[k] = val
                    break
    if _grp:
        # 分组对比要的是"两边都看"，不该被当成筛掉一边
        f.pop("gender", None)
    return f


# ================================================================
#  查询实现
# ================================================================
# 结果文件路径 → 逻辑名。让 load_json 认得出"这是在读分析结果"，
# 从而能走 ResultSource（本地 JSON 或 PostgreSQL）。
_RESULT_BY_PATH = {}


def _init_result_paths():
    _RESULT_BY_PATH.update({
        os.path.abspath(ANALYSIS):   "analysis",
        os.path.abspath(TREND):      "trend",
        os.path.abspath(PLANS):      "plans",
        os.path.abspath(NARRATIVE):  "narrative",
    })


def load_json(path, quiet=False):
    """读 JSON。失败时说明原因，不再静默返回 None。

    ★ 如果 path 是已知的分析结果文件，就走 datasource 的统一读入口：
      FITNESS_SINK=pg 时结果只写进数据库、本地没有文件，
      直接 open() 必然 FileNotFoundError。
      走 ResultSource 就两边都能读。

    其它路径（模板、配置等）维持原来的本地读法。
    """
    if not _RESULT_BY_PATH:
        _init_result_paths()
    name = _RESULT_BY_PATH.get(os.path.abspath(path))
    if name:
        try:
            import datasource
            data = datasource.load_result(name)
            if data is not None:
                return data
        except Exception:
            pass
        # 结果源里没有 → 继续往下走本地读法（保持原来的报错信息）

    if not os.path.exists(path):
        if not quiet:
            print("  [!] 文件不存在：%s" % path)
        return None
    try:
        with open(path, encoding="utf-8") as fp:
            return json.load(fp)
    except json.JSONDecodeError as e:
        if not quiet:
            print("  [!] JSON 格式损坏：%s（%s）" % (os.path.basename(path), e))
        return None
    except OSError as e:
        if not quiet:
            print("  [!] 读取失败：%s（%s）" % (os.path.basename(path), e))
        return None
    except Exception as e:
        if not quiet:
            print("  [!] 未知错误：%s（%s）" % (os.path.basename(path), e))
        return None


def apply_student_filters(students, filters):
    """按自然语言里抠出来的条件筛选学生。

    以前这里是空的：用户问「男生成绩最差的项目」，
    系统拿全体数据回答，答案对但不回答问题 —— 这就是 bug。
    """
    out = list(students)
    if filters.get("gender"):
        g = filters["gender"]
        out = [s for s in out if str(s.get("性别", "")) == g]
    if filters.get("grade"):
        gr = filters["grade"]
        out = [s for s in out if str(s.get("等级", "")) == gr]
    return out


def filter_label(filters):
    """把筛选条件写成人话，放在标题里，让用户知道答案是基于哪批人"""
    parts = []
    if filters.get("grade"):
        parts.append(filters["grade"])
    if filters.get("gender"):
        parts.append(filters["gender"] + "生")
    return " · ".join(parts)


def do_overview(filters=None):
    """回答「某群体的成绩怎么样」——一眼能看完的概括。

    这是最常被问、也最该被秒答的问题。之前没有这个意图，
    规则匹配不到就交给模型，模型判成「分析评分」，
    跑了一整条流程（8 秒）却什么答案都不给 —— 用户自然觉得系统「呆」。
    """
    filters = filters or {}
    ana = load_json(ANALYSIS)
    if not ana:
        return "× 还没有分析结果。先说「分析一下」跑一遍。"

    all_st = ana.get("students") or []
    students = apply_student_filters(all_st, filters)
    if not students:
        return "【%s】没有符合条件的学生。" % (filter_label(filters) or "全体")

    n = len(students)
    from collections import Counter
    grades = Counter(s.get("等级", "未知") for s in students)
    passed = grades.get("优秀", 0) + grades.get("良好", 0) + grades.get("及格", 0)
    rated = n - grades.get("无法评定", 0)

    # 各项目不及格率（分母只算有该项成绩的人）
    tot, bad = {}, {}
    for s in students:
        for proj, d in (s.get("明细") or {}).items():
            if d.get("score") is None:
                continue
            tot[proj] = tot.get(proj, 0) + 1
            if d["score"] < 60:
                bad[proj] = bad.get(proj, 0) + 1

    rates = [(p, bad.get(p, 0) * 100.0 / max(1, tot[p]))
             for p in tot if tot[p] >= 10]        # 样本太小的项目不参与排名
    rates.sort(key=lambda x: -x[1])

    scores = [s["总分"] for s in students if s.get("总分") is not None]

    title = filter_label(filters) or "全体学生"
    L = ["【%s · 整体情况】" % title, ""]
    L.append("  人数       %d 人" % n)

    parts = ["%s %d" % (k, grades[k]) for k in
             ("优秀", "良好", "及格", "不及格", "无法评定") if grades.get(k)]
    L.append("  等级       " + "  ·  ".join(parts))

    if rated:
        L.append("  及格率     %.1f%%（%d / %d 人可评定）"
                 % (passed * 100.0 / rated, passed, rated))
    if scores:
        scores.sort()
        L.append("  平均分     %.1f（中位 %g，最高 %g，最低 %g）"
                 % (sum(scores) / len(scores), scores[len(scores) // 2],
                    scores[-1], scores[0]))

    if rates:
        L.append("")
        L.append("  最弱项目   %s（%.1f%% 不及格）"
                 % (rates[0][0], rates[0][1]))
        if len(rates) > 1:
            L.append("  次弱       %s（%.1f%% 不及格）"
                     % (rates[1][0], rates[1][1]))
        L.append("  最强项目   %s（%.1f%% 不及格）"
                 % (rates[-1][0], rates[-1][1]))

        # ★ BMI 常年是「最强项目」，但那不代表学生体型好。
        #   国标的 BMI 评分区间给得很宽（正常范围 15.4~22.9 都给 100 分），
        #   所以除非明显消瘦或肥胖，几乎都得满分。
        #   不解释的话老师会误以为「体质不错」，而实际短板全在别处。
        if rates[-1][0] == "BMI" and rates[-1][1] < 5:
            L.append("             （BMI 评分区间本身很宽，不及格率低不代表体型好）")

    if grades.get("无法评定"):
        L.append("")
        L.append("  另有 %d 人评不出等级（数据不完整或性别缺失）。"
                 % grades["无法评定"])
    return "\n".join(L)


def shortboard_rows(students):
    """算各项目不及格情况，按**不及格率**降序。

    ★ 为什么按比率不按人数：各项目分母不同（50米跑 2189 人、
      800米跑 1985 人），按人数会把分母大的项目高估。
    """
    cnt, tot = {}, {}
    for s in students:
        for proj, d in (s.get("明细") or {}).items():
            sc = d.get("score")
            if sc is None:
                continue
            tot[proj] = tot.get(proj, 0) + 1
            if sc < 60:
                cnt[proj] = cnt.get(proj, 0) + 1
    rows = [(p, cnt.get(p, 0), tot[p]) for p in tot]
    rows.sort(key=lambda x: -x[1] * 1.0 / max(1, x[2]))
    return rows


def do_grouped(key, filters=None):
    """分组对比：男生 / 女生 各跑一遍，并列展示 + 给结论。

    ★ 为什么要有这个
      「男女生那个项目最差」原来被认成「女生」——「女生」是「男女生」的
      子串，正则直接命中，男生那边整个丢了。
      但这类说法表达的是**两边都要、分开看**，不是筛选条件。

      所以这里按性别分组跑两遍。shortboard 额外给一句对比结论，
      其它查询就把两边结果并排列出来。
    """
    filters = filters or {}
    base = {k: v for k, v in filters.items()
            if k != "gender" and not str(k).startswith("__")}

    ana = load_json(ANALYSIS)
    if not ana:
        return ("× 还没有分析结果。先说「分析一下」。")
    all_stu = ana.get("students") or []

    groups = []
    for g, label in (("男", "男生"), ("女", "女生")):
        qf = {**base, "gender": g}
        try:
            stu = apply_student_filters(all_stu, qf)
        except Exception:
            stu = [x for x in all_stu if x.get("性别") == g]
        groups.append((g, label, stu))

    # ---- 短板对比：额外给结论 ----
    if key == "shortboard":
        L = ["【短板统计 · 分性别对比】"]
        worst_by = {}
        for g, label, stu in groups:
            rows = shortboard_rows(stu)
            L.append("")
            L.append("  %s（%d 人）" % (label, len(stu)))
            if not rows:
                L.append("    （没有数据）")
                continue
            top = max(1, rows[0][1] * 1.0 / max(1, rows[0][2]))
            for proj, n, tot_p in rows:
                rate = n * 100.0 / max(1, tot_p)
                L.append("    %-14s %5d / %-5d（%5.1f%%）%s"
                         % (proj, n, tot_p, rate,
                            "█" * int(rate * 25 / max(1, top * 100))))
            w = max(rows, key=lambda x: x[1] * 1.0 / max(1, x[2]))
            worst_by[label] = (w[0], w[1] * 100.0 / max(1, w[2]), w[1], w[2])
        L.append("")
        if len(worst_by) == 2:
            a, b = worst_by["男生"], worst_by["女生"]
            if a[0] == b[0]:
                L.append("  结论：男女最弱的都是「%s」（男生 %.1f%%、女生 %.1f%%）。"
                         % (a[0], a[1], b[1]))
            else:
                L.append("  结论：男生最弱是「%s」（%.1f%% 不及格），"
                         "女生最弱是「%s」（%.1f%% 不及格）。"
                         % (a[0], a[1], b[0], b[1]))
        return chr(10).join(L)

    # ---- 其它查询：两边分别跑，并排展示 ----
    L = ["【分性别对比】"]
    for g, label, stu in groups:
        L.append("")
        L.append("  ── %s ──" % label)
        try:
            sub = do_query(key, {**base, "gender": g})
        except Exception as e:
            sub = "（出错：%s）" % e
        for ln in str(sub).split(chr(10)):
            L.append("  " + ln if ln.strip() else "")
    return chr(10).join(L)


def do_trend_query(filters=None):
    """纵向趋势：两次体测之间，成绩变了多少。

    ★ 三条必须守住的约束

      ① 必须把「间隔不足」的警告写在最前面
         实测：65 组配对，间隔中位数只有 6 天（1~21 天），
         **全部不到一个训练周期（28 天）**。
         这种情况下「52 组进步」不能解释成"训练有效果" ——
         可能只是测量波动、复测熟悉度。
         不写清楚就是在误导老师。

      ② 不展示个人明细
         趋势详情里有姓名和学号。中控会被学生用到，
         展示个人就等于给排行榜。所以只出聚合。

      ③ 数字全部来自 trend.json，不自己重算
         分析层已经算好了变化量、百分比、趋势判定，这里只做汇总。
    """
    t = load_json(TREND, quiet=True)
    if not t:
        return ("× 还没有趋势数据。\n"
                "  说「分析一下」跑一遍（趋势是其中一步）。")

    details = t.get("details") or []
    meta = t.get("meta") or {}
    summ = t.get("summary") or {}
    if not details:
        return ("× 趋势文件是空的：没有任何学生有 ≥2 次体测记录。\n"
                "  纵向趋势需要同一个人被测过两次以上。")

    # ---- 筛选 ----
    f = filters or {}
    rows = details
    if f.get("gender"):
        sub = [x for x in rows if x.get("性别") == f["gender"]]
        if sub:
            rows = sub
    if not rows:
        return "× 按这个筛选条件，没有可对比的两次记录。"

    from collections import Counter
    n_stu = len({x.get("学号") for x in rows if x.get("学号")})
    dist = Counter(x.get("趋势") for x in rows)
    gaps = sorted(x.get("间隔天数") or 0 for x in rows)
    med_gap = gaps[len(gaps) // 2] if gaps else 0
    min_gap, max_gap = (gaps[0], gaps[-1]) if gaps else (0, 0)
    min_need = meta.get("min_meaningful_gap_days") or 28
    enough = sum(1 for x in rows if x.get("间隔是否足够"))

    L = ["【纵向趋势】"]
    if f.get("gender"):
        L.append("  （只看%s）" % ("男生" if f["gender"] == "男" else "女生"))
    L.append("")

    # ---- 警告前置：这是这个查询最重要的部分 ----
    if enough == 0:
        L.append("  ⚠ 先说清楚：%d 组复测，两次间隔中位数 %d 天（%d~%d 天），"
                 % (len(rows), med_gap, min_gap, max_gap))
        L.append("     全部不到一个训练周期（%d 天）。" % min_need)
        L.append("     所以下面说的是「两次测量之间数据变了多少」，")
        L.append("     不能当成训练效果 —— 短期波动和复测熟悉度都会影响。")
        L.append("")

    # ---- 样本 ----
    L.append("  样本      %d 名学生有 ≥2 次记录，共 %d 组配对" % (n_stu, len(rows)))
    L.append("  分布      进步 %d · 退步 %d · 持平 %d"
             % (dist.get("进步", 0), dist.get("退步", 0), dist.get("持平", 0)))

    # ---- 按项目 ----
    by_proj = {}
    for x in rows:
        p = x.get("项目") or "?"
        by_proj.setdefault(p, []).append(x.get("趋势"))
    if len(by_proj) > 1:
        L.append("")
        L.append("  按项目（组数 / 进步 退步 持平 / 进步占比）：")
        items = sorted(by_proj.items(), key=lambda kv: -len(kv[1]))
        for p, ts in items:
            c = Counter(ts)
            n = len(ts)
            adv = c.get("进步", 0)
            L.append("    %-14s %3d 组   %2d进 %2d退 %2d平   %3.0f%%"
                     % (p, n, adv, c.get("退步", 0), c.get("持平", 0),
                        adv * 100.0 / max(1, n)))

    # ---- 结论 ----
    L.append("")
    if enough == 0:
        L.append("  结论：目前的数据支持不了「体质在变好还是变差」的判断。")
        L.append("        要评估训练效果，需要间隔 ≥%d 天的两次体测。" % min_need)
        if summ.get("gap_days"):
            L.append("        （现有 %d 组里，间隔够的只有 %d 组）"
                     % (len(rows), enough))
    else:
        L.append("  结论：%d 组间隔达到 %d 天，可以用于评估训练效果。"
                 % (enough, min_need))
        c = Counter(x.get("趋势") for x in rows if x.get("间隔是否足够"))
        L.append("        其中进步 %d 组、退步 %d 组、持平 %d 组。"
                 % (c.get("进步", 0), c.get("退步", 0), c.get("持平", 0)))
    return chr(10).join(L)


def _students_with_detail(filters=None):
    """取学生列表并应用筛选。趋势/风险/杠杆三个查询共用。"""
    ana = load_json(ANALYSIS, quiet=True)
    if not ana:
        return None
    S = ana.get("students") or []
    f = filters or {}
    if f.get("gender"):
        sub = [s for s in S if s.get("性别") == f["gender"]]
        if sub:
            S = sub
    if f.get("grade"):
        sub = [s for s in S if s.get("等级") == f["grade"]]
        if sub:
            S = sub
    return S


def _n_short(s):
    return len(s.get("短板") or [])


def do_risk_query(filters=None):
    """哪些学生需要重点关注。

    ★ 核心是把两件事分开 —— 这是老师最容易搞混的：

        评不出等级（无法评定）  →  数据不全，该「补测」
        评出来了但不及格        →  体质问题，该「练」

      实测：251 人「无法评定」**全部**是因为已测权重不足 60%
      （1 项 163 人、0 项 11 人、2 项 39 人…），
      跟体质好坏没关系。

      如果不分开说，老师会以为这几百人身体差，其实是没有数据。
    """
    S = _students_with_detail(filters)
    if S is None:
        return "× 还没有分析结果。先说「分析一下」。"
    N = len(S)
    if not N:
        return "× 按这个条件没有学生。"

    # 分成「数据不全」和「评得出来」两堆
    incomplete, rest = [], []
    for s in S:
        (incomplete if (s.get("已测权重") or 0) < 60 else rest).append(s)

    hi = [s for s in rest if _n_short(s) >= 3]
    mid = [s for s in rest if _n_short(s) == 2]
    low = [s for s in rest if _n_short(s) == 1]
    ok = [s for s in rest if _n_short(s) == 0]

    from collections import Counter

    def pct(n):
        return n * 100.0 / max(1, N)

    L = ["【需要关注的学生】"]
    if filters and filters.get("gender"):
        L.append("  （只看%s）" % ("男生" if filters["gender"] == "男" else "女生"))
    L.append("")
    L.append("  按「该补测」还是「该练」分开看（共 %d 人）：" % N)
    L.append("")

    if incomplete:
        L.append("  ① 数据不全 —— 该补测，不是体质问题   %4d 人（%4.1f%%）"
                 % (len(incomplete), pct(len(incomplete))))
        proj_cnt = Counter(s.get("已测项目数") for s in incomplete)
        detail = "  ".join("%s项 %d人" % (k, v)
                           for k, v in sorted(proj_cnt.items(), key=lambda x: str(x[0])))
        L.append("     已测项目数：%s" % detail)
        L.append("     已测权重不足 60%，所以评不出等级。")
        L.append("     先安排补测，否则连「他到底行不行」都不知道。")
        L.append("")

    L.append("  ② 高风险 —— 3 项以上短板           %4d 人（%4.1f%%）"
             % (len(hi), pct(len(hi))))
    L.append("  ③ 中风险 —— 2 项短板               %4d 人（%4.1f%%）"
             % (len(mid), pct(len(mid))))
    L.append("  ④ 需关注 —— 1 项短板               %4d 人（%4.1f%%）"
             % (len(low), pct(len(low))))
    L.append("  ⑤ 无短板                           %4d 人（%4.1f%%）"
             % (len(ok), pct(len(ok))))

    # 高风险的共同短板 —— 这才是老师能下手的地方
    if hi:
        c = Counter()
        for s in hi:
            for x in (s.get("短板") or []):
                c[x.get("项目")] += 1
        L.append("")
        L.append("  高风险（%d 人）最集中的短板：" % len(hi))
        for p, n in c.most_common(4):
            L.append("    %-14s %4d 人（%3.0f%%）"
                     % (p, n, n * 100.0 / max(1, len(hi))))

    L.append("")
    focus = len(hi) + len(mid)
    L.append("  结论：真正要盯的是 ②+③ 共 %d 人（%.0f%%）。"
             % (focus, pct(focus)))
    if incomplete:
        L.append("        ① 那 %d 人先补测 —— 不是练的问题，是没数据。"
                 % len(incomplete))
    return chr(10).join(L)


def do_leverage_query(filters=None):
    """想提高及格率，最该抓哪个项目（投入产出）。

    ★ 思路
      不是问「哪个项目最差」，而是问「动哪个最划算」。

      做法：把不及格的人按「差多少分能过线」分桶，
      差得少的先救 —— 每救一个，及格率就涨一点。

      然后看这批临界生最普遍的短板是哪个项目 ——
      那就是投入产出最高的抓手。

      为什么不用「最差的项目」当答案：
        800米跑不及格率 51.8% 最高，但它的分母只有 1985 人
        （只有能跑的人才测），而且有氧能力提升慢。
        而临界生里 50米跑 占 66%，是技术动作型，短期就能见效。
        「最差」和「最划算」不是同一件事。
    """
    S = _students_with_detail(filters)
    if S is None:
        return "× 还没有分析结果。先说「分析一下」。"
    N = len(S)
    if not N:
        return "× 按这个条件没有学生。"

    from collections import Counter

    fail = [s for s in S if s.get("等级") == "不及格"]
    passed = sum(1 for s in S if s.get("等级") in ("及格", "良好", "优秀"))
    noeval = sum(1 for s in S if s.get("等级") == "无法评定")
    cur_rate = passed * 100.0 / N

    L = ["【提高及格率该抓哪里】"]
    if filters and filters.get("gender"):
        L.append("  （只看%s）" % ("男生" if filters["gender"] == "男" else "女生"))
    L.append("")
    L.append("  当前      %d 人里 %d 人及格及以上，及格率 %.1f%%"
             % (N, passed, cur_rate))
    if noeval:
        L.append("           另有 %d 人评不出等级（数据不全，不计入及格率分母口径）"
                 % noeval)
    if not fail:
        L.append("")
        L.append("  没有不及格的学生，不需要提升。")
        return chr(10).join(L)

    L.append("  不及格    %d 人" % len(fail))
    L.append("")
    L.append("  按「差多少分能过线」分桶（这是性价比的关键）：")

    buckets = [(0, 1, "差 0~1 分"), (1, 5, "差 1~5 分"),
               (5, 10, "差 5~10 分"), (10, 20, "差 10~20 分"),
               (20, 999, "差 20 分以上")]
    rows = []
    for lo, hi2, label in buckets:
        grp = [s for s in fail if lo <= 60 - (s.get("总分") or 0) < hi2]
        if grp:
            rows.append((label, grp, len(grp)))
    # 按人数降序展示（最值得动的排前面）
    for label, grp, n in rows:
        gain = n * 100.0 / N
        newr = cur_rate + gain
        mark = ""
        if label == "差 1~5 分":
            mark = "   ← 性价比最高"
        L.append("    %-14s %4d 人   全拉过线 → 及格率 %.1f%%（+%.1f）%s"
                 % (label, n, newr, gain, mark))

    # 免费午餐不存在：说明要多少人
    L.append("")
    L.append("  换算     提高 1 个点约需 %.0f 人过线；提高到 75%% 需 %d 人"
             % (N / 100.0, max(0, int(N * 0.75) - passed)))

    # 临界生（差 1~5 分）的共同短板
    near = [s for s in fail if 1 <= 60 - (s.get("总分") or 0) < 5]
    if near:
        c = Counter()
        for s in near:
            for x in (s.get("短板") or []):
                c[x.get("项目")] += 1
        L.append("")
        L.append("  ★ 差 1~5 分这 %d 人（最容易救）最普遍的短板：" % len(near))
        for p, n in c.most_common(4):
            L.append("    %-14s %4d 人（%3.0f%%）"
                     % (p, n, n * 100.0 / max(1, len(near))))
        L.append("")
        L.append("  结论：想快速见效，优先抓「%s」和「%s」——"
                 % (c.most_common(2)[0][0] if len(c) > 1 else c.most_common(1)[0][0],
                    c.most_common(2)[1][0] if len(c) > 1 else "（无）"))
        L.append("        它们在这批临界生里最普遍，都不是靠体能底子，")
        L.append("        而是技术动作，短期训练就能见效。")
        L.append("        抓好这批人的 4 成，及格率就能上一个台阶。")
    return chr(10).join(L)


def do_corr_query(filters=None):
    """项目相关性 —— 模板兜底（模型不可用时用）。"""
    ana = load_json(ANALYSIS, quiet=True)
    if not ana:
        return "× 还没有分析结果。先说「分析一下」。"
    facts = _answer.build_facts("corr", ana, None, filters)
    if not facts:
        return ("× 算不出相关性：有效样本不足 50 人，或者有效项目少于 2 个。")

    L = ["【项目相关性】", ""]
    L.append("  样本 %d 名学生（各项得分两两配对）" % facts.get("样本学生数"))
    L.append("  %s" % facts.get("相关系数阈值"))
    L.append("")
    pairs = facts.get("项目对") or []
    if not pairs:
        L.append("  没有发现 |r| ≥ 0.2 的项目组合 —— 各项目基本独立。")
    else:
        L.append("  项目对（相关系数 / 配对样本 / 强度）：")
        for x in pairs:
            L.append("    %-12s ↔ %-12s  r=%+.2f  n=%4d  %s"
                     % (x["项目A"], x["项目B"], x["相关系数"],
                        x["配对样本数"], x["强度"]))
    diff = facts.get("性别项目差异") or {}
    only_m = diff.get("只有男生考的项目") or []
    only_f = diff.get("只有女生考的项目") or []
    if only_m or only_f:
        L.append("")
        if only_m:
            L.append("  只有男生考：%s" % "、".join(only_m))
        if only_f:
            L.append("  只有女生考：%s" % "、".join(only_f))
        L.append("  所以涉及它们的相关性只在该性别内部成立。")
    L.append("")
    L.append("  相关不等于因果 —— 两项同时好，可能只是同一个基础能力在起作用。")
    return chr(10).join(L)


def do_spread_query(filters=None):
    """偏科识别 —— 模板兜底。"""
    ana = load_json(ANALYSIS, quiet=True)
    if not ana:
        return "× 还没有分析结果。先说「分析一下」。"
    facts = _answer.build_facts("spread", ana, None, filters)
    if not facts:
        return "× 有效样本不足，算不出偏科分布。"

    L = ["【偏科识别】", ""]
    L.append("  共 %d 人。按「有没有短板、整体达不达标」分：" % facts["总人数"])
    for k, v in facts["分类"].items():
        L.append("    %-30s %4d 人（%4.1f%%）" % (k, v["人数"], v["占比"]))

    drag = facts["分类"].get("整体及格但有单项不及格（被单项拖累）") or {}
    if drag.get("人数"):
        L.append("")
        L.append("  ★ 最该抓的是「被单项拖累」这 %d 人 ——" % drag["人数"])
        L.append("    总分够了，就卡在一个项目上。补这一项就能上台阶。")
        L.append("    他们的短板集中：")
        for x in facts.get("被拖累群体的短板集中情况") or []:
            L.append("      %-14s %4d 人（%4.1f%%）"
                     % (x["项目"], x["人数"], x["占该批比例"]))
    L.append("")
    L.append("  口径：" + "；".join(facts.get("口径说明") or []))
    return chr(10).join(L)


def do_item_boost_query(filters=None):
    """项目层面的提升建议 —— 模板兜底。"""
    ana = load_json(ANALYSIS, quiet=True)
    if not ana:
        return "× 还没有分析结果。先说「分析一下」。"
    facts = _answer.build_facts("item_boost", ana, None, filters,
                                load_json(PLANS, quiet=True))
    if not facts:
        return "× 没有可分析的项目数据。"

    L = ["【项目提升建议】", ""]
    L.append("  男女生考的项目不同，必须分开看：")
    for x in (facts.get("必须逐个覆盖（每个性别一段，一个都不能漏）") or []):
        L.append("    %s最差：%s（%.1f%% 不及格，%d / %d 人）"
                 % (x["性别"], x["最差项目"], x["不及格率"],
                    x["不及格人数"], x["有效人数"]))

    prog = facts.get("这些项目在动作库里的通用练法") or {}
    if prog:
        L.append("")
        L.append("  该项目通用练法：")
        for k, v in prog.items():
            if k.endswith("_要点") or k.endswith("_方向"):
                continue
            if isinstance(v, dict) and v.get("重度"):
                L.append("    %s（重度组）：" % k)
                for a in v["重度"][:4]:
                    L.append("      · %s" % a)
    for k, v in prog.items():
        if k.endswith("_要点") and isinstance(v, str):
            L.append("    要点：%s" % v)
    L.append("")
    L.append("  注：这是**项目层面**的建议，不是某个学生的计划。")
    L.append("      想看具体某个孩子的，说「训练计划呢」。")
    return chr(10).join(L)


def do_query(key, filters=None):
    """只读已有结果，不改任何文件。"""
    filters = filters or {}

    # ★ 「及格率」「不及格人数」里的「及格/不及格」是**主题词**，不是筛选条件。
    #   如果不剔掉，问「想让及格率提高5个点」会被筛成「只看及格的人」，
    #   算出来「2317 人里 2317 人及格，及格率 100%」—— 完全是废话。
    #   这跟「多少人不及格」是同一类毛病，只是这次踩在新增的查询上。
    _AGG_KEYS = ("trend", "risk", "leverage", "grade_dist", "overview",
                 "shortboard", "missing", "strength")
    if key in _AGG_KEYS and filters.get("grade"):
        filters = {k: v for k, v in filters.items() if k != "grade"}

    # ★ 趋势查询要在读 analysis 之前分流 ——
    #   它只依赖 trend.json，没有 analysis 也应该能答
    #   （虽然实际上趋势是分析流程的一部分，两者总是一起存在）。
    if key == "trend":
        return do_trend_query(filters)

    if key == "corr":
        return do_corr_query(filters)

    if key == "spread":
        return do_spread_query(filters)

    if key == "item_boost":
        return do_item_boost_query(filters)

    if key == "risk":
        return do_risk_query(filters)

    if key == "leverage":
        return do_leverage_query(filters)

    ana = load_json(ANALYSIS)

    if key == "overview":
        return do_overview(filters)

    if key == "charts":
        return do_charts_query(filters)

    if key == "plan_sample":
        return show_plan_sample(filters)

    if key == "status":
        L = ["【数据状态】"]
        for label, path in (("清洗宽表", WIDE), ("分析结果", ANALYSIS),
                            ("纵向趋势", TREND), ("训练方案", PLANS),
                            ("模型文案", NARRATIVE)):
            if os.path.exists(path):
                mt = time.strftime("%m-%d %H:%M", time.localtime(os.path.getmtime(path)))
                size = os.path.getsize(path) / 1024.0
                L.append("  √ %-8s 已生成（%s，%.0f KB）" % (label, mt, size))
            else:
                L.append("  × %-8s 未生成" % label)
        if ana:
            L.append("")
            L.append("  学生数：%d" % len(ana.get("students") or []))
        return "\n".join(L)

    if not ana:
        return ("× 还没有分析结果。\n"
                "  先说「分析一下」跑一遍，或者检查数据目录是否正确：\n"
                "  $env:FITNESS_RAW_DIR = \"你的数据目录\"")

    students = ana.get("students") or []
    n_all = len(students)

    # ★ 等级分布查询不能按等级筛选 —— 那会变成循环论证。
    #   「多少人不及格」里的"不及格"是在问什么，不是筛选条件；
    #   如果拿它筛完只剩 951 人，再统计这 951 人的等级分布，
    #   答案永远是「不及格 100%」，等于没回答。
    #   性别筛选仍然有效（「男生多少人不及格」是有意义的）。
    qf = dict(filters or {})
    if key == "grade_dist":
        qf.pop("grade", None)

    if qf:
        students = apply_student_filters(students, qf)
        filt_note = "（筛选：%s，%d / %d 人）" % (
            filter_label(qf), len(students), n_all)
    else:
        filt_note = "（%d 人）" % n_all

    if key == "count_students":
        dates = set(s.get("测试日期", "") for s in students)
        genders = {}
        for s in students:
            genders[s.get("性别", "?")] = genders.get(s.get("性别", "?"), 0) + 1
        L = ["【学生人数】%s" % filt_note, "  %d 人（%d 次体测，%d 条记录）"
             % (len(students), len(dates), len(students))]
        L.append("  性别：" + "、".join("%s %d 人" % (k, v)
                                       for k, v in sorted(genders.items())))
        return "\n".join(L)

    if key == "grade_dist":
        cnt = {}
        for s in students:
            g = s.get("等级", "未知")
            cnt[g] = cnt.get(g, 0) + 1
        total = max(1, len(students))
        order = ["优秀", "良好", "及格", "不及格", "无法评定"]
        L = ["【等级分布】共 %d 人次%s" % (len(students), filt_note)]
        for g in order:
            if g in cnt:
                L.append("  %-6s %5d 人（%5.1f%%）%s"
                         % (g, cnt[g], cnt[g] * 100.0 / total,
                            "█" * int(cnt[g] * 30 / total)))
        for g in cnt:
            if g not in order:
                L.append("  %-6s %5d 人（%5.1f%%）" % (g, cnt[g], cnt[g] * 100.0 / total))
        passed = sum(v for k, v in cnt.items() if k in ("优秀", "良好", "及格"))
        L.append("")
        L.append("  及格及以上：%d 人（%.1f%%）" % (passed, passed * 100.0 / total))
        L.append("  不及格：    %d 人（%.1f%%）"
                 % (cnt.get("不及格", 0), cnt.get("不及格", 0) * 100.0 / total))
        return "\n".join(L)

    if key == "strength":
        # 「哪个项目最好」——按不及格率从低到高排，正好是短板统计的反面。
        # 只看聚合比例，不涉及任何个人，所以不限身份。
        cnt, tot = {}, {}
        for s in students:
            for proj, d in (s.get("明细") or {}).items():
                sc = d.get("score")
                if sc is None:
                    continue
                tot[proj] = tot.get(proj, 0) + 1
                if sc < 60:
                    cnt[proj] = cnt.get(proj, 0) + 1
        if not tot:
            return "【最强项目】%s 没有可统计的成绩。" % filt_note

        # 样本太小的项目不参与排名（比如只有 2 个人的项目，全过也是 0%）
        projs = [p for p in tot if tot[p] >= 10]
        if not projs:
            projs = list(tot)

        rows = sorted(projs, key=lambda p: cnt.get(p, 0) * 1.0 / max(1, tot[p]))
        L = ["【最强项目】%s 各项目不及格率（从低到高）" % filt_note]
        worst_n = max((cnt.get(p, 0) for p in projs), default=1) or 1
        for p in rows:
            n = cnt.get(p, 0)
            base = max(1, tot[p])
            L.append("  %-14s %5d / %-5d 人（%5.1f%%）%s"
                     % (p, n, base, n * 100.0 / base,
                        "█" * max(0, int(n * 25 / worst_n))))

        best = rows[0]
        L.append("")
        L.append("  最强的是「%s」：只有 %.1f%% 不及格（%d / %d 人）。"
                 % (best, cnt.get(best, 0) * 100.0 / max(1, tot[best]),
                    cnt.get(best, 0), tot[best]))
        if len(rows) > 1:
            second = rows[1]
            L.append("  其次是「%s」：%.1f%% 不及格（%d / %d 人）。"
                     % (second, cnt.get(second, 0) * 100.0 / max(1, tot[second]),
                        cnt.get(second, 0), tot[second]))
        # ---- 末尾的说明（放最后，别插在结论中间）----
        notes = []
        if best == "BMI":
            # 国标的 BMI 评分区间给得很宽（正常范围都给 100 分），
            # 所以 BMI 几乎永远是「最强项目」。不解释的话老师会以为
            # 学生体型都不错，而实际短板全在跑跳和力量上。
            notes.append("BMI 评分区间本身很宽，几乎人人都能过，不代表体型好。")
        small = [p for p in projs if tot[p] < 30]
        if small:
            notes.append("%s 的有效人数较少（%s），比例波动会比较大。"
                         % ("、".join(small), "、".join(str(tot[p]) for p in small)))
        if notes:
            L.append("")
            for n in notes:
                L.append("  注：" + n)
        return "\n".join(L)

    if key == "shortboard":
        cnt = {}
        tot = {}
        for s in students:
            for proj, d in (s.get("明细") or {}).items():
                sc = d.get("score")
                if sc is None:
                    continue
                tot[proj] = tot.get(proj, 0) + 1
                if sc < 60:
                    cnt[proj] = cnt.get(proj, 0) + 1
        L = ["【短板统计】%s 各项目不及格人数" % filt_note]
        rows = sorted(cnt.items(), key=lambda x: -x[1])
        for proj, n in rows:
            base = max(1, tot.get(proj, 1))
            L.append("  %-14s %5d / %-5d 人（%5.1f%%）%s"
                     % (proj, n, base, n * 100.0 / base,
                        "█" * int(n * 25 / max(1, rows[0][1]))))
        if rows:
            L.append("")
            # ★ 按「不及格率」而不是「人数」判最弱：
            #   各项目分母不同（50米跑 2189 人、800米跑 1985 人），
            #   按人数比会把分母大的项目高估。
            worst = max(rows, key=lambda x: x[1] * 1.0 / max(1, tot.get(x[0], 1)))
            L.append("  最弱的是「%s」：%.1f%% 不及格（%d / %d 人）。"
                     % (worst[0], worst[1] * 100.0 / max(1, tot.get(worst[0], 1)),
                        worst[1], tot.get(worst[0], 0)))
            # 人数最多和比率最高不是同一项时，两个都说
            if worst[0] != rows[0][0]:
                L.append("  不及格人数最多的是「%s」（%d 人），"
                         "但占比不如「%s」高。" % (rows[0][0], rows[0][1], worst[0]))
        return "\n".join(L)

    if key == "missing":
        # 有成绩的明细里没有 score 或有 note，就算缺失
        cnt = {}
        for s in students:
            for proj, d in (s.get("明细") or {}).items():
                if d.get("score") is None:
                    cnt[proj] = cnt.get(proj, 0) + 1
        L = ["【缺失情况】%s 得分空白的项目" % filt_note]
        if not cnt:
            L.append("  （已测项目都有分）")
        else:
            for proj, n in sorted(cnt.items(), key=lambda x: -x[1]):
                L.append("  %-14s %5d 人次无法评分" % (proj, n))
            L.append("")
            L.append("  注：男生考引体向上+1000米、女生考仰卧起坐+800米，")
            L.append("     性别不适用的项目本来就没有分，不算缺失。")
        return "\n".join(L)

    return "（未实现的查询：%s）" % key


def do_threshold_query(spec, filters=None):
    """回答「某项目达到某门槛的有多少人」，并给出分布。

    只统计**有该项成绩**的人 —— 男生不考 800 米、女生不考引体向上，
    拿全体当分母会把比例算错一半。
    """
    filters = filters or {}
    ana = load_json(ANALYSIS)
    if not ana:
        return ("× 还没有分析结果。\n"
                "  先说「分析一下」跑一遍。")

    item = spec["项目"]
    op = spec["运算符"]
    thr = spec["阈值"]
    unit = spec.get("单位") or ""

    students = ana.get("students") or []
    n_all = len(students)

    # 取出该项目的成绩（评分项从明细、非评分项从宽表）
    vals = values_for(item, filters)

    head = "【成绩门槛】%s%s" % (
        ("%s · " % filter_label(filters)) if filters else "",
        "%s %s %g %s" % (item, OP_TEXT[op], thr, unit))

    if not vals:
        L = [head, "  没有任何人有该项成绩。"]
        # 区分几种原因，别让人一头雾水
        g = filters.get("gender")
        if g == "女" and item in ("引体向上", "1000米跑"):
            L.append("  原因：%s 是男生项目，女生不考。" % item)
        elif g == "男" and item in ("一分钟仰卧起坐", "800米跑"):
            L.append("  原因：%s 是女生项目，男生不考。" % item)
        elif item == "1000米跑":
            L.append("  原因：原始数据里 1000 米跑一条记录都没有 ——")
            L.append("        这是已知的数据问题（0523-1000m.xls 里装的其实是 800 米跑数据），")
            L.append("        需要学校重新导出男生的 1000 米跑成绩。")
        else:
            L.append("  可能原因：该项目在原始数据里没有记录，或这批学生都不适用该项目。")
        return "\n".join(L)

    import operator as _op
    cmp = {">=": _op.ge, "<=": _op.le, ">": _op.gt, "<": _op.lt}[op]
    hit = [v for v in vals if cmp(v, thr)]

    L = [head]
    L.append("  达标：%d 人（占有该项目成绩的 %.1f%%）"
             % (len(hit), len(hit) * 100.0 / len(vals)))
    L.append("  未达：%d 人" % (len(vals) - len(hit)))
    L.append("  合计：%d 人（这是有该项成绩的人数，不是全体 %d 人）"
             % (len(vals), n_all))
    L.append("")

    # 分布：按该项目的合理区间切 5 段，让人看清整体在哪
    lo, hi = min(vals), max(vals)
    if hi > lo:
        step = (hi - lo) / 5.0
        L.append("  成绩分布：")
        for i in range(5):
            a = lo + step * i
            b = lo + step * (i + 1)
            if i == 4:
                cnt = sum(1 for v in vals if a <= v <= b)
            else:
                cnt = sum(1 for v in vals if a <= v < b)
            bar = "█" * int(cnt * 30 / max(1, len(vals)))
            L.append("    %6.1f ~ %-6.1f %5d 人 %s"
                     % (a, b, cnt, bar))
        L.append("")
        L.append("  实测范围：%g ~ %g %s，平均 %.1f %s"
                 % (lo, hi, unit, sum(vals) / len(vals), unit))

    return "\n".join(L)


# ================================================================
#  角色与权限
# ================================================================
# 为什么要有这个东西
# ----------------------------------------------------------------
# 实测被告警：「这个项目最好的是谁」会把具体学生的成绩排名拉出来。
# 学号虽然是哈希的，但「某个学号引体向上 34 个」本身就是个人信息。
# 学生拿这个去查同学的成绩排名，性质上属于侵犯公民个人信息。
#
# 设计原则：**默认最小权限**。
#   默认角色 = 学生 → 只能看聚合统计，看不到任何具体个人
#   老师角色       → 可以查「谁最需要辅导」
#
# 为什么保留「最差」却去掉「最好」
#   「谁最差」是正当工作需要（要安排辅导）。
#   「谁最好」没有任何工作用途 —— 优秀的学生不需要干预，
#   而这份名单一旦流出就是排名榜 / 攀比素材。纯风险零收益，直接去掉。
# ================================================================

ROLE = os.environ.get("FITNESS_ROLE", "student").strip().lower()
ROLE_NAMES = {"student": "学生", "teacher": "老师", "admin": "管理员"}

# 允许查个人名单的角色（学生永远不行）
PERSONAL_ROLES = ("teacher", "admin")


def is_teacher():
    return ROLE in PERSONAL_ROLES


def role_name():
    return ROLE_NAMES.get(ROLE, ROLE)


def deny_personal(what="个人成绩名单"):
    """没权限时返回的说明。要给出「合法的替代问法」，而不是只说不行。"""
    return "\n".join([
        "× 这个查询会列出**具体某个学生**的成绩，属于个人信息。",
        "",
        "  当前身份：%s" % role_name(),
        "  %s 需要老师权限。" % what,
        "",
        "  如果你只是想了解整体情况（不涉及某个具体的人），可以这样问：",
        "    · 引体向上10个以上的有多少人",
        "    · 引体向上不及格率是多少",
        "    · 哪个项目最差",
        "    · 男生多少人不及格",
        "",
        "  老师身份启动：",
        '    python src\\agent0_router.py --role teacher',
        "  或设环境变量 FITNESS_ROLE=teacher",
    ])


# ================================================================
#  会话上下文
# ================================================================
# 没有上下文时，人话是这么说的，系统全听不懂：
#
#     > 男生引体向上10个以上的有多少人      642 人
#     > 那女生呢                          × 没听懂
#     > 换成良好呢                         × 没听懂
#     > 这个项目最差的五个人是谁            × 答了全体短板
#
# 这三句在人类对话里再自然不过 ——「那女生呢」继承了全部条件只换了性别，
# 「这个项目」指的是上一句正在说的那个项目。
#
# 做法：记住上一轮的「意图 + 筛选 + 项目 + 阈值」，
#       判断这句话是不是在追问，是的话把新信息合并进去再执行。
# ================================================================

class Session:
    """一轮对话的状态。交互模式里跨输入保留，命令行模式一次就丢。"""

    def __init__(self):
        self.last = None          # 上一轮解析出的完整条件
        self.last_project = None  # 最近一次提到的项目（跨多轮保留）
        self.filters = {}         # ★ 跨命令保留的筛选条件（性别 / 等级）
        self.turn = 0

        # ★ 数据是否「已加载」。默认 False。
        #
        # 为什么默认不知道：
        #   data/analysis/analysis.json 很可能是上一次运行留下的。
        #   如果一打开就读它，用户还没导入任何表格，问「学生成绩怎么样」
        #   系统就能答出 3753 人 —— 这是假象：它回答的是别人上次的数据，
        #   不是用户这次要给的数据。
        #
        # 所以必须显式加载：
        #   · 输入「加载」        → 读取已有结果
        #   · 跑一次「分析一下」   → 自然就有了
        #
        # 命令行单条模式不受此限（那是脚本调用，本来就该读现有结果）。
        self.data_ready = False
        self.data_note = "尚未加载"

    def mark_loaded(self, note="已加载"):
        self.data_ready = True
        self.data_note = note

    def forget_data(self):
        self.data_ready = False
        self.data_note = "尚未加载"

    def remember(self, **kw):
        self.turn += 1
        self.last = kw
        # 项目要单独存，不能只放在 last.spec 里。
        # 因为人说的「这个项目」指的是**最近提到的那个项目**，
        # 不是「上一句里的项目」——中间可能隔了几轮没提项目的查询。
        spec = kw.get("spec") or {}
        if spec.get("项目"):
            self.last_project = spec["项目"]
        # 筛选条件也单独存：说过「男生」之后，
        # 后面问「哪个项目最差」默认还是男生，除非明确说「全体」。
        f = kw.get("filters") or {}
        for k in ("gender", "grade"):
            if f.get(k):
                self.filters[k] = f[k]

    def clear_filters(self):
        self.filters = {}

    def describe(self):
        """把记得的条件说成人话，让用户知道「沿用」了什么"""
        if not self.last:
            return ""
        bits = []
        if self.last.get("key"):
            if self.last["kind"] == "query":
                bits.append(QUERIES.get(self.last["key"], {}).get("name", self.last["key"]))
            else:
                bits.append(PIPELINES.get(self.last["key"], {}).get("name", self.last["key"]))
        spec = self.last.get("spec") or {}
        if spec.get("项目"):
            # 只有真的比较运算才显示阈值（Top-N 查询没有阈值，别显示成 0）
            if spec.get("运算符"):
                bits.append("%s %s %g" % (spec["项目"],
                                          OP_TEXT.get(spec.get("运算符"), ""),
                                          spec.get("阈值", 0)))
            elif spec.get("n"):
                bits.append("%s 最差%d人" % (spec["项目"], spec["n"]))
            else:
                bits.append(spec["项目"])
        elif self.last_project and self.last.get("key") in (
                "stats", "threshold", "topn"):
            # 只有「按项目查」的意图才显示残留的项目。
            # 查图表、看整体情况跟具体项目无关，显示「项目=引体向上」会让人误解。
            bits.append("项目=%s" % self.last_project)
        # 用持久筛选（不是上一轮的），因为条件会一直延续
        f = self.filters or {}
        if f.get("gender"):
            bits.append(f["gender"] + "生")
        if f.get("grade"):
            bits.append(f["grade"])
        return " · ".join(bits)


# 中文数字（追问里常说「五个人」「前三个」）
CN_NUM = {"零": 0, "一": 1, "二": 2, "两": 2, "三": 3, "四": 4, "五": 5,
          "六": 6, "七": 7, "八": 8, "九": 9, "十": 10}


def parse_count(text, default=10):
    """从「五个人」「前三个」「20 人」里取出数量"""
    s = str(text)
    m = re.search(r"(\d+)\s*(?:个|人|名|位)?", s)
    if m:
        return int(m.group(1))
    # 中文数字
    m = re.search(r"([一二两三四五六七八九十])\s*(?:个|人|名|位)", s)
    if m:
        return CN_NUM.get(m.group(1), default)
    m = re.search(r"前\s*([一二两三四五六七八九十])", s)
    if m:
        return CN_NUM.get(m.group(1), default)
    return default


# 追问的触发词（不含明确动作词时才算追问）
FOLLOWUP_HINTS = ("那", "换", "改", "再", "呢", "也", "还有", "同样", "继续", "而且")


def parse_refine_query(text):
    """解析「动作太多了，你推荐两个」这类**对上一份结果的再加工**。

    这是原来完全没有的一类 —— 系统只会"分类到某个意图"，
    而"把我刚看到的东西改一改"不在任何意图里。

    先兜住最常见的几种说法：
        动作太多了 / 太多了 / 太复杂      → 精简成 2 个
        推荐两个 / 只要两个 / 留两个      → 精简成 N 个
        精简一下 / 少一点 / 简单点        → 精简成 2 个

    只在**上一轮是训练计划**时才认，避免把别的场景误判。
    """
    s = str(text)

    # 必须是在说"多/精简/推荐几个"
    if not re.search(r"推荐|只要|只留|留\s*[一二两三四五\d]|精简|简单点|"
                     r"少一点|太多了|太多|太复杂", s):
        return None
    # 不能是在问别的（数字、等级、项目）
    if re.search(r"多少人|几分|多少分|不及格|优秀|良好|哪个项目|等级", s):
        return None

    n = 2
    # 「推荐两个」「只要三个」「留 2 个」
    m = re.search(r"(?:推荐|只要|只留|留)\s*([一二两三四五六\d]+)\s*个", s)
    if m:
        tok = m.group(1)
        if tok.isdigit():
            n = int(tok)
        else:
            n = {"一": 1, "二": 2, "两": 2, "三": 3, "四": 4,
                 "五": 5, "六": 6}.get(tok, 2)
    return {"n": max(1, min(n, 6))}


# 不是人名的词 —— 防止「男生的成绩」「全体的成绩」被误判成个人查询
_NAME_STOP = {"男生", "女生", "全体", "学生", "同学", "大家", "整体",
              "平均", "最高", "最低", "我们", "孩子", "所有", "全部",
              "这批", "那批", "他们", "她们", "本人", "自己"}


# 「能看懂，但数据答不了」的几类问题。
# 比起笼统的「没听懂」，说清楚为什么答不了更有用 ——
# 用户不会以为是自己的问法有问题。
_CANNOT = [
    (r"提高多少|提升多少|能提高|能提升|练多久|多久能|多长时间能|"
     r"明年|下学期|以后会|将来",
     "没法预测「练多久能提高多少」",
     ["系统里只有体测成绩，没有训练记录和训练强度，",
      "所以推算不出投入和产出的关系。",
      "能说的是：现在差多少、该练什么（问「怎么提升」）。"]),
    (r"国家标准|国标|其他学校|别的学校|全市|全省|全区|区里|排名第几",
     "没有外部对照数据",
     ["系统里只有本校这一批学生的成绩，",
      "没有国标分数线、也没有别的学校的数据，",
      "所以做不了横向比较。",
      "能说的是：本校内部谁弱、差多少（问「哪个项目最差」）。"]),
    (r"为什么.*(不爱|不想|不愿)|家长|家庭|心理|性格|态度",
     "这类信息数据里没有",
     ["体测数据只有成绩和等级，",
      "没有家庭情况、锻炼习惯、心理状态这些，",
      "所以这类「为什么」答不了。"]),
]


def explain_cannot(text):
    """对几类「能看懂但答不了」的问题给出具体原因。返回 (标题, 说明行) 或 None。"""
    s = str(text)
    for pat, title, lines in _CANNOT:
        if re.search(pat, s):
            return title, lines
    return None


def parse_personal_query(text):
    """识别「张三是多少分」这类**问具体某人**的句子。

    ★ 原来「多少分」是 overview 的关键词，所以
      「张三是多少分」被打成「整体情况」，答了一段全体统计 —— 答非所问，
      而且更糟：用户以为系统真能查到个人分数。
      这个系统对学生角色不提供个人成绩（见 PERSONAL_ROLES）。
    """
    s = str(text).strip()
    if not re.search(r"多少分|考了|得了|成绩|几分|分数", s):
        return None
    m = re.match(r"^([\u4e00-\u9fa5]{2,4})"
                 r"(同学|的成绩|是多少分|多少分|考了|得了|几分)", s)
    if not m:
        return None
    name = m.group(1)
    if name in _NAME_STOP or any(w in name for w in _NAME_STOP):
        return None
    return name


def parse_why_query(text):
    """「为什么会这样」「什么原因」—— 要求解释上一轮的结果。

    ★ 这是纯追问，不能当新意图。
      原来「为什么会这样」规则 0 命中 → 问模型 → 模型只能从 12 个意图里挑 →
      挑不出来就「没听懂」，挑错了就答非所问。
    """
    s = str(text).strip()
    if not s or len(s) > 40:
        return None          # 太长多半不是纯追问
    if not re.search(r"为什么|为啥|为何|原因|怎么会|怎么这样|什么导致", s):
        return None
    # 带明确数据问题的（如「为什么不及格的人这么多」）不算纯追问，走正常流程
    if re.search(r"多少人|几个|哪个|哪些|多少分|分布|统计", s):
        return None
    return True


def is_followup(text, session):
    """判断这句话是不是在接着上一句说。

    判据（按顺序）：
      ① 有上一轮可继承
      ② 句子短（长句子多半是新任务）
      ③ 没有明确意图关键词 —— 这一条最重要
      ④ 有「那/换/改/呢/也」这类接续词，或者只给了筛选条件/新数值

    ★ ③ 是为了防误判：
      上一句是「男生引体向上10个以上的有多少」，
      下一句说「多少人不及格」—— 这句虽然也短、也含筛选词（不及格），
      但它有明确的意图关键词（多少人不及格 → 等级分布），
      是新任务，绝不能当成「把等级换成不及格」的追问。
    """
    if not session or not session.last:
        return False
    s = str(text).strip()
    if not s or len(s) > 24:
        return False

    # 明确的任务词 → 新任务
    if any(k in s for k in ("清洗", "分析", "评分", "方案", "报告", "文案",
                            "全流程", "跑一遍", "导出", "审核")):
        return False

    # ★ 结构化查询优先于「追问」判定。
    #
    #   实测踩过两次：
    #     「男生的引体向上的平均值是多少」→ 因为句子里有「男生」（筛选词），
    #        被判成追问，继承了上一句的「短板统计」，答了各项目不及格人数。
    #     「看看男生的图表」            → 同样被当成「换个性别看短板」。
    #
    #   判据：只要能被结构化解析器认出来，它就是个完整的查询，不是追问。
    if parse_threshold_query(s):
        return False
    if parse_stats_query(s, session):
        return False
    _t = parse_topn_query(s, session)
    if _t and not _t.get("__denied"):
        return False

    # 关键词意图命中得够多也算新任务（2 分就够，「图表」「最差」都是 2 分）
    hits = parse_by_rules(s)
    if hits and hits[0][2] >= 2:
        return False

    if any(h in s for h in FOLLOWUP_HINTS):
        return True

    # ★ 只有筛选条件时才算追问，不能「句子里出现『女生』就算追问」。
    #
    #   实测踩过：
    #     「女生最好的是哪个」→ 因为有「女生」被判成追问，
    #     继承了上一句的「男生成绩最差」，于是回答了「最差的」。
    #     用户明明问的是「最好」，答案却是反面。
    #
    #   正确做法：把筛选词和语气词剥掉，看剩下的是不是还有实质内容。
    #     剩下几乎是空的  → 纯条件，确实是追问（「女生呢」「那男生」）
    #     还剩一整句问题  → 是新任务，交给意图识别去判
    if extract_filters(s):
        rest = s
        for w in ("无法评定", "不及格", "优秀", "良好", "及格",
                  "男生", "女生", "男", "女",
                  "学生", "同学", "成绩", "的", "呢", "吧", "啊"):
            rest = rest.replace(w, "")
        rest = rest.strip(" ，,。.？?！!、")
        if len(rest) <= 2:
            return True
        return False          # 还有实质内容 → 不是追问
    if re.search(r"\d+\s*个?\s*(以上|以下|及以上|以内)", s):
        return True
    return False


def handle_followup(text, session, dry_run=False):
    """在上一轮条件基础上合并新信息，再执行一次。

    合并规则：
      · 说了性别      → 只换性别
      · 说了等级      → 只换等级
      · 说了新阈值    → 换阈值，其余不变
      · 说了项目名    → 换项目
      · 什么都没说    → 原样重跑（「再来一次」）
    """
    base = dict(session.last)
    old_spec = dict(base.get("spec") or {})
    # 从「持久筛选」出发，而不是从上一句的筛选出发 —— 条件会一直延续
    old_filters = dict(session.filters or {}) or dict(base.get("filters") or {})

    changed = []
    new_filters = dict(old_filters)
    for k, v in extract_filters(text).items():
        if k in ("gender", "grade") and new_filters.get(k) != v:
            new_filters[k] = v
            changed.append("%s→%s" % ("性别" if k == "gender" else "等级", v))

    # 新项目
    new_spec = dict(old_spec)
    item, alias = find_item(text)
    if item and old_spec.get("项目") and item != old_spec["项目"]:
        new_spec["项目"] = item
        changed.append("项目→%s" % item)

    # 新阈值
    new_thr = parse_threshold_query(text)
    if new_thr:
        new_spec.update({"运算符": new_thr["运算符"], "阈值": new_thr["阈值"],
                         "单位": new_thr.get("单位") or old_spec.get("单位", "")})
        changed.append("%s %g" % (OP_TEXT[new_thr["运算符"]], new_thr["阈值"]))

    print("  这是接着上一句说的：沿用「%s」" % base.get("text", ""))
    if changed:
        print("  改成：%s" % "、".join(changed))

    kind, key = base.get("kind"), base.get("key")

    # ★ 如果新句子本身就是一个明确的查询，就按查询走。
    #   实测踩过：上一句是「男生的成绩怎么样」（被判成流程），
    #   下一句「那个项目及格的人最少」明明是个查询，
    #   却因为继承了「流程」意图，又跑了一遍 8 秒的流水线。
    new_hits = parse_by_rules(text)
    new_q = [h for h in new_hits if h[0] == "query"]
    if new_q and new_q[0][2] >= 3:
        qk = new_q[0][1]
        print("  （这句本身是个查询，改用「%s」）" % QUERIES[qk]["name"])
        txt = do_query(qk, new_filters)
        print()
        print(txt)
        print()
        session.remember(kind="query", key=qk, filters=new_filters,
                         spec=new_spec, text=str(text))
        return True, ""

    # ---- 门槛查询 ----
    if key == "threshold" and new_spec.get("项目"):
        txt = do_threshold_query(new_spec, new_filters)
        print()
        print(txt)
        print()
        session.remember(kind="query", key="threshold", filters=new_filters,
                         spec=new_spec, text=str(text))
        return True, ""

    # ---- 数值统计（「那不及格的呢」= 上一轮的统计换个条件再看）----
    # ★ 原来这里没有 stats 分支，落到最后的 do_query("stats")
    #   → do_query 里没有这个 key → 输出「（未实现的查询：stats）」。
    #   session 里明明存了项目，只是没人去用它。
    if key == "stats" and new_spec.get("项目"):
        txt = do_stats_query(new_spec, new_filters)
        print()
        print(txt)
        print()
        session.remember(kind="query", key="stats", filters=new_filters,
                         spec=new_spec, text=str(text))
        return True, ""

    # ---- Top-N 查询（「再来一次」「换成女生呢」也可能落在这里）----
    if key == "topn" and new_spec.get("项目"):
        if not is_teacher():
            print()
            print(deny_personal("%s最差的 %d 人" % (new_spec["项目"],
                                                  new_spec.get("n", 10))))
            print()
            return False, ""
        txt = do_topn_query(new_spec, new_filters)
        print()
        print(txt)
        print()
        session.remember(kind="query", key="topn", filters=new_filters,
                         spec=new_spec, text=str(text))
        return True, ""

    # ---- 其他查询 ----
    if kind == "query":
        txt = do_query(key, new_filters)
        print()
        print(txt)
        print()
        session.remember(kind="query", key=key, filters=new_filters,
                         spec=new_spec, text=str(text))
        return True, ""

    # ---- 流程：追问时一般是想换个范围重跑 ----
    if kind == "pipeline":
        ok, out = do_pipeline(key, new_filters, base.get("extra") or {})
        session.remember(kind="pipeline", key=key, filters=new_filters,
                         spec=new_spec, text=str(text),
                         extra=base.get("extra") or {})
        return ok, out

    return False, ""


# ================================================================
#  Top-N 查询：某个项目最差 / 最好的 N 个人
# ================================================================
# 老师真正关心的是「谁最需要练」，不是「平均分多少」。
# 支持「这个项目」这种指代 —— 由上下文解析成上一轮的项目。
# ================================================================

def parse_stats_query(text, session=None):
    """解析「某项目的数值是多少」——最高/最低/平均/中位/多少个。

    和 Top-N 的区别：
        「引体最多的拉了多少个」→ 只要一个数，不涉及任何人   → 允许
        「引体最多的是谁」      → 要人名单，涉及个人信息     → 拒绝

    和门槛查询的区别：
        「引体10个以上的有多少人」→ 有比较运算符 + 阈值，走 threshold
        「引体最多的拉了多少个」  → 没有比较，只是问极值，走这里

    这类聚合统计（最大/最小/平均/中位/人数）不含个人信息，学生也能查。
    """
    s = str(text)

    # 「谁」不算数值查询
    if re.search(r"谁|人名|名单|哪些人|哪几个人", s):
        return None

    # 必须是在问某个数值
    if not re.search(r"平均|均值|中位|最高|最低|最大|最小|最多|最少|"
                     r"多少|几个|拉了|做了|跑了|跳了|多高|多重|多快|统计", s):
        return None

    # ★ 有比较运算符 + 阈值 → 那是「门槛查询」，不是数值统计。
    #   「引体向上10个以上的有多少人」走 threshold；
    #   「引体最多的拉了多少个」没有比较，走这里。
    #   这条判断让两个解析器不会互相抢，也就不用担心调用顺序。
    if any(kw in s for kw, _ in THRESHOLD_OPS):
        return None
    if re.search(r"\d+\s*个?\s*(以上|以下|及以上|以内)", s):
        return None

    # 排除「多少人不及格」「多少个学生」这种，它们问的是人数不是成绩
    if re.search(r"学生|人数|多少人|几个学生|多少个学生", s):
        return None

    # ★ 排除「预测/对比/提升空间」类 —— 它们常含「多少」但根本不是数值统计。
    #   实测踩过：
    #     「如果只练一个月能提高多少」→ 被当成问 800 米跑的平均值
    #     「跟国家标准比差多少」    → 同上
    #   这类问题数据答不了（没有训练记录 / 没有国标对照口径），
    #   应该让模型或「没听懂」路径去处理，而不是硬套一个统计。
    if re.search(r"提高多少|提升多少|能提高|能提升|差多少|差几个|"
                 r"国家标准|国标|标准比|预测|估计能", s):
        return None

    # ★ 总分不是「项目」，但它确实是问数值的合法对象
    if "总分" in s:
        return {"项目": "总分"}

    item, _ = find_item(s)
    if not item:
        # ★ 只有出现**明确指代**时才沿用上一轮的项目。
        #   原来是无条件沿用，导致：
        #     「如果只练一个月能提高多少」→ 被答成「800米跑·数值统计」
        #     「跟国家标准比差多少」     → 同上
        #   这两个问的不是 800 米跑的统计值，是被上一轮的项目名粘住了。
        if session and re.search(r"这个项目|那个项目|该项目|它|这项|那项|"
                                 r"上一项|刚才那个", s):
            item = getattr(session, "last_project", None)
    if not item:
        return None

    return {"项目": item}


def do_stats_query(spec, filters=None):
    """回答「某项目的数值是多少」——只给聚合数字，不列人名。"""
    filters = filters or {}
    ana = load_json(ANALYSIS)
    if not ana:
        return "× 还没有分析结果。先说「分析一下」跑一遍。"

    item = spec["项目"]
    vals = values_for(item, filters)

    head = "【%s · 数值】%s" % (
        item, ("（%s）" % filter_label(filters)) if filters else "")

    if not vals:
        return head + "\n  没有任何人有该项成绩。"

    vals.sort()
    n = len(vals)
    avg = sum(vals) / n
    med = vals[n // 2] if n % 2 else (vals[n // 2 - 1] + vals[n // 2]) / 2.0

    def fmt(v):
        return ("%g" % v) if v == int(v) else ("%.1f" % v)

    L = [head, ""]
    L.append("  平均      %s" % fmt(avg))
    L.append("  中位数    %s" % fmt(med))
    L.append("  最高      %s" % fmt(vals[-1]))
    L.append("  最低      %s" % fmt(vals[0]))
    L.append("  有效人数  %d 人" % n)

    # 分布：分 5 段看整体形状
    lo, hi = vals[0], vals[-1]
    if hi > lo:
        L.append("")
        L.append("  分布：")
        step = (hi - lo) / 5.0
        for i in range(5):
            a = lo + step * i
            b = lo + step * (i + 1)
            if i == 4:
                cnt = sum(1 for v in vals if a <= v <= b)
            else:
                cnt = sum(1 for v in vals if a <= v < b)
            L.append("    %7.1f ~ %-7.1f %5d 人 %s"
                     % (a, b, cnt, "█" * int(cnt * 26 / n)))

    L.append("")
    L.append("  注：这里只给统计值，不列出具体是谁 —— 学生成绩属于个人信息。")
    return "\n".join(L)


def summarize_analysis(data_dir=None):
    """跑完「分析评分 / 全流程」后播报结果。

    ★ 为什么需要
      原来跑完只说一句「√ 全部完成，总耗时 3.8 秒」，
      用户完全不知道这批数据是什么样 —— 又是一个「干了活不给结果」。

      这一屏要能回答三件事：
        这批数据有多少人？
        等级大概什么分布？
        最弱的是哪一项？
      然后再给下一步能问什么。
    """
    ana = load_json(ANALYSIS, quiet=True)
    if not ana:
        return ""
    S = ana.get("students") or []
    if not S:
        return ""

    from collections import Counter      # 局部导入，跟 do_overview 保持一致
    grades = Counter(s.get("等级") for s in S)
    dates = {s.get("测试日期") for s in S if s.get("测试日期")}

    tot, bad = {}, {}
    for s in S:
        for proj, d in (s.get("明细") or {}).items():
            if d.get("score") is None:
                continue
            tot[proj] = tot.get(proj, 0) + 1
            if d["score"] < 60:
                bad[proj] = bad.get(proj, 0) + 1
    rates = sorted((p for p in tot if tot[p] >= 10),
                   key=lambda p: -bad.get(p, 0) * 1.0 / max(1, tot[p]))

    L = ["【本次结果】", ""]
    if data_dir:
        L.append("  数据    %s" % data_dir)
    L.append("  学生    %d 人（%d 条记录，%d 次体测）"
             % (len({s.get("学号") for s in S}), len(S), len(dates) or 1))

    order = ("优秀", "良好", "及格", "不及格", "无法评定")
    parts = ["%s %d" % (k, grades[k]) for k in order if grades.get(k)]
    L.append("  等级    " + "  ·  ".join(parts))

    if rates:
        p = rates[0]
        L.append("  最弱    %s（%.1f%% 不及格）"
                 % (p, bad.get(p, 0) * 100.0 / max(1, tot[p])))

    n_und = grades.get("无法评定", 0)
    if n_und:
        L.append("")
        L.append("  有 %d 人评不出等级（数据不完整或性别缺失）。" % n_und)

    L.append("")
    L.append("  下一步：说「多少人不及格」「哪个项目最差」「训练计划」")
    return "\n".join(L)


def pick_student_plan(filters=None, need_weak=True):
    """挑一份方案出来（show_plan_sample 和 do_refine_plan 共用）。

    返回 (plan_dict, 全部 plans, 动作库) 或 (None, None, None)。
    """
    # 走统一读入口：本地文件或 PG 都行
    data = load_json(PLANS, quiet=True)
    if not data:
        return None, None, None

    plans = data.get("plans") or []
    lib = data.get("动作库") or {}
    if not plans:
        return None, None, None

    filters = filters or {}
    cand = plans
    if filters.get("gender"):
        sub = [x for x in cand if x.get("性别") == filters["gender"]]
        if sub:
            cand = sub
    if filters.get("grade"):
        sub = [x for x in cand if x.get("等级") == filters["grade"]]
        if sub:
            cand = sub
    if need_weak:
        rich = [x for x in cand if x.get("短板清单") or x.get("待提升项")]
        cand = rich or cand
    return cand[0], plans, lib


# 严重程度排序：重度优先
_SEV_ORDER = {"重度": 0, "中度": 1, "轻度": 2}


def do_refine_plan(filters=None, n=2):
    """「动作太多了，你推荐两个」——从上一份计划里挑 N 个最核心的动作。

    ★ 为什么需要这个
      原来这种话一个意图都匹配不上，最后落到「训练计划」查询，
      把同一份计划原样又念了一遍 —— 用户说"动作太多"，
      系统又给他看一遍那么多动作。

      这不是"聪明不聪明"的问题，是**架构上只做了分类**：
      每句话必须塞进 16 个意图之一，而"对上一个结果做修改"不在其中。

      这一版先用手写规则兜住最常见的「推荐 N 个」：
        按短板严重程度排序，每个短板取动作库里的**第一个**动作
        （动作库里是从基础到进阶排的，第一个通常最好上手）。
    """
    plan, plans, lib = pick_student_plan(filters)
    if not plan:
        return ("× 还没有训练计划。先说「分析一下」或「方案」，"
                "有了计划再让我精简。")

    n = max(1, min(int(n or 2), 6))

    # 把所有短板（含待提升）按严重程度排
    items = []
    for w in (plan.get("短板清单") or []):
        items.append((w.get("项目"), w.get("严重程度") or "中度", w.get("得分")))
    for w in (plan.get("待提升项") or []):
        items.append((w.get("项目"), w.get("严重程度") or "轻度", w.get("得分")))
    items.sort(key=lambda x: _SEV_ORDER.get(x[1], 9))

    # 每个项目取动作库里的第一个动作
    picked = []
    for proj, sev, score in items:
        acts = ((lib.get(proj) or {}).get(sev) or [])
        if not acts:
            # 该严重度没配动作，退回任意一个难度
            for alt in ("重度", "中度", "轻度"):
                acts = ((lib.get(proj) or {}).get(alt) or [])
                if acts:
                    break
        if acts:
            picked.append((proj, sev, acts[0], (lib.get(proj) or {}).get("方向")))
        if len(picked) >= n:
            break

    if not picked:
        return "× 这份计划里没有可精简的动作。"

    total_acts = 0
    for w in (plan.get("四周计划") or [])[:1]:
        for day in (w.get("安排") or []):
            aid = str(day.get("动作ID") or "")
            it, _, sv = aid.partition("/")
            total_acts += len((lib.get(it) or {}).get(sv) or [])

    L = ["【精简版 · 只留 %d 个动作】" % len(picked), ""]
    L.append("  %s  %s  ·  %s  %s 分"
             % (plan.get("姓名") or "—", plan.get("性别") or "—",
                plan.get("等级") or "—", plan.get("总分") or "—"))
    L.append("")
    L.append("  按短板严重程度，每个短板挑一个最基础的动作：")
    L.append("")
    for i, (proj, sev, act, direction) in enumerate(picked, 1):
        tail = ("    → 练 %s（%s）" % (proj, direction)) if direction else ("    → 练 %s" % proj)
        L.append("  %d. %s" % (i, act))
        L.append("  %s" % tail)
    L.append("")
    L.append("  这样挑的原因：每个短板只留一个动作，先把最弱的两块补起来，"
             "练熟再加动作。")
    if total_acts > len(picked):
        L.append("  完整版第一周有 %d 个动作，想看回「训练计划」。" % total_acts)
    return "\n".join(L)


# 「对上一份结果做修改」的信号词 —— 有这些词才可能走 LLM 再加工，
# 避免把「今天天气不错」这类闲聊也丢给模型。
_REFINE_SIGNALS = (
    r"不要|不用|别|不想|避免|排除|去掉|只要|推荐|挑|选|换成|在家|室内|徒手|"
    r"没有器械|无器械|简单|时间短|太累|太难|太多|少一点|精简|"
    r"膝盖|腰|受伤|能.{0,6}吗|可以.{0,6}吗|有没有")


def refine_with_llm(text, filters=None, n=None):
    """对上一份训练计划做**受约束的再加工**（用大模型）。

    ★ 和 do_refine_plan 的区别
      do_refine_plan 是规则：只认「推荐N个/太多了」这一种说法。
      用户还会说「不用器械的」「在家能做的」「我不想跑步」「膝盖有伤」——
      这些规则写不完。

      所以交给模型 —— 但**只让它做筛选，不让它生成**：
        · 输入：动作清单（我们给的）+ 用户要求
        · 输出：从清单里挑出来的动作（只能逐字引用原文）
        · 校验：返回的每个动作必须在清单里，否则丢弃

      这样既覆盖了任意说法，又守住了「数据由代码算」的底线。

    返回 None 表示「没处理成」（模型失败 / 校验不过 / 没有计划），
    由调用方决定要不要退回到别的逻辑。
    """
    plan, plans, lib = pick_student_plan(filters)
    if not plan:
        return None

    # ---- 收集候选动作 ----
    # 只把「短板 + 待提升」里实际配了动作的拿出来，别拿整个动作库
    # （否则模型可能推荐一个跟这个学生完全无关的动作）。
    cands = []          # [动作原文]
    cand_info = []      # "动作原文 | 练项目 | 难度"
    for w in (plan.get("短板清单") or []) + (plan.get("待提升项") or []):
        proj = w.get("项目")
        sev = w.get("严重程度") or "中度"
        acts = (lib.get(proj) or {}).get(sev) or []
        for a in acts:
            if a not in cands:
                cands.append(a)
                cand_info.append("%s | %s | %s" % (a, proj, sev))

    if not cands:
        return None

    n = max(1, min(int(n or 2), 6))

    import llm
    sys_lines = [
        "你是训练计划助手。下面是一份训练动作清单，每行格式「动作原文 | 练的项目 | 难度」。",
        "用户想从这份清单里挑/筛一些动作。你只能从清单里选，返回 JSON。",
        "",
        "清单：",
    ]
    sys_lines += ["- " + c for c in cand_info]
    sys_lines += [
        "",
        '输出格式：{"选择": ["动作原文1", "动作原文2"], "理由": "不超过20字"}',
        "",
        "规则：",
        "1. 「选择」里只能出现清单里的动作原文，一个字都不能改、不能重组、不能发明新动作",
        "2. 默认选 2 个；用户指定数量就按用户说的（不超过 %d 个）" % n,
        "3. 用户说「不用器械/在家/徒手」就排除需要器械的",
        "4. 用户说「不想跑步/别跑步」就排除跑步类",
        "5. 优先选能直接补短板的、容易上手的",
        "6. 如果清单里根本没有符合要求的，返回空数组，别硬凑",
    ]
    system = chr(10).join(sys_lines)
    obj, meta = llm.chat_json(
        [{"role": "system", "content": system},
         {"role": "user", "content": text}],
        ["选择"], max_tokens=400, retry=1)

    if not obj:
        return None

    # ---- 白名单校验：逐字比对 ----
    allowed = set(cands)
    picked = [str(x) for x in (obj.get("选择") or []) if str(x) in allowed]
    if not picked:
        return None

    # 去重保序
    seen, ordered = set(), []
    for x in picked:
        if x not in seen:
            seen.add(x)
            ordered.append(x)
    picked = ordered[:n]

    reason = str(obj.get("理由") or "").strip()

    # 找回每个动作对应的项目和方向
    info = {c: (proj, (lib.get(proj) or {}).get("方向"))
            for w in (plan.get("短板清单") or []) + (plan.get("待提升项") or [])
            for proj, sev in [(w.get("项目"), w.get("严重程度") or "中度")]
            for c in ((lib.get(proj) or {}).get(sev) or [])}

    L = ["【按你的要求精简】", ""]
    L.append("  %s  %s  ·  %s  %s 分"
             % (plan.get("姓名") or "—", plan.get("性别") or "—",
                plan.get("等级") or "—", plan.get("总分") or "—"))
    if reason:
        L.append("  %s" % reason)
    L.append("")
    for i, a in enumerate(picked, 1):
        proj, direction = info.get(a, ("", ""))
        tail = ("    → 练 %s（%s）" % (proj, direction)) if proj else ""
        L.append("  %d. %s" % (i, a))
        if tail:
            L.append("  %s" % tail)
    L.append("")
    L.append("  （这 %d 个是从动作库里挑出来的原文，不是模型自己编的）"
             % len(picked))
    return chr(10).join(L)


def show_plan_sample(filters=None, max_weeks=None):
    """把生成的训练计划渲染成终端里能读的样子。

    ★ 为什么需要这个
      原来「生成训练方案」跑完只说一句「√ 全部完成」，然后什么都没有。
      用户问「怎么提升」，系统跑了 8 秒，最后没告诉他到底该练什么 ——
      跟「问怎么样却跑流程」是同一类毛病：**干了活，不给结果。**

      计划本身在 plans.json 里（3753 份、14 MB），但那是给程序看的，
      人没法直接读。这里挑一份渲染成人话。

    参数：
      filters   按性别/等级筛一个样例学生
      max_weeks 详细展示前几周（默认 1 周详细，其余概括）
    """
    # ★ 有没有计划，看**统一读入口**而不是本地文件 ——
    #   SINK=pg 时本地根本没有 plans.json，用 os.path.exists 判断会
    #   每次都误判成"没有"，然后重复跑一遍 agent3。
    data = load_json(PLANS, quiet=True)

    # 没有计划就现场生成。
    # （「分析一下」跑的是 agent1→2→2b→export_frontend，**不含 agent3**，
    #   所以「训练计划呢」单独说的时候要补跑一次。）
    if not data:
        if load_json(ANALYSIS, quiet=True) is None:
            return ("× 还没有分析结果，生成不了训练计划。\n"
                    "  先说「分析一下」，再说「训练计划呢」。")
        print("  还没有训练计划，现场生成（约 2 秒）……")
        ok, dt, err = run_step_with_args("agent3.py", [])
        if not ok:
            return "× 生成失败：\n  %s" % (err or "")
        data = load_json(PLANS, quiet=True)
        if not data:
            return "× 生成完了但读不到训练计划，可能是 agent3 出了别的问题。"

    plans = data.get("plans") or []
    lib = data.get("动作库") or {}
    if not plans:
        return "× plans.json 里没有方案。"

    # ---- 挑一个样例 ----
    filters = filters or {}
    cand = plans
    if filters.get("gender"):
        sub = [p for p in cand if p.get("性别") == filters["gender"]]
        if sub:
            cand = sub
    if filters.get("grade"):
        sub = [p for p in cand if p.get("等级") == filters["grade"]]
        if sub:
            cand = sub
    # 优先挑「有短板」的 —— 没短板的计划没内容，展示出来没意义
    rich = [p for p in cand if p.get("短板清单") or p.get("待提升项")]
    p = (rich or cand)[0]

    max_weeks = max_weeks or 1
    L = []
    title = "【训练计划 · 样例】" + (("（%s）" % filter_label(filters))
                                     if filters else "")
    L.append(title)
    L.append("")
    L.append("  %s  %s  ·  %s  %s 分  ·  已测 %s 项"
             % (p.get("姓名") or "—", p.get("性别") or "—",
                p.get("等级") or "—", p.get("总分") or "—",
                p.get("已测项目数") or "—"))

    weak = p.get("短板清单") or []
    if weak:
        bits = []
        for w in weak[:3]:
            bits.append("%s（%s）" % (w.get("项目"), w.get("严重程度")))
        L.append("  短板    " + "  ·  ".join(bits))
    up = p.get("待提升项") or []
    if up:
        bits = []
        for w in up[:3]:
            bits.append("%s %s 分" % (w.get("项目"), w.get("得分")))
        L.append("  待提升  " + "  ·  ".join(bits))

    weeks = p.get("四周计划") or []

    def render_day(day):
        aid = str(day.get("动作ID") or "")
        item, _, sev = aid.partition("/")
        if not item:
            item, sev = aid, ""
        acts = ((lib.get(item) or {}).get(sev) or [])
        head = "    %-5s %s%s · %s 分钟" % (
            "第%d天" % day.get("日", 0) if day.get("日") else "",
            item, ("（%s）" % sev) if sev else "",
            day.get("预计耗时分钟") or "—")
        out = [head]
        for a in acts:
            out.append("         · %s" % a)
        if day.get("备注"):
            out.append("         （%s）" % day["备注"])
        return out

    for w in weeks[:max_weeks]:
        L.append("")
        L.append("  第 %s 周 · %s · 组数 +%s"
                 % (w.get("第几周"), w.get("阶段") or "",
                    w.get("组数增量") or 0))
        if w.get("本周要点"):
            L.append("    %s" % w["本周要点"])
        for day in (w.get("安排") or [])[:4]:
            L.extend(render_day(day))
        # 动作要点只在第一周提一次
        items_used = []
        for day in (w.get("安排") or []):
            it = str(day.get("动作ID") or "").split("/")[0]
            if it and it in lib and it not in items_used:
                items_used.append(it)
        for it in items_used[:2]:
            note = (lib.get(it) or {}).get("要点")
            if note:
                L.append("    %s要点：%s" % (it, note))

    if len(weeks) > max_weeks:
        rest = weeks[max_weeks:]
        L.append("")
        L.append("  后续 %d 周：%s"
                 % (len(rest),
                    " → ".join("%s（+%s 组）" % (w.get("阶段") or "",
                                                w.get("组数增量") or 0)
                               for w in rest)))

    L.append("")
    L.append("  ── 完整计划 ──")
    # 说清楚存在哪 —— SINK=pg 时本地没有 plans.json，别指错地方
    _where = ("数据库 fitness_plan" if _uses_pg_sink()
              else "data\\plans\\plans.json")
    L.append("  %d 份，存在 %s（含每天动作、组数、时长）" % (len(plans), _where))
    L.append("  摘要：output\\plans_report.txt")
    return "\n".join(L)


def _uses_pg_sink():
    """结果是不是写到数据库了。"""
    k = (os.environ.get("FITNESS_RESULT") or os.environ.get("FITNESS_SINK")
         or "file").lower()
    return k in ("pg", "postgres", "postgresql", "db")


def do_charts_query(filters=None):
    """列出已经生成的图表，并告诉用户在哪。

    ★ 学生身份下只列群体图，不列个人图。
      个人图文件名带哈希学号（05_学生雷达图_S00022799F8B.png）。
      哈希虽然不可逆，但它是个稳定的假名 —— 泄露出去等于告诉别人
      「这个假名对应的人被分析过」，而且图本身画的是那个人的成绩。
      老师要看个人图可以加 --role teacher。
    """
    d = os.path.join(BASE, "output", "charts")

    # ★ 没有图就现场生成。
    #   流程里已经不再画图了（分工：图表由前端渲染），
    #   但"查看图表"这个动作还在 —— 用户说要看，就该给他看。
    #   原来这里提示"说「分析一下」会一并生成"，而分析早就不画图了 ——
    #   那句话是假的，演示时会当场被问穿。
    existing = []
    if os.path.isdir(d):
        existing = [f for f in os.listdir(d) if f.lower().endswith(".png")]
    if not existing:
        need = os.path.join(BASE, "data", "analysis", "analysis.json")
        if not os.path.exists(need):
            return ("【图表】\n\n"
                    "  还没有分析结果，画不了图。\n"
                    "  先说「分析一下」，再回来看图表。")
        print("  还没有图，现场生成（约 1~2 秒）……")
        ok, dt, err = run_step_with_args("make_charts.py", [])
        if not ok:
            return ("【图表】\n\n  生成失败。\n  %s" % (err or ""))

    L = ["【图表】"]
    if not os.path.isdir(d):
        L.append("")
        L.append("  图表目录不存在。")
        return "\n".join(L)

    files = sorted(f for f in os.listdir(d) if f.lower().endswith(".png"))
    personal = [f for f in files if re.search(r"S[0-9A-Fa-f]{10,}", f)]
    group = [f for f in files if f not in personal]

    if not files:
        L.append("")
        L.append("  图表目录是空的。说「分析一下」会重新生成。")
        return "\n".join(L)

    if is_teacher():
        shown = files
    else:
        # 学生只能看群体图
        shown = group

    L.append("")
    L.append("  目录：%s" % d)
    L.append("")
    for f in shown:
        p = os.path.join(d, f)
        kb = os.path.getsize(p) / 1024.0
        L.append("    %-34s %6.0f KB" % (f, kb))

    if not is_teacher() and personal:
        L.append("")
        L.append("  另有 %d 张个人图表未列出 —— 那涉及具体学生，需要老师权限。"
                 % len(personal))

    L.append("")
    L.append("  %d 张图。打开文件夹看：" % len(shown))
    L.append("    explorer \"%s\"" % d)
    L.append("")
    L.append("  这些图也插进了 output\\异常校验报告.docx 的第八节。")
    return "\n".join(L)


_LOWER_BETTER = None


def lower_is_better():
    """哪些项目是「越小越好」。

    ★ 为什么必须知道方向
      「800米跑最差的五个人」和「引体向上最差的五个人」，
      「最差」对应的数值方向是相反的：
        800米跑（越小越好）→ 最差 = 秒数最大
        引体向上（越大越好）→ 最差 = 个数最少
      如果不区分，800 米会返回跑得最快的五个人，还带着 100 分。
      实测就是这么错的。

    方向定义来自 data/templates/schema.json，不在这里另写一份，
    避免两处不一致。读不到时退回内置的默认值。
    """
    global _LOWER_BETTER
    if _LOWER_BETTER is None:
        try:
            sys.path.insert(0, os.path.join(BASE, "libs"))
            import ingest
            tpl = ingest.load_templates()
            _LOWER_BETTER = {k for k, v in tpl.standard_items.items()
                             if v.get("direction") == "lower_better"}
        except Exception:
            _LOWER_BETTER = {"50米跑", "800米跑", "1000米跑"}
    return _LOWER_BETTER


_WIDE_CACHE = None


def _wide_table():
    """读清洗后的宽表（带缓存，一次会话只读一遍）。

    缓存三种状态：
      None  → 还没读过
      False → 读过了，但读失败（避免反复重试）
      df    → 读好了

    ★ 不能用 `_WIDE_CACHE or None` 返回 —— DataFrame 的真值有歧义，
      会抛 ValueError: The truth value of a DataFrame is ambiguous。
    """
    global _WIDE_CACHE
    if _WIDE_CACHE is None:
        try:
            import pandas as pd
            _WIDE_CACHE = pd.read_csv(WIDE, encoding="utf-8-sig",
                                      dtype={"学号": str})
        except Exception:
            _WIDE_CACHE = False
    if _WIDE_CACHE is False:
        return None
    return _WIDE_CACHE


def values_for(item, filters=None):
    """取某项目的全部成绩值（按性别/等级筛选后）。

    ★ 为什么要两条来源
      analysis.json 的「明细」只有 9 个**评分项目**（BMI、肺活量、50米跑…）。
      身高、体重不参与评分，明细里根本没有 ——
      所以「身高平均多少」原来会答「没有任何人有该项成绩」，
      可实际上 3527 个人都有身高。

      改法：明细里有就用明细（那里有等级，能按等级筛）；
            明细里没有就从清洗宽表取（身高、体重走这条路）。
    """
    filters = filters or {}
    ana = load_json(ANALYSIS, quiet=True)
    students = (ana or {}).get("students") or []
    students = apply_student_filters(students, filters)
    ids = {str(s.get("学号")) for s in students}

    # ⓪ 「总分」不是评分项，是学生身上的顶层字段
    if item == "总分":
        return [float(s["总分"]) for s in students
                if s.get("总分") is not None]

    # ① 先看明细
    vals = []
    for s in students:
        d = (s.get("明细") or {}).get(item)
        if d and d.get("value") is not None:
            vals.append(float(d["value"]))
    if vals:
        return vals

    # ② 明细里没有 → 从宽表取
    w = _wide_table()
    if w is None or item not in w.columns:
        return []
    try:
        import pandas as pd
        sub = w[w["学号"].astype(str).isin(ids)]
        col = pd.to_numeric(sub[item], errors="coerce").dropna()
        return [float(v) for v in col.tolist()]
    except Exception:
        return []


def do_topn_query(spec, filters=None):
    """列出某项目最差的 N 个人（需要老师权限，调用方负责校验）"""
    filters = filters or {}
    ana = load_json(ANALYSIS)
    if not ana:
        return "× 还没有分析结果。先说「分析一下」跑一遍。"

    item = spec["项目"]
    n = int(spec.get("n") or 10)
    worst = spec.get("方向", "worst") == "worst"

    students = apply_student_filters(ana.get("students") or [], filters)

    rows = []
    for s in students:
        d = (s.get("明细") or {}).get(item) or {}
        v = d.get("value")
        if v is None:
            continue
        rows.append((float(v), s, d))

    if not rows:
        return ("【%s】%s\n  没有任何人有该项成绩。"
                % (item, ("%s · " % filter_label(filters)) if filters else ""))

    # ★ 排序方向要按项目性质来：
    #   跑步类越小越好 → 「最差」= 数值最大 → 降序
    #   其他越大越好   → 「最差」= 数值最小 → 升序
    lower = item in lower_is_better()
    ascending = (worst != lower)
    rows.sort(key=lambda x: x[0], reverse=not ascending)
    pick = rows[:n]

    head = "【%s · %s的 %d 人】%s" % (
        item, "最差" if worst else "最好", len(pick),
        ("（%s）" % filter_label(filters)) if filters else "")
    L = [head, ""]
    L.append("  %-3s %-14s %-6s %-10s %-6s %-8s %s"
             % ("#", "学号", "性别", "成绩", "得分", "等级", "短板"))
    for i, (v, s, d) in enumerate(pick, 1):
        shorts = "、".join(x["项目"] for x in (s.get("短板") or [])[:2]) or "—"
        L.append("  %-3d %-14s %-6s %-10g %-6s %-8s %s"
                 % (i, s["学号"][:14], s.get("性别", ""), v,
                    d.get("score") if d.get("score") is not None else "—",
                    s.get("等级", ""), shorts))

    if worst and pick:
        L.append("")
        L.append("  建议：先找这 %d 人做针对性辅导，比全员统一布置更有效。"
                 % len(pick))
    return "\n".join(L)


def parse_topn_query(text, session=None):
    """解析「某项目最差/最好的 N 个人」

    ★ 只认「最差」，不认「最好」。
      「谁最好」没有工作用途，但这份名单流出去就是排名榜 —— 纯风险零收益。

    ★ 必须是「问人」才算 Top-N。
      「仰卧起坐最好的成绩是几个」问的是**数值**，不是人。
      之前没区分，结果用户问成绩、系统吐了一串学生名单。

    ★ 需要老师权限。
      学生身份下直接拒绝，并给出「不带人的问法」作为替代。
    """
    s = str(text)

    # ---- 必须明确在问人 ----
    # 「哪个学生成绩最好」问的是人，不是项目 —— 要拦下来。
    # 但「女生成绩最好的项目」问的是项目，不能误伤（那个走最强项目）。
    asking_people = bool(re.search(
        r"谁|人名|名单|哪些人|哪几个人|哪些同学|"
        r"哪位|哪个学生|哪个同学|哪名学生|哪名同学|哪个娃", s))
    if not asking_people:
        return None

    # ---- 只支持「最差」方向 ----
    if re.search(r"最好|最强|最高|最优秀|排名前", s):
        return {"__denied": "best"}          # 由调用方给出说明
    if not re.search(r"最差|最弱|最低|倒数", s):
        return None

    # ---- 「哪个项目最差」问的是项目，不是人 ----
    if re.search(r"(哪个|那个|什么|哪些|哪项)\s*项目", s):
        return None
    if re.search(r"哪个|什么|哪些", s) and not re.search(r"人|谁|名|位|学生", s):
        return None

    item, alias = find_item(s)
    src = "句中"
    if not item:
        # 指代：优先用「最近提到过的项目」，而不是「上一句的项目」。
        # 中间可能隔了几轮没提项目的查询（如「多少人不及格」），
        # 人的指代不会因为中间插了一句就失效。
        if session:
            item = getattr(session, "last_project", None)
            if item:
                src = "沿用最近提到的项目"
    if not item:
        return None

    # ★ 求人数之前必须先把项目名从文本里剔掉。
    #   "800米跑最差的五个人" 里的 800 会被当成人数 ——
    #   实测直接返回了「最差的 100 人」（被 min(n,100) 截断）。
    cnt_text = s
    for a in sorted(ITEM_QUERY_ALIASES.get(item, []), key=len, reverse=True):
        cnt_text = cnt_text.replace(a, " ")
    n = parse_count(cnt_text, default=10)

    return {"项目": item, "方向": "worst",
            "n": max(1, min(n, 100)), "来源": src}


# ================================================================
#  流程执行
# ================================================================

# 产出在「分析结果之后」的流程：有 analysis.json 时不该从 agent1 重跑
_DOWNSTREAM_PIPELINES = ("plan", "review", "report", "narrative")


def _has_analysis():
    """已有可用的分析结果吗（本地或 PG 都算）。"""
    data = load_json(ANALYSIS, quiet=True)
    return bool(data and data.get("students"))


def do_pipeline(key, filters, extra_args=None, data_dir=None):
    """执行流程。返回 (成功, 汇总文本)。

    计划先打印、再执行 —— 否则用户会先看到「运行 agent1.py」
    却不知道整体在跑什么。

    data_dir：用户在本句里指定的数据目录（如 "C:\\...\\新建文件夹 (2)"）。
              给了就用它，不给才用环境变量里的默认值。
              ★ 一定要把「实际用了哪个目录」打出来 ——
                不显示的话，用户会以为分析的是他刚指的文件夹，
                实际分析的却是上一次的数据，跑完 3000 多人才发现。
    """
    cfg = PIPELINES[key]
    steps = list(cfg["steps"])

    # ★ 下游流程不要从 agent1 重跑
    #
    #   plan / review / report / narrative 的产出都在**分析结果之后**。
    #   如果 analysis.json 已经在了（用户「加载」过或者跑过分析），
    #   再跑 agent1（清洗）纯属浪费 —— 而且会直接失败：
    #   agent1 需要原始数据目录，没配 FITNESS_RAW_DIR 就报
    #   「没有指定数据目录」，整条流程断在第一步。
    #
    #   实测场景：「哪些项目之间存在相关性，怎么提升最差的项目的成绩」
    #   前半句答完，后半句触发 plan 流程 → agent1 没有数据目录 → 中断。
    #   用户看到的就是「答了一半，然后报错」。
    skipped = []
    if key in _DOWNSTREAM_PIPELINES and not data_dir and _has_analysis():
        _skip = {"agent1.py", "agent2.py"}
        skipped = [s for s in steps if s in _skip]
        steps = [s for s in steps if s not in _skip]

    # 参数：带文案/限人数
    if extra_args and extra_args.get("with_llm") and "agent4_narrative.py" not in steps:
        steps.append("agent4_narrative.py")

    # 本次要用的数据目录
    #   · 用户在本句里指定了 → 用它（覆盖环境变量传给子进程）
    #   · 没指定             → 不覆盖，让各脚本用它自己的默认值
    #     （不要在路由器里再抄一份默认路径，抄了迟早跟 agent1 不一致）
    if data_dir:
        env_over = {"FITNESS_RAW_DIR": data_dir}
        show_dir = data_dir
        dir_note = "（本句里指定的）"
        dir_color = tui.C.CYAN
    else:
        env_over = None
        show_dir = os.environ.get("FITNESS_RAW_DIR") or "(未指定)"
        dir_note = "（来自环境变量 FITNESS_RAW_DIR；想换可以在话里直接说路径）" \
            if os.environ.get("FITNESS_RAW_DIR") else \
            "（没设 FITNESS_RAW_DIR。可以在话里直接说路径，「\"D:\\数据\"，分析一下」）"
        dir_color = tui.C.GRAY

    print()
    print("【执行计划】%s" % cfg["name"])
    print("  %s" % cfg["desc"])
    # 数据目录放在最前面，是这一屏最该看清的信息
    print("  数据   %s" % paint(show_dir, dir_color))
    print("         %s" % paint(dir_note, tui.C.GRAY))
    print("  步骤：%s" % " → ".join(steps))
    if skipped:
        print("        %s" % paint(
            "已有分析结果，跳过 %s（直接生成下游内容）" % "、".join(skipped),
            tui.C.GRAY))
    if filters:
        # 说清楚：筛选条件只用于统计，各 Agent 本身不支持按学生筛选
        # （agent3 会为全体学生生成方案）。不能让人以为只处理了筛出来的那部分。
        print("  筛选：%s（仅用于统计，方案/评分仍覆盖全体学生）"
              % "、".join("%s=%s" % (k, v) for k, v in filters.items()))
    print()

    total = 0.0
    failed = None
    for s in steps:
        args = []
        if s == "agent4_narrative.py":
            n = (extra_args or {}).get("llm_limit") or filters.get("limit") or 20
            args = ["--limit", str(n)]
        print("  运行 %-24s" % s, end="", flush=True)
        ok, dt, err = run_step_with_args(s, args, env_over=env_over)
        total += dt
        if ok:
            print(" √ %6.1f 秒" % dt)
        else:
            print(" × %6.1f 秒" % dt)
            failed = (s, err)
            break

    print()
    L = []
    if failed:
        L.append("× 在 %s 中断。" % failed[0])
        L.append("  前面完成的结果仍然有效，可以单独重跑那一步。")
        L.append("")
        L.append("  错误尾部：")
        for line in (failed[1] or "").splitlines()[-5:]:
            L.append("    %s" % line)
        L.append("")
        L.append("  常见原因：数据目录不对 / 缺依赖 / 源文件格式有问题")
        return False, "\n".join(L)

    L.append("√ 全部完成，总耗时 %.1f 秒" % total)
    return True, "\n".join(L)


def run_step_with_args(script, args, env_over=None):
    """带参数运行脚本。tools 下的脚本与 src 下的分开定位。

    env_over：本次调用要覆盖的环境变量。
              主要是 FITNESS_RAW_DIR —— 用户可能在话里直接指定了数据目录。
    """
    TOOL_SCRIPTS = ("make_quality_report.py", "make_charts.py",
                "make_sample_view.py", "export_frontend.py")
    path = os.path.join(TOOLS, script) if script in TOOL_SCRIPTS \
        else os.path.join(SRC, script)
    if not os.path.exists(path):
        return False, 0, "找不到 %s" % path
    t0 = time.perf_counter()
    env = dict(CHILD_ENV)
    if env_over:
        env.update({k: str(v) for k, v in env_over.items()})
    r = subprocess.run([PY, path] + args, capture_output=True, text=True,
                       encoding="utf-8", errors="replace", env=env)
    dt = time.perf_counter() - t0
    # ★ 子进程刚跑完，结果变了 —— 本进程里 ResultSource 的缓存必须失效，
    #   否则接着查询拿到的还是旧数据（实测：agent3 生成完计划，
    #   show_plan_sample 仍然报"读不到"）。
    _clear_result_cache()
    if r.returncode == 0:
        return True, dt, ""
    tail = (r.stderr or r.stdout or "").strip().splitlines()[-6:]
    return False, dt, "\n".join(tail)


def _clear_result_cache():
    """清掉结果源缓存（跑完任何一步之后都要调）。"""
    try:
        import datasource
        src = datasource.make_result_source()
        if hasattr(src, "clear_cache"):
            src.clear_cache()
    except Exception:
        pass


def extract_data_path(text):
    """从输入里抠出数据目录路径。

    ★ 用户很自然会这么说：
        "C:\\Users\\Lenovo\\Desktop\\新建文件夹 (2)"，分析一下学生的成绩
      意思就是「分析这个文件夹里的数据」。
      但原来系统完全无视这个路径，用的是环境变量里残留的旧目录 ——
      跑完 3753 人才发现分析的不是他给的东西。

    支持：
        "C:\\path\\to\\dir"     带引号（路径有空格/括号时必须）
        'C:\\path\\to\\dir'
        C:\\path\\to\\dir      不带引号
    """
    s = str(text)

    # ① 引号包起来的（含空格、括号也安全）—— 优先，因为最明确
    m = re.search(r'[“"]([A-Za-z]:[\\/][^”"]+)[”"]', s)
    if m:
        return m.group(1).strip()
    m = re.search(r"'([A-Za-z]:[\\/][^']+)'", s)
    if m:
        return m.group(1).strip()

    # ② 不带引号：从长到短试着匹配真实存在的目录
    #
    #   难点：中文目录名和中文指令连在一起，正则分不清边界。
    #       "分析一下 C:\\Users\\...\\Desktop\\样例数据"      ← 整条都是路径
    #       "分析一下 C:\\...\\Desktop 看看结果"            ← 后面是指令
    #
    #   所以不靠正则切，靠**磁盘上真的有没有这个目录**来判断：
    #   从最长的候选开始，一位一位往下砍，第一个存在的就是要的。
    m = re.search(r'([A-Za-z]:[\\/].*)', s)
    if m:
        cand = m.group(1).strip()
        for cut in range(len(cand), 2, -1):
            p = cand[:cut].rstrip(" \\/,;，；")
            if len(p) > 3 and os.path.isdir(p):
                return p
        # 一个都不存在 → 返回最长的那个候选，让调用方去报「找不到」。
        # 但要把尾部的指令词摘掉，否则报错信息会很怪：
        #   "找不到这个文件夹：E:\不存在\abc，分析一下"
        p = cand.rstrip(" \\/,;，；")
        for w in ("分析一下", "分析", "跑一遍", "重新跑", "看看结果", "看看",
                  "清洗一下", "清洗", "评分", "统计"):
            if p.endswith(w):
                p = p[:-len(w)].rstrip(" \\/,;，；")
                break
        if len(p) > 3:
            return p
    return None


# ================================================================
#  主入口
# ================================================================
def handle(text, allow_llm=True, dry_run=False, session=None):
    """处理一句话。返回 (是否成功, 输出文本)。

    支持复合意图：一句话里既问问题又要求做事时，两件都办。
    例：「男生成绩最差的项目是什么，有什么训练方法去提升」
        → 先按男生筛选统计短板，再生成训练方案

    session：会话对象。传入时支持追问（「那女生呢」「这个项目最差的五个人」）；
             不传就是无状态，每句话独立解析。
    """
    hits = parse_by_rules(text)
    source = "规则"

    # 新句子里明确说的筛选条件
    new_filters = extract_filters(text)

    # ★ 合并会话里保留的条件：说过「男生」之后，后面不问性别也默认是男生。
    #   人说话就是这样 —— 话题没变，条件就一直有效。
    #   要清掉就说「全体」「所有人」「不限」。
    clear = bool(re.search(r"全体|所有人|全部学生|不限|都算", str(text)))
    if clear:
        if session:
            session.clear_filters()
        filters = dict(new_filters)
    elif session and session.filters:
        filters = dict(session.filters)
        filters.update(new_filters)
    else:
        filters = dict(new_filters)

    # ================================================================
    #  只给了一个路径
    # ================================================================
    #  「"C:\Users\Lenovo\Desktop\新建文件夹 (2)"」
    #  这是在**指定数据源**，不是在提问。
    #  原来会掉进数据闸门，回一句「我现在没有任何数据，回答不了关于学生成绩的问题」——
    #  可用户根本没问成绩，他是在告诉你数据在哪。
    _p = extract_data_path(text)
    if _p:
        _rest = str(text).replace(_p, "")
        _rest = re.sub(r'["“”\'‘’\s,，;；。.]', "", _rest)
        if len(_rest) <= 2:
            if not os.path.isdir(_p):
                return False, ("× 找不到这个文件夹：%s\n\n"
                               "  检查一下路径有没有写错。" % _p)
            files = []
            for ext in (".xls", ".xlsx", ".csv"):
                files += [f for f in os.listdir(_p)
                          if f.lower().endswith(ext) and not f.startswith("~$")]
            L = ["√ 数据源：%s" % _p, ""]
            if files:
                L.append("  里面有 %d 个表格文件：%s"
                         % (len(files), "、".join(sorted(files)[:6])
                            + ("…" if len(files) > 6 else "")))
                L.append("")
                L.append("  说「分析一下」就开始处理 —— 我会告诉你这是什么数据、"
                         "多少学生、哪项最弱。")
            else:
                L.append("  但这个文件夹里没找到 .xls / .xlsx / .csv 文件。")
                L.append("  检查一下是不是选错了目录。")
            return True, "\n".join(L)

    # ================================================================
    #  数据闸门
    # ================================================================
    # 交互模式下，没「加载」过就不回答任何涉及学生成绩的问题。
    #
    # 为什么：
    #   data/analysis/analysis.json 可能是上一次运行留下的。
    #   一打开就读它，用户还没给数据，系统却能报出「3753 人、及格 2317」——
    #   这不是智能，是拿旧数据冒充新数据。答错了比不答更糟。
    #
    # ★ 第一次写错的地方：闸门放在了「问模型」之前。
    #   "学生成绩" 规则匹配不到 → 闸门看到 hits 为空 → 放行 → 然后模型判成查询。
    #   于是照样答了。闸门必须在**意图确定之后**才判断，
    #   所以这里先想办法确认「是不是流程」，确认不了就一律拦。
    if session and not session.data_ready:
        _pipe = [h for h in hits if h[0] == "pipeline"]
        if not _pipe and allow_llm:
            # 规则没认出流程，问一下模型（可能是「跑一遍」这种口语）
            try:
                _k, _key, _reason = parse_by_llm(text)
            except Exception:
                _k, _key, _reason = None, None, ""
            if _k == "pipeline":
                hits = [(_k, _key, 1, _reason)]
                _pipe = hits
        if not _pipe:
            L = ["× 我现在没有任何数据，回答不了关于学生成绩的问题。", ""]
            L.append("  在我拿到数据之前，问什么我都会说不知道 —— 这是故意的，")
            L.append("  不拿上一次运行的结果冒充你这次给的数据。")
            L.append("")
            L.append("  你可以：")
            L.append("    · 输入「加载」         读取已有的分析结果")
            L.append("    · 说「分析一下」        从 data\\raw 重新跑一遍")
            L.append("    · 拖入表格            用「导入体测数据.bat」导入后再输入「加载」")
            return False, "\n".join(L)

    # ---- ⓪-0 问具体某个学生的分数 ----
    # 「张三是多少分」原来因为含「多少分」被 overview 抢走，
    # 答了一段全体统计 —— 答非所问，而且让人以为系统真能查到个人分数。
    # 学生角色不提供个人成绩，老师角色也要走 Top-N 那条路，不能按名字查。
    _person = parse_personal_query(text)
    if _person:
        print("  意图：查询个人成绩（已拒绝）")
        print()
        print("× 不按姓名查个人成绩。")
        print()
        print("  原因：这里存的是**脱敏后的**体测数据，姓名已经是「张**」这种形式，")
        print("        系统本身不掌握谁是谁，按名字查不到。")
        print("        另外即使能查到，按人查分数也不在学校允许的范围里。")
        print()
        if is_teacher():
            print("  如果你是老师、要看某个学生的具体情况，可以这样问：")
            print("    · 引体向上最差的 10 个人")
            print("    · 需要重点关注的学生")
        else:
            print("  想了解整体情况可以这样问：")
            print("    · 多少人不及格")
            print("    · 哪个项目最差")
            print("    · 成绩咋样")
        print()
        return False, ""

    # ---- ⓪-1 追问解释：「为什么会这样」----
    # 放在所有意图判定之前。这类句子没有自己的意图，它是对**上一轮结论**的追问。
    # 原来规则 0 命中 → 问模型 → 模型从 12 个意图里挑一个 →
    # 挑不出来就「没听懂」，挑错了就答非所问。
    _why = parse_why_query(text)
    if _why and session and session.last and allow_llm:
        _pk = session.last.get("key")
        _pT = session.last.get("text") or ""
        if _pk in _answer.LLM_KEYS or _pk in ("grade_dist", "count_students",
                                              "missing", "status"):
            print("  这是在追问原因，让模型基于同一批数据解释……")
            _ana = load_json(ANALYSIS, quiet=True)
            _tr = load_json(TREND, quiet=True)
            _pl = load_json(PLANS, quiet=True) if _pk == "plan_sample" else None
            _facts = _answer.build_facts(_pk, _ana, _tr,
                                         session.filters or filters, _pl)
            _out, _err = _answer.explain_why(text, _pT, _facts)
            if _out:
                print()
                print(_out)
                print()
                session.remember(kind="query", key=_pk,
                                 filters=session.filters or filters,
                                 spec={}, text=_out)
                return True, ""
            print("  （模型没答成：%s）" % (_err or "未知原因"))
            print()
            print("× 这个数据答不了「为什么」。")
            print("  体测数据里只有成绩，没有锻炼习惯、作息、既往病史，")
            print("  所以「为什么考成这样」在数据层面没有答案。")
            print("  想知道原因，得问学生本人，或者查训练记录。")
            print()
            return True, ""

    # ---- ⓪ 对上一份结果的再加工（「动作太多了，推荐两个」）----
    # 放在追问判定之前：这类句子既不是新意图，也不是简单换个条件，
    # 它是"把我刚看到的东西改一改"。原来完全没这一类，
    # 结果落到「训练计划」查询，把同一份计划原样又念一遍。
    _ref = parse_refine_query(text)
    _prev_key = session.last.get("key") if (session and session.last) else None
    _is_plan_ctx = _prev_key in ("plan_sample", "plan")

    if _ref and session and _is_plan_ctx:
        # ① 规则能处理的（推荐N个/太多了）走规则，快且确定
        print("  这是在精简上一份训练计划")
        print()
        print(do_refine_plan(session.filters or filters, _ref["n"]))
        print()
        session.remember(kind="query", key="plan_sample",
                         filters=session.filters or filters,
                         spec={}, text=str(text))
        return True, ""
    elif session and _is_plan_ctx and re.search(_REFINE_SIGNALS, str(text)):
        # ② 规则覆盖不了的说法（不用器械/在家/不想跑步/膝盖有伤），
        #    交给模型做**受约束的筛选** —— 模型只能从动作库里挑原文。
        if allow_llm:
            print("  这是在修改上一份训练计划，问一下模型……")
            out = refine_with_llm(text, session.filters or filters,
                                  _ref["n"] if _ref else None)
            if out:
                print()
                print(out)
                print()
                session.remember(kind="query", key="plan_sample",
                                 filters=session.filters or filters,
                                 spec={}, text=str(text))
                return True, ""

    # ---- ① 先看是不是追问 ----
    # 必须放在所有解析之前：追问句往往「没有完整意图」，
    # 交给下面的规则只会得到「没听懂」。
    if is_followup(text, session):
        return handle_followup(text, session, dry_run)

    # ---- ② 数值统计（最高/最低/平均是多少）----
    # 放在 Top-N 之前：「最好的成绩是几个」问的是数值，不是人。
    ext = parse_stats_query(text, session)
    if ext:
        print("  意图：查询「%s·数值统计」（规则）" % ext["项目"])
        txt = do_stats_query(ext, filters)
        print()
        print(txt)
        print()
        if session:
            session.remember(kind="query", key="stats", filters=filters,
                             spec={"项目": ext["项目"]}, text=str(text))
        starts = parse_by_rules(text)
        if not [h for h in starts if h[0] == "pipeline"]:
            return True, ""
        hits = [h for h in starts if h[0] == "pipeline"]

    # ---- ③ Top-N 查询（某项目最差的 N 个人）----
    # 也要在关键词规则之前：「最差」会被短板统计抢走，
    # 但用户问的是「谁」，不是「哪个项目」。
    topn = parse_topn_query(text, session)
    if topn and topn.get("__denied") == "best":
        print("  意图：查询个人排名（已拒绝）")
        print()
        print("× 「谁最好」这类查询不提供。")
        print()
        print("  原因：优秀的学生不需要干预，这份名单没有工作用途；")
        print("        但一旦流出就是排名榜和攀比材料。")
        print()
        print("  想了解整体水平可以这样问：")
        print("    · 引体向上10个以上的有多少人")
        print("    · 引体向上最高分是多少")
        print("    · 哪个项目最差")
        print()
        return False, ""

    if topn:
        # ★ 权限门禁：个人名单只有老师能看
        if not is_teacher():
            print("  意图：查询个人名单（已拒绝：权限不足）")
            print()
            print(deny_personal("%s最差的 %d 人" % (topn["项目"], topn["n"])))
            print()
            return False, ""

        print("  意图：查询「%s·最差的 %d 人」（规则：%s）"
              % (topn["项目"], topn["n"], topn["来源"]))
        txt = do_topn_query(topn, filters)
        print()
        print(txt)
        print()
        if session:
            session.remember(kind="query", key="topn", filters=filters,
                             spec={"项目": topn["项目"], "n": topn["n"],
                                   "方向": topn["方向"]},
                             text=str(text))
        starts = parse_by_rules(text)
        if not [h for h in starts if h[0] == "pipeline"]:
            return True, ""
        hits = [h for h in starts if h[0] == "pipeline"]

    # ---- ③ 数值门槛查询 ----
    # 这类问题有明确的结构（项目 + 比较 + 阈值），
    # 不能交给普通关键词匹配 —— 否则会被「多少人」抢去回答总人数。
    spec = parse_threshold_query(text)
    if spec:
        print("  意图：查询「成绩门槛统计」（规则：%s %s %g）"
              % (spec["项目"], OP_TEXT[spec["运算符"]], spec["阈值"]))
        txt = do_threshold_query(spec, filters)
        print()
        print(txt)
        print()
        if session:
            session.remember(kind="query", key="threshold", filters=filters,
                             spec=spec, text=str(text))
        # 如果同一句话里还要求做事，继续往下走
        hits = [h for h in hits if h[0] == "pipeline"]
        if not hits:
            return True, ""


    if not hits:
        if allow_llm:
            print("  规则没匹配到，问一下模型……")
            kind, key, reason = parse_by_llm(text)
            if kind:
                hits = [(kind, key, 1, reason)]
                source = "模型"
        if not hits:
            _c = explain_cannot(text)
            if _c:
                L = ["× %s" % _c[0], ""]
                L += ["  " + x for x in _c[1]]
                L.append("")
                return False, "\n".join(L)

            L = ["× 没听懂这句话：%s" % text]
            # 区分「模型也没听懂」和「模型根本连不上」——
            # 后者说明系统整体变弱了，用户有权知道，而不是以为是自己说错了。
            _reason = ""
            if allow_llm:
                try:
                    _ok, _msg = _llm_health()
                    if not _ok:
                        _reason = _msg
                except Exception:
                    pass
            if _reason:
                L.append("")
                L.append("  另外，大模型当前不可用：")
                L.append("    %s" % _reason)
                L.append("  所以这句只能靠关键词匹配，能认的说法会少很多。")
                L.append("  （规则能匹配的查询不受影响，例如「多少人不及格」）")
            L.append("")
            # ★ 不再把 22 个意图全列出来 —— 一屏铺满反而看不出该说什么。
            #   改成给几句**像人话**的示例，用户照着问就行。
            L.append("能做的事，举几个例子：")
            for ex in ("成绩咋样",
                       "多少人不及格",
                       "哪个项目最差",
                       "哪些孩子需要重点关注",
                       "想让及格率提高5个点该抓哪个",
                       "训练计划呢",
                       "分析一下"):
                L.append("  · %s" % ex)
            L.append("")
            L.append("  输入 / 可以看全部说法。")
            return False, "\n".join(L)

    # 注意：这里不要重新 extract_filters(text)。
    # 那会把上面「会话保留条件 + 本句新条件」的合并结果覆盖掉 ——
    # 表现为：先问「男生…」，再问「哪个项目最差」，男生条件丢了。
    # （这个 bug 实测踩过一次，就是这一行造成的。）

    # 拆成两类：查询（快、只读）和流程（慢、会写文件）
    queries = [h for h in hits if h[0] == "query"]
    pipes = [h for h in hits if h[0] == "pipeline"]

    if queries and pipes:
        # ★ 「看训练计划」这类**读结果**的查询，不应该再触发「生成方案」流程。
        #   "训练计划呢" 里既有「训练计划」（查询）又有「计划」（流程关键词），
        #   按原来的逻辑会「先给答案、再白跑 8 秒重新生成一遍」——
        #   用户只是想看，不是要重算。
        # ★ 这几类查询是「回答一个问题」，不是「要你去做事」。
        #   即使句子里撞上了流程关键词，也不该顺手跑一遍流程 ——
        #   实测：「怎么提高及格率」同时命中 leverage 和 plan 流程，
        #   结果先给了策略分析，又白跑 2 秒生成了 3753 份训练方案。
        _ANSWER_ONLY = ("plan_sample", "leverage", "risk", "trend",
                        "grade_dist", "shortboard", "overview",
                        "count_students", "status")
        if queries[0][1] in _ANSWER_ONLY:
            pipes = []
        else:
            print("  这句话包含两件事，都办：先回答「%s」，再执行「%s」"
                  % (QUERIES[queries[0][1]]["name"],
                     PIPELINES[pipes[0][1]]["name"]))

    parts = []
    ok_all = True

    # ---- 先做查询（立即打印，让答案出现在流程进度之前）----
    if queries:
        # ★ 复合句里可能有**两个查询**，比如：
        #   「哪些项目之间存在相关性，怎么提升最差的项目的成绩」
        #   → corr(9) + item_boost(4)
        #   原来只答 queries[0]，后半句直接丢了。
        #   这里最多答两个，且第二个要够分（>=4）才算数，
        #   避免「多少人不及格」顺带匹配到「多少人」这种弱命中被重复回答。
        _todo = [queries[0]]
        for _q in queries[1:]:
            if len(_todo) >= 2:
                break
            if _q[2] >= 4 and _q[1] != _todo[0][1]:
                _todo.append(_q)

        for _idx, (kind, key, score, reason) in enumerate(_todo):
            source_tag = "规则" if _idx == 0 else ("规则·并列" if source == "规则"
                                              else source)
            print("  意图：查询「%s」（%s）" % (QUERIES[key]["name"], source_tag))
            # ★ 分组对比：用户说的是「男女生」/「男女」/「分别看」——
            #   这类要两边都看，不是一个筛选条件。
            #   原来会被子串匹配成「女生」，男生那边整个丢掉。
            _grp = parse_group_signal(text)

            # ★★ 让模型说话（v0.44 的核心改动）
            #   之前：挑完意图就 if-else 渲染固定文本，模型只贡献了一个编号。
            #   现在：代码把数据算好喂给模型，由它组织回答。
            #   模型答不好（超时/数字越界/输出空）→ 自动回落到模板，不会没答案。
            if _grp:
                print("  这句要分性别对比，男 / 女 各算一遍")
                txt = do_grouped(key, filters)
            elif (allow_llm and key in _answer.LLM_KEYS
                  and not os.environ.get("FITNESS_NO_LLM")):
                print("  让模型基于已算好的数据回答……")
                _ana = load_json(ANALYSIS, quiet=True)
                _tr = load_json(TREND, quiet=True)
                _pl = (load_json(PLANS, quiet=True)
                       if key in ("plan_sample", "item_boost") else None)
                out, err = _answer.answer(text, key, _ana, _tr, filters,
                                          plans=_pl)
                if out:
                    txt = out
                else:
                    print("  （模型没答成：%s —— 改用模板）" % (err or "未知原因"))
                    txt = do_query(key, filters)
            else:
                txt = do_query(key, filters)
            print()
            print(txt)
            print()
            if session:
                # ★ 「多少人不及格」里的「不及格」是**问题本身**，不是筛选条件。
                #   如果照原样记成持久条件，后面问「哪个项目最差」就会莫名其妙
                #   变成「不及格的人里哪个项目最差」，而且提示符还显示
                #   [等级分布 · 不及格] 让人以为一直在筛不及格。
                #   grade_dist 本来就忽略 grade 筛选，这里也对应地不记它。
                keep = dict(filters)
                if key in ("grade_dist", "trend", "risk", "leverage"):
                    keep.pop("grade", None)
                session.remember(kind="query", key=key, filters=keep,
                                 spec={}, text=str(text))

    # ---- 再做流程 ----
    if pipes:
        kind, key, score, reason = pipes[0]
        cfg = PIPELINES[key]
        print("  意图：流程「%s」（%s：%s）" % (cfg["name"], source, reason))

        extra = {}
        if re.search(r"大模型|文案|解读|带.{0,2}llm", str(text), re.I):
            extra["with_llm"] = True
        m = re.search(r"限\s*(\d+)|前\s*(\d+)\s*个", str(text))
        if m:
            extra["llm_limit"] = int(m.group(1) or m.group(2))

        # ---- 数据目录：如果这句里给了路径，就用它 ----
        # 用户会说 "C:\...\新建文件夹 (2)"，分析一下学生的成绩 ——
        # 这时候必须分析那个文件夹，不能继续用环境变量里的旧目录。
        want_dir = extract_data_path(text)
        if want_dir:
            if not os.path.isdir(want_dir):
                print()
                print("× 找不到这个文件夹：%s" % want_dir)
                print()
                print("  检查一下路径是不是写错了，或者把文件夹拖到窗口里。")
                return False, ""
            data_dir = want_dir
        else:
            data_dir = None

        if dry_run:
            steps = list(cfg["steps"])
            if extra.get("with_llm"):
                steps.append("agent4_narrative.py")
            parts.append("【预演】将执行：%s" % " → ".join(steps))
        else:
            ok, txt = do_pipeline(key, filters, extra, data_dir=data_dir)
            ok_all = ok_all and ok
            parts.append(txt)
            # 跑完流程数据就有了，自动标记已加载
            if ok and session:
                note = ("来自 %s（刚跑完）" % os.path.basename(data_dir.rstrip("\\/"))
                        if data_dir else "刚跑完，结果已就绪")
                session.mark_loaded(note)

            # ★ 跑完「分析评分 / 全流程」播报结果。
            #   原来只说「√ 全部完成」，用户不知道这批数据是什么样。
            #
            #   注意拼进 parts 而不是直接 print ——
            #   parts 最后才统一输出，直接 print 会跑到「√ 全部完成」前面，
            #   顺序就乱了（先看到结果摘要、再看到"完成"）。
            if ok and key in ("analyze", "full") and not dry_run:
                _sum = summarize_analysis(
                    data_dir or os.environ.get("FITNESS_RAW_DIR"))
                if _sum:
                    parts.append(_sum)

            # ★ 跑完「生成训练方案」要立刻把计划展示出来。
            #   原来只输出「√ 全部完成」，用户看完不知道到底该练什么 ——
            #   计划全在 plans.json 里（3753 份、14 MB），人没法直接读。
            #
            #   v0.47 起优先用模型版本（会挑重点、给理由），
            #   模型不可用或没答成才退回模板。
            #   ——复合句（「哪些项目有相关性，怎么提升」）走的就是这里，
            #     之前这里只出模板，跟前面那句模型回答风格不统一。
            if ok and key in ("plan", "full"):
                _plan = None
                if allow_llm and not os.environ.get("FITNESS_NO_LLM"):
                    _pl = load_json(PLANS, quiet=True)
                    _ana = load_json(ANALYSIS, quiet=True)
                    _out, _err = _answer.answer(
                        "训练计划呢", "plan_sample", _ana, None, filters,
                        plans=_pl)
                    if _out:
                        _plan = "【训练计划】\n\n" + _out
                if not _plan:
                    _plan = show_plan_sample(filters)
                if _plan:
                    parts.append(_plan)
        if session:
            session.remember(kind="pipeline", key=key, filters=filters,
                             spec={}, text=str(text), extra=extra)

    # 查询结果已经在上面直接打印了，这里只返回流程部分，避免重复输出
    return ok_all, "\n\n".join(parts)


# ================================================================
#  终端界面
# ================================================================
def _data_brief():
    """给 banner 用的数据概况。取不到就显示「未生成」。"""
    ana = load_json(ANALYSIS, quiet=True)
    if not ana:
        return [("数据", paint("尚未生成分析结果", tui.C.YELLOW)),
                ("规模", paint("先运行一次「分析一下」", tui.C.GRAY))]
    students = ana.get("students") or []
    dates = {s.get("测试日期", "") for s in students}
    src = "—"
    p = os.path.join(BASE, "data", "clean", "clean_wide.json")
    try:
        with open(p, encoding="utf-8") as fp:
            src = os.path.basename(json.load(fp)["meta"].get("source_dir", "—"))
    except Exception:
        pass
    return [("数据", src), ("规模", "%d 名学生 · %d 次体测" % (len(students), len(dates)))]


# 这个项目的作者标识。写进界面里，谁做的、什么版本，一眼能看到。
AGENT_NAME = "lead"
AGENT_ROLE = "调度中控 Agent"
VERSION = "v0.51"


def show_banner(session=None, ephemeral=False):
    """开场：一个框 + 三行用法 + 提示条

    ★ 不显示「数据源 / 规模 / 身份」这类上次运行留下的信息。
      一打开就说「3753 名学生」是假象 —— 用户还没给数据。
      只显示一件事：**现在到底有没有数据可用**。
    """
    w = tui.term_width()
    inner = w - 2

    title = "  体测数据分析   %s" % paint("·  调度中控", tui.C.GRAY)
    right = paint("%s · %s  " % (AGENT_NAME, VERSION), tui.C.GRAY)

    lines = [
        "",
        tui.row(title, right, inner),
        "",
    ]

    ready = bool(session and session.data_ready)
    if ready:
        lines.append("  %s   %s" % (
            tui.pad("数据", 4),
            paint(session.data_note or "已加载", tui.C.GREEN)))
    else:
        lines.append("  %s   %s" % (
            tui.pad("数据", 4),
            paint("尚未加载", tui.C.YELLOW)))
        # 框内这行不能折行（会破坏边框），所以按宽度选长短两种说法
        hint_text = ("拖入表格后输入「加载」，或直接说「分析一下」"
                     if inner >= 52 else
                     "说「分析一下」或输入「加载」")
        lines.append("  %s   %s" % (
            tui.pad("", 4), paint(hint_text, tui.C.GRAY)))
    lines.append("")

    # 署名行：谁做的、干什么的
    # ★ 分隔线要跟着框宽走。原来写死 40 个，
    #   终端只有 40 列时内宽 38，「  」+40 = 42 超宽 → 被截成「──…」。
    lines.append("  %s" % paint("─" * max(8, min(40, inner - 2)), tui.C.GRAY))
    lines.append("  %s   %s" % (
        paint(AGENT_NAME, tui.C.BOLD, tui.C.ORANGE),
        paint(AGENT_ROLE, tui.C.GRAY)))
    lines.append("")

    print()
    print(tui.box(None, lines))
    print()
    if ready:
        print(tui.hint("· 直接提问，例如「多少人不及格」「男生引体向上10个以上的有多少人」"))
        print(tui.hint("· 说过的条件会被记住，可以接着追问「那女生呢」"))
        print(tui.hint(_quit_hint(w, ephemeral)))
    else:
        print(tui.hint("· 现在还没有数据，问学生成绩会回答「不知道」—— 这是故意的"))
        print(tui.hint("· 输入「加载」读取已有分析结果，或说「分析一下」重新跑一遍"))
        print(tui.hint(_quit_hint(w, ephemeral)))


def _quit_hint(w, ephemeral):
    """退出提示 —— 按终端宽度给三个版本。

    ★ 为什么不直接靠自动折行
      完整那句是「· 输入 / 查看全部命令 · 输入 q 退出 · 退出时会清空本次结果
      （想保留加 --keep）」。窄终端上折行会把「（想保留加 --keep）」整段
      甩到下一行，看起来像排版坏了。宁可用短句，也不要那种孤零零的括号。
    """
    if w >= 66:
        return ("· 输入 / 查看全部命令  ·  输入 q 退出"
                + ("  ·  退出时会清空本次结果（想保留加 --keep）" if ephemeral
                   else ""))
    if w >= 48:
        return ("· / 查看命令  ·  q 退出"
                + ("  ·  退出会清空结果（--keep 保留）" if ephemeral else ""))
    return "· / 命令  ·  q 退出" + ("  ·  退出清空" if ephemeral else "")


def show_help():
    """/ 或 /帮助"""
    # 用显示宽度对齐（中文占两格，%-12s 对不齐）。
    # 列宽按各组最长的名字算：流程里最长是「生成异常校验报告」(8 字 = 16 列)。
    pl = ["  %s  %s" % (tui.pad(v["name"], 18), paint(v["keywords"][0], tui.C.GRAY))
          for v in PIPELINES.values()]
    ql = ["  %s  %s" % (tui.pad(v["name"], 10), paint(v["keywords"][0], tui.C.GRAY))
          for v in QUERIES.values()]

    print()
    print(tui.box("能做的事", [""] + pl + [""], color=tui.C.SKY))
    print()
    print(tui.box("能查的数", [""] + ql + [
        "",
        "  " + tui.pad("成绩门槛", 12) + "  引体向上10个以上的有多少人",
        "  " + tui.pad("最高/最低", 12) + "  引体向上最高分是多少",
    ] + ([
        "",
        "  " + tui.pad("个人名单", 12) + "  引体向上最差的五个人是谁",
        "  " + paint("（需要老师身份）", tui.C.GRAY),
    ] if is_teacher() else [
        "",
        "  " + paint("个人名单需要老师身份", tui.C.YELLOW),
        "  " + paint("启动时加 --role teacher", tui.C.GRAY),
    ]) + [""], color=tui.C.SKY))
    print()
    print(tui.hint("/ 命令列表    /状态 数据情况    /重置 清空上下文    /身份 查看当前身份    q 退出"))


def show_status():
    """/状态"""
    print()
    rows = ["", ]
    for label, path in (("清洗宽表", WIDE), ("分析结果", ANALYSIS),
                        ("纵向趋势", TREND), ("训练方案", PLANS),
                        ("模型文案", NARRATIVE)):
        if os.path.exists(path):
            mt = time.strftime("%m-%d %H:%M",
                               time.localtime(os.path.getmtime(path)))
            sz = os.path.getsize(path) / 1024.0
            rows.append("  %s  %s  %s"
                        % (paint("√", tui.C.GREEN), tui.pad(label, 10),
                           paint("%s  %6.0f KB" % (mt, sz), tui.C.GRAY)))
        else:
            rows.append("  %s  %s  %s"
                        % (paint("×", tui.C.RED), tui.pad(label, 10),
                           paint("未生成", tui.C.GRAY)))
    rows.append("")
    for k, v in _data_brief():
        rows.append("  %s  %s" % (tui.pad(k, 4), v))
    rows.append("")
    print(tui.box("数据状态", rows, color=tui.C.SKY))


def next_hints(session):
    """回答完之后给「下一步可以问什么」—— 降低上手成本"""
    tips = []
    last = session.last if session else None
    if last:
        key = last.get("key")
        if key == "threshold":
            tips = ["那女生呢", "换成良好呢", "这个项目最差的五个人是谁"]
        elif key == "grade_dist":
            tips = ["哪个项目最差", "男生多少人不及格", "多少人没测"]
        elif key == "shortboard":
            tips = ["多少人不及格", "男生哪个项目最差", "数据状态怎么样"]
        elif key == "topn":
            tips = ["再来一次", "换成女生呢", "重置"]
    if not tips:
        if session and not session.data_ready:
            tips = ["加载", "分析一下", "/"]
        else:
            tips = ["多少人不及格", "哪个项目最差", "男生引体向上10个以上的有多少人"]
    return tips


# 退出时要清掉的东西（相对 BASE）。
# 规则：只清「算出来的」，不清「配置」和「交付物」。
_SESSION_DIRS = ("data/analysis", "data/clean", "data/plans",
                  "data/export",          # ← 前端数据也要清
                  "output", "output/charts")
_SESSION_KEEP = {
    "data/plans/exercise_lib.json",   # 训练动作库，是配置
    "output/项目汇报.docx",            # 要交的材料
    "output/项目汇报.pdf",
}


def clear_session_data(quiet=False):
    """清空本次会话算出来的数据，回到「什么都不知道」。

    ★ 为什么需要这个
      用户要的是「临时会话」：关掉就没了，下次打开又是空白。
      不加这个的话，算出来的 analysis.json / plans.json 会一直躺着，
      下次启动虽然显示「尚未加载」，但一按「加载」就全回来了 ——
      等于上一轮的记忆没清干净。

    ★ 清哪些
      派生结果：analysis.json、clean_*.csv、plans.json、图表、各报告
    ★ 不清哪些
      data/raw/*              原始体测数据（删了就真没了）
      data/templates/*        配置
      data/standards.json     国标
      data/.anon_salt         去标识化盐，删了历史哈希就对不上
      exercise_lib.json       动作库（配置不是产物）
      output/项目汇报.docx/.pdf 要交的材料

    返回 (删掉的文件数, 释放的字节数)。
    """
    n, nbytes = 0, 0
    for rel in _SESSION_DIRS:
        d = os.path.join(BASE, rel)
        if not os.path.isdir(d):
            continue
        for name in os.listdir(d):
            full = os.path.join(d, name)
            if not os.path.isfile(full):
                continue
            relpath = os.path.join(rel, name).replace("\\", "/")
            if relpath in _SESSION_KEEP:
                continue
            # 保险：只删 BASE 内的文件
            if not os.path.abspath(full).startswith(os.path.abspath(BASE)):
                continue
            try:
                nbytes += os.path.getsize(full)
                os.remove(full)
                n += 1
            except OSError:
                pass
    # 空目录顺手删掉（下次跑流程会重建）
    for rel in ("data/analysis", "data/clean", "data/export", "output/charts"):
        d = os.path.join(BASE, rel)
        try:
            if os.path.isdir(d) and not os.listdir(d):
                os.rmdir(d)
        except OSError:
            pass
    if not quiet and n:
        print()
        print(tui.hint("√ 已清空本次结果：%d 个文件，%.1f MB"
                       % (n, nbytes / 1024.0 / 1024.0), 2))
        print(tui.hint("  下次打开会是空白的。想保留就加 --keep 启动。", 2))
    return n, nbytes


def interactive(ephemeral=True):
    """交互模式主循环

    ephemeral=True（默认）：退出时清空本次算出来的数据，下次打开是空白。
    想保留结果就用 --keep 启动。
    """
    tui.enable_ansi()

    session = Session()
    show_banner(session, ephemeral=ephemeral)

    while True:
        try:
            hint = session.describe()
            if hint:
                prompt = "%s %s " % (
                    paint("[" + hint + "]", tui.C.GRAY), paint(">", tui.C.CYAN, tui.C.BOLD))
            else:
                prompt = "%s " % paint(">", tui.C.CYAN, tui.C.BOLD)
            text = input(prompt).strip()
        except (EOFError, KeyboardInterrupt):
            print()
            break

        if not text:
            continue

        # ---- 斜杠命令 ----
        low = text.lower()
        if low in ("q", "quit", "exit", "退出"):
            break
        if text in ("/", "/帮助", "/help", "/?"):
            show_help()
            continue
        if text in ("/状态", "/status"):
            show_status()
            continue
        if text in ("/重置", "/reset", "重置", "清空"):
            session = Session()
            print()
            print(tui.hint("√ 上下文已清空", 2))
            print()
            continue
        if text in ("全体", "所有人", "全部", "不限", "都算", "/全体"):
            session.clear_filters()
            print()
            print(tui.hint("√ 已清除筛选条件（性别 / 等级），之后统计全体学生", 2))
            print()
            continue

        if text in ("加载", "/加载", "load", "/load", "读取"):
            print()
            # 先读再说有没有 —— SINK=pg 时本地没有文件，用 exists 会误判
            ana = load_json(ANALYSIS, quiet=True)
            if not ana:
                print(tui.hint("× 没有可加载的分析结果。", 2))
                print(tui.hint("  先导入表格，或说「分析一下」。", 2))
                print()
                continue
            students = (ana or {}).get("students") or []
            if not students:
                print(tui.hint("× 分析结果是空的，没有学生记录。", 2))
                print()
                continue
            dates = {s.get("测试日期", "") for s in students}
            note = "%d 名学生 · %d 次体测" % (len(students), len(dates))
            session.mark_loaded(note)
            print(tui.hint("√ 已加载：%s" % note, 2))
            print(tui.hint("  现在可以提问了。", 2))
            print()
            continue

        if text in ("/卸载", "/清除数据", "卸载"):
            session.forget_data()
            print()
            print(tui.hint("√ 已卸下数据，之后问成绩会说不知道", 2))
            print()
            continue
        if text in ("/身份", "/role"):
            print()
            print(tui.hint("当前身份：%s%s" % (
                role_name(),
                "" if is_teacher() else "（看不到任何个人成绩）"), 2))
            print(tui.hint("老师身份启动：--role teacher", 2))
            print()
            continue

        # ---- 正常提问 ----
        print()
        ok, out = handle(text, allow_llm=True, session=session)
        if out.strip():
            print()
            print(out)

        tips = next_hints(session)
        print()
        print(tui.rule(label="下一步可以", color=tui.C.GRAY))
        print(tui.hint(" · ".join(tips)))
        print()

    print()
    if ephemeral:
        # 用户要的是「临时会话」：关掉就没了，下次打开又是空白。
        # 不清的话，算出来的 analysis.json 会一直躺着 ——
        # 虽然启动时显示「尚未加载」，但一按「加载」就全回来了，
        # 等于上一轮的记忆没清干净。
        clear_session_data()
    print(tui.hint("再见。", 0))
    print()
    return 0


def main():
    ap = argparse.ArgumentParser(
        description="体测数据分析 · 调度中控",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""
示例：
  python src\\agent0_router.py "多少人不及格？"
  python src\\agent0_router.py "男生引体向上10个以上的有多少人"
  python src\\agent0_router.py --role teacher "引体向上最差的五个人是谁"
  python src\\agent0_router.py            # 交互模式（推荐）
""")
    ap.add_argument("request", nargs="*", help="一句话指令")
    ap.add_argument("--no-llm", action="store_true", help="不用模型兜底，纯规则")
    ap.add_argument("--dry-run", action="store_true", help="只解析，不执行")
    ap.add_argument("--role", choices=["student", "teacher", "admin"],
                    default=None,
                    help="身份。默认 student（看不到任何个人成绩）；"
                         "teacher 才能查「谁最需要辅导」这类涉及具体学生的名单。")
    ap.add_argument("--keep", action="store_true",
                    help="退出时保留本次算出来的结果。"
                         "默认不保留 —— 交互模式关掉就清空，下次打开是空白的"
                         "（跟对话式工具一样，只记当轮）。")
    args = ap.parse_args()

    global ROLE
    if args.role:
        ROLE = args.role
        os.environ["FITNESS_ROLE"] = args.role

    if args.request:
        # 单条命令：不套 banner（方便脚本调用 / 重定向到文件）
        # 也不清数据 —— 脚本调用本来就要留结果
        text = " ".join(args.request)
        ok, out = handle(text, allow_llm=not args.no_llm,
                         dry_run=args.dry_run, session=None)
        if out.strip():
            print()
            print(out)
        return 0 if ok else 1

    # 交互模式：退出时清空（除非 --keep）
    return interactive(ephemeral=not args.keep)


if __name__ == "__main__":
    sys.exit(main())
