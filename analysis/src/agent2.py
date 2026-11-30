# -*- coding: utf-8 -*-
r"""
Agent2 · 纵横对比分析（短板清单 + 等级评定）

输入：
  data\clean\clean_wide.csv     Agent1 输出的宽表（一个学生一次体测一行）
  data\standards.json           《国家学生体质健康标准》阈值表

输出：
  data\analysis\analysis.json   每个学生：各项成绩/得分/明细 + 总分 + 等级 + 短板
  output\analysis_report.txt    汇总报告

================================================================
三条设计原则（改动前请先读）
================================================================
1)【年级】宽表里没有年级字段，标准表分 g12（大一大二）/ g34（大三大四）。
   当前统一按 g12。年级信息到位后，改 main() 里取 gg 的那一行即可。

2)【缺失项】某学生某项目没成绩时，总分按"已测项目"重新归一化权重，
   不把未测项当 0 分（否则会被冤枉成不及格）。报告里标注"已测 N 项/权重 M"。

3)【低于最低档】国标表最低到 10 分。比 10 分档还差的，取表中最低分但封顶 59，
   保证一定被判为"短板"；不返回 0，避免把总分过度拉低。
================================================================
"""

import sys
import datasource
import os
import json
from datetime import datetime
from collections import Counter

sys.path.insert(0, os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "libs"))
import pandas as pd

# 项目根目录：优先读环境变量，否则从本文件位置推导
# （src/ 和 tools/ 都在项目根的一级子目录下，所以取两级 dirname）
BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))
WIDE_CSV  = os.path.join(BASE, "data", "clean", "clean_wide.csv")
STD_JSON  = os.path.join(BASE, "data", "standards.json")
OUT_JSON  = os.path.join(BASE, "data", "analysis", "analysis.json")
REPORT    = os.path.join(BASE, "output", "analysis_report.txt")

# 年级分组：默认全部按大一大二
DEFAULT_GRADE_GROUP = "g12"

# 权重兜底（正常情况下从 standards.json 的 weights 读）
WEIGHTS_DEFAULT = {
    "BMI": 15, "肺活量": 15, "50米跑": 20, "坐位体前屈": 10,
    "立定跳远": 10, "力量": 10, "耐力跑": 20,
}

# 等级兜底
GRADE_DEFAULT = {"优秀": 90, "良好": 80, "及格": 60}

# 及格线（单项得分低于此值判为短板）
PASS_LINE = 60


# ================================================================
#  性别与项目映射
# ================================================================
def norm_gender(s):
    """把各种写法统一成 male / female；无法识别返回 None。

    [!] 不能默认成 female —— 性别缺失的学生会被错误地按女生标准评分。
    """
    t = str(s).strip().lower()
    if t in ("男", "male", "m", "1"):
        return "male"
    if t in ("女", "female", "f", "0"):
        return "female"
    return None


def power_key(gender):
    """力量项：男引体向上 / 女一分钟仰卧起坐"""
    return "引体向上" if gender == "male" else "一分钟仰卧起坐"


def endurance_key(gender):
    """耐力项：男 1000 米 / 女 800 米"""
    return "1000米跑" if gender == "male" else "800米跑"


# ================================================================
#  阈值表预编译
# ================================================================
def prepare_tables(std):
    """把 standards.json 里的阈值表预排成 [(得分, 阈值), ...]（得分降序）。

    为什么要预排：
      原实现在 score_by_table() 里每次调用都做一次
      "字典→列表→排序"，3753 个学生 × 7 个项目 = 26000+ 次重复排序。
      表是只读的，排一次就够。

    返回的键是 (项目, 性别, 年级组)，值是已排好序的列表。
    BMI 走区间判断，不在此表内。
    """
    prepared = {}
    for proj, node in std.items():
        if proj.startswith("_") or not isinstance(node, dict):
            continue
        for g in ("male", "female"):
            sub = node.get(g)
            if not isinstance(sub, dict):
                continue
            for gg, tbl in sub.items():
                if not isinstance(tbl, dict):
                    continue
                items = []
                for k, v in tbl.items():
                    ks = str(k).strip()
                    if v is None or not ks.lstrip("-").isdigit():
                        continue
                    items.append((int(ks), v))
                if items:
                    items.sort(key=lambda x: -x[0])
                    prepared[(proj, g, gg)] = items
    return prepared


def get_items(proj, gender, grade_group, std, tables=None):
    """取某个项目已排好序的阈值列表；取不到返回 None。"""
    if tables is not None:
        got = tables.get((proj, gender, grade_group))
        if got:
            return got
        # 年级组取不到时退回 g12
        return tables.get((proj, gender, "g12"))
    # 无预编译表时的慢路径（外部单独调用 score_one 时走这里）
    node = std.get(proj, {}).get(gender, {})
    if not node:
        return None
    tbl = node.get(grade_group) or node.get("g12")
    if not isinstance(tbl, dict):
        return None
    items = [(int(k), v) for k, v in tbl.items()
             if v is not None and str(k).strip().lstrip("-").isdigit()]
    if not items:
        return None
    items.sort(key=lambda x: -x[0])
    return items


# ================================================================
#  单项评分
# ================================================================
def score_bmi(bmi, gender, std):
    """BMI 用区间判定，返回 (得分, 标签)。

    ★ 修过一个真 bug：
      国标区间写的是一位小数（男 正常 17.9~23.9、低体重 ≤17.8），
      而 BMI 计算值是两位小数（如 17.85、23.95）。
      直接比较时 17.85 既 > 17.8 又 < 17.9，落在 0.1 的空隙里，
      原实现会返回 (0, "异常") —— 实测真实数据里有 43 人被误判 0 分。

      修法：先把 BMI 四舍五入到 1 位小数再分档，恰好落在国标边界上；
           再加一层"就近归类"兜底，无论什么值都不会被判 0 分。
    """
    if bmi is None or pd.isna(bmi):
        return None, "未测"
    try:
        v = round(float(bmi), 1)
    except (TypeError, ValueError):
        return None, "格式错误"

    series = std.get("BMI", {})
    node = series.get(gender)
    if not isinstance(node, dict) or not node:
        return None, "无标准"

    for label, rng in node.items():
        try:
            lo, hi = float(rng[0]), float(rng[1])
        except (TypeError, ValueError, IndexError):
            continue
        if lo <= v <= hi:
            return series.get("score", {}).get(label, 0), label

    # 兜底：归到最近的档位，而不是判 0 分
    best, best_d = None, None
    for label, rng in node.items():
        try:
            lo, hi = float(rng[0]), float(rng[1])
        except (TypeError, ValueError, IndexError):
            continue
        d = min(abs(v - lo), abs(v - hi))
        if best_d is None or d < best_d:
            best, best_d = label, d
    if best is None:
        return None, "无标准"
    return series.get("score", {}).get(best, 0), "%s(就近归类)" % best


def score_by_table(table, value, higher_is_better):
    """按阈值表查分（table 为原始字典；内部会转成列表，供外部单独调用用）。

    返回 None 表示"无法评分"（缺值），而不是 0 分。
    """
    if table is None:
        return None
    items = [(int(k), v) for k, v in table.items()
             if v is not None and str(k).strip().lstrip("-").isdigit()]
    if not items:
        return None
    items.sort(key=lambda x: -x[0])
    return score_by_items(items, value, higher_is_better)


def score_by_items(items, value, higher_is_better):
    """在已排序的 [(得分, 阈值)] 上查分。items 必须按得分降序。"""
    if value is None or pd.isna(value) or not items:
        return None
    for sc, thr in items:
        if higher_is_better and value >= thr:
            return sc
        if (not higher_is_better) and value <= thr:
            return sc
    # 低于最低档 → 取表中最低分，但封顶 59，保证一定被判为短板
    return min(items[-1][0], PASS_LINE - 1)


def score_one(proj, value, gender, grade_group, std, tables=None):
    """给一个项目打分，返回 (得分, 说明)。

    gender 可以是 "male"/"female" 或 "男"/"女"；无法识别时返回 (None, "性别缺失")。
    """
    g = norm_gender(gender)
    if g is None:
        return None, "性别缺失"

    if proj == "BMI":
        return score_bmi(value, g, std)

    # 力量项（男引体 / 女仰卧起坐）
    if proj in ("引体向上", "一分钟仰卧起坐"):
        if proj != power_key(g):
            return None, "性别不适用"
        items = get_items(proj, g, grade_group, std, tables)
        if not items:
            return None, "无标准"
        return score_by_items(items, value, True), ""

    # 耐力项（男 1000m / 女 800m）
    if proj in ("1000米跑", "800米跑"):
        if proj != endurance_key(g):
            return None, "性别不适用"
        items = get_items(proj, g, grade_group, std, tables)
        if not items:
            return None, "无标准"
        return score_by_items(items, value, False), ""

    # 其余项目
    items = get_items(proj, g, grade_group, std, tables)
    if not items:
        return None, "无标准"
    higher = proj in std.get("higher_is_better", [])
    return score_by_items(items, value, higher), ""


def grade_of(total_score, grade_levels=None):
    """总分 -> 等级。等级线从 standards.json 的 grade_levels 读。"""
    if total_score is None:
        return "无法评定"
    gl = grade_levels or GRADE_DEFAULT
    for label, line in sorted(gl.items(), key=lambda x: -x[1]):
        if label == "不及格":
            continue
        if total_score >= line:
            return label
    return "不及格"


# ================================================================
#  权重完整性门槛
# ================================================================
# 为什么需要这道门槛
# ----------------------------------------------------------------
# 总分算法是：总分 = Σ(项目得分 × 权重) / 已测权重之和
# 也就是「按已测项目重新归一化」，未测项不按 0 分处理。
#
# 这个设计在数据大体完整时是对的（避免缺一项就把总分拉垮），
# 但数据严重不全时会出荒谬结论：
#
#   某学生只测了「身高体重」(权重 15%)，BMI 正常拿到 100 分
#   → 总分 = 100 / 15% 归一化 = 100 分 → 等级「优秀」
#
# 等于假设「没测的那 85% 也考满分」。这是把 15% 的样本当成 100% 的结论。
#
# 实测案例（假数据测试集）：
#   2024010001 男 已测权重 15% → 总分 100.0「优秀」
#   2022021003 女 已测权重 30% → 总分 89.0「良好」
#
# 处理方式：已测权重低于门槛时，总分照算（那是"已测部分的表现"），
# 但不给等级，标为「无法评定」并说明原因。
# ================================================================

MIN_WEIGHT_FOR_GRADE = 60      # 已测权重低于 60% 不出等级

# 国标各项权重：BMI15 + 肺活量15 + 50米20 + 坐位体前屈10 + 立定跳远10
#              + 力量10 + 耐力20 = 100
# 取 60 的意思是：至少要覆盖到「BMI + 肺活量 + 50米 + 一个力量项」这种程度，
# 才认为样本足以支撑一个等级判断。



def build_weights(std, gender):
    """按性别把「力量/耐力」映射成具体项目，生成该项目清单的权重。"""
    w = dict(WEIGHTS_DEFAULT)
    w.update({k: v for k, v in (std.get("weights") or {}).items()
              if isinstance(v, (int, float))})
    return {
        "BMI": w["BMI"],
        "肺活量": w["肺活量"],
        "50米跑": w["50米跑"],
        "坐位体前屈": w["坐位体前屈"],
        "立定跳远": w["立定跳远"],
        power_key(gender): w["力量"],
        endurance_key(gender): w["耐力跑"],
    }


# ================================================================
#  主流程
# ================================================================
def main():
    if not os.path.exists(WIDE_CSV):
        print("× 找不到宽表：%s" % WIDE_CSV)
        print("  请先运行 src\\agent1.py")
        return 1
    if not os.path.exists(STD_JSON):
        print("× 找不到标准表：%s" % STD_JSON)
        print("  请先运行 src\\gen_standards.py")
        return 1

    with open(STD_JSON, encoding="utf-8") as fp:
        std = json.load(fp)
    wide = pd.read_csv(WIDE_CSV, encoding="utf-8-sig", dtype={"学号": str})

    grade_levels = std.get("grade_levels") or GRADE_DEFAULT
    tables = prepare_tables(std)

    print("读入宽表 %d 行 × %d 列" % (wide.shape[0], wide.shape[1]))
    print("学生数: %d" % wide["学号"].nunique())
    print("标准表: %s" % std.get("_source", "?"))
    print("预编译阈值表: %d 张\n" % len(tables))

    results = []
    skip_gender = Counter()     # 性别与项目不符（正常现象：男女考的项目不同）
    skip_missing = Counter()    # 该项目没成绩
    skip_nostd = Counter()      # 标准表里没有该项目
    skip_nosex = Counter()      # 性别缺失，无法评分

    for _, row in wide.iterrows():
        sid = str(row.get("学号", ""))
        sex_raw = row.get("性别")
        gender = norm_gender(sex_raw)
        gg = DEFAULT_GRADE_GROUP

        if gender is None:
            # 性别缺失 → 整条无法评分，但仍保留在结果里，方便统计
            results.append({
                "学号": sid,
                "姓名": str(row.get("姓名", "")),
                "性别": str(sex_raw) if not pd.isna(sex_raw) else "",
                "测试日期": str(row.get("测试日期", "")),
                "年级组": gg,
                "已测项目数": 0,
                "已测权重": 0,
                "总分": None,
                "等级": "无法评定",
                "无法评定原因": "性别缺失",
                "短板": [],
                "明细": {},
            })
            skip_nosex["(整条)"] += 1
            continue

        weights = build_weights(std, gender)
        items = list(weights.keys())

        detail = {}
        got, got_w, n_scored = 0.0, 0, 0
        shortcomings = []

        for proj in items:
            val = row.get(proj)
            sc, note = score_one(proj, val, gender, gg, std, tables)
            # BMI 基于「单位存疑」的身高/体重时（如体重可能是 140kg，也可能 140斤=70kg），
            # BMI 会差一个数量级，得分完全不可信 → 降级为"不评分"，等人工确认单位后再算
            if proj == "BMI" and bool(row.get("BMI存疑", False)):
                sc, note = None, "身高/体重单位存疑，BMI 不可信（待确认单位）"
            detail[proj] = {
                "value": None if (val is None or pd.isna(val)) else round(float(val), 2),
                "score": sc,
                "weight": weights[proj],
                "note": note,
            }
            if sc is None:
                if note == "性别不适用":
                    skip_gender[proj] += 1
                elif note == "无标准":
                    skip_nostd[proj] += 1
                elif detail[proj]["value"] is None:
                    skip_missing[proj] += 1
                else:
                    skip_nostd[proj] += 1
                continue
            got += sc * weights[proj]
            got_w += weights[proj]
            n_scored += 1
            if sc < PASS_LINE:
                shortcomings.append({
                    "项目": proj,
                    "成绩": detail[proj]["value"],
                    "得分": sc,
                    "差距": "低于及格线",
                })

        total = round(got / got_w, 1) if got_w > 0 else None

        # ---- 等级判定：先看权重够不够 ----
        if total is None:
            grade = "无法评定"
            reason = "没有任何可评分项目"
        elif got_w < MIN_WEIGHT_FOR_GRADE:
            # 总分照算（那是"已测部分的表现"），但不给等级
            grade = "无法评定"
            reason = ("已测权重仅 %d%%，不足以评定等级（至少需 %d%%）"
                      % (got_w, MIN_WEIGHT_FOR_GRADE))
        else:
            grade = grade_of(total, grade_levels)
            reason = None

        results.append({
            "学号": sid,
            "姓名": str(row.get("姓名", "")),
            "性别": {"male": "男", "female": "女"}[gender],
            "测试日期": str(row.get("测试日期", "")),
            "年级组": gg,
            "已测项目数": n_scored,
            "已测权重": got_w,
            "总分": total,
            "等级": grade,
            "等级可信": bool(reason is None and total is not None),
            "无法评定原因": reason,
            "短板": shortcomings,
            "明细": detail,
        })

    # ---------------- 统计 ----------------
    n = len(results)
    lv = Counter(r["等级"] for r in results)

    proj_stat = {}
    for proj in ["BMI", "肺活量", "50米跑", "坐位体前屈", "立定跳远",
                 "引体向上", "一分钟仰卧起坐", "1000米跑", "800米跑"]:
        scores, fails, missing = [], 0, 0
        for r in results:
            d = r["明细"].get(proj)
            if d is None:
                continue
            if d["score"] is None:
                missing += 1
            else:
                scores.append(d["score"])
                if d["score"] < PASS_LINE:
                    fails += 1
        if scores:
            proj_stat[proj] = {
                "有效人数": len(scores),
                "平均分": round(sum(scores) / len(scores), 1),
                "不及格人数": fails,
                "不及格率": round(fails * 100.0 / len(scores), 1),
                "缺失": missing,
            }

    out = {
        "meta": {
            "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "students": n,
            "grade_group_default": DEFAULT_GRADE_GROUP,
            "standard_source": std.get("_source", ""),
            "pass_line": PASS_LINE,
            "grade_levels": grade_levels,
            "note": "年级字段缺失，统一按大一大二标准（g12）计算",
        },
        "level_distribution": dict(lv),
        "project_stats": proj_stat,
        "skip_stats": {
            "性别不适用": dict(skip_gender),
            "无成绩": dict(skip_missing),
            "无标准": dict(skip_nostd),
            "性别缺失条数": sum(skip_nosex.values()),
        },
        "students": results,
    }
    # 统一走 datasource.write_json —— 以后接 PostgreSQL 时改一处即可
    datasource.write_json(out, OUT_JSON)

    # ---------------- 报告 ----------------
    L = []
    L.append("=" * 64)
    L.append("Agent2 纵横对比分析报告")
    L.append("=" * 64)
    L.append("生成时间：%s" % out["meta"]["generated_at"])
    L.append("学生人数：%d" % n)
    L.append("标准来源：%s" % std.get("_source", "?"))
    L.append("等级线：%s" % "、".join("%s≥%s" % (k, v)
                                      for k, v in sorted(grade_levels.items(),
                                                         key=lambda x: -x[1])
                                      if k != "不及格"))
    L.append("")
    L.append("【一、等级分布】")
    for k in ["优秀", "良好", "及格", "不及格", "无法评定"]:
        if lv.get(k):
            L.append("  %-6s %5d 人（%5.1f%%）" % (k, lv[k], lv[k] * 100.0 / n))

    # 无法评定要拆开说清楚，否则会被误以为"数据坏了"
    n_none = lv.get("无法评定", 0)
    if n_none:
        n_nosex = sum(1 for r in results if r.get("无法评定原因") == "性别缺失")
        n_noscore = sum(1 for r in results
                        if r.get("无法评定原因") == "没有任何可评分项目")
        n_loww = sum(1 for r in results
                     if (r.get("无法评定原因") or "").startswith("已测权重"))
        L.append("")
        L.append("  「无法评定」%d 人的构成：" % n_none)
        if n_nosex:
            L.append("    性别缺失           %4d 人（国标男女标准不同，性别缺失无法评分）"
                     % n_nosex)
        if n_noscore:
            L.append("    完全没有可评分项目   %4d 人（一条有效成绩都没有）" % n_noscore)
        if n_loww:
            L.append("    数据不完整          %4d 人（已测权重不足 %d%%，评不出等级）"
                     % (n_loww, MIN_WEIGHT_FOR_GRADE))
            L.append("      → 这些人的总分照算（反映已测部分的表现），但不足以支撑等级结论")
    L.append("")
    L.append("【二、各项目表现】")
    L.append("  项目            有效人数   平均分   不及格   不及格率")
    for proj, st in proj_stat.items():
        L.append("  %-14s %5d %9.1f %7d %8.1f%%"
                 % (proj, st["有效人数"], st["平均分"], st["不及格人数"], st["不及格率"]))
    L.append("")
    L.append("  ※ 有效人数少于 Agent1 的「数据完整度」，原因：")
    L.append("     ① 【性别专属项目】男生考「引体向上 + 1000米跑」，")
    L.append("        女生考「一分钟仰卧起坐 + 800米跑」。这 4 项每项只对一半学生评分。")
    if skip_gender:
        L.append("        本次因性别不适用而跳过：")
        for k, v in skip_gender.most_common():
            L.append("           %-14s %5d 条" % (k, v))
    L.append("     ② 【该项目确实没成绩】")
    if skip_missing:
        for k, v in skip_missing.most_common():
            L.append("         %-14s %5d 条无成绩" % (k, v))
    else:
        L.append("         （无）")
    if skip_nostd:
        L.append("     ③ 【标准表里缺该项目】%s" % dict(skip_nostd))
    if sum(skip_nosex.values()):
        L.append("     ④ 【性别缺失，整条无法评分】%d 条" % sum(skip_nosex.values()))
    L.append("")
    L.append("【三、短板统计（单项得分 < %d）】" % PASS_LINE)
    short_cnt = Counter()
    for r in results:
        for s in r["短板"]:
            short_cnt[s["项目"]] += 1
    if short_cnt:
        for k, v in short_cnt.most_common():
            L.append("  %-14s %5d 人（%.1f%%）" % (k, v, v * 100.0 / n))
    else:
        L.append("  （无）")
    L.append("")
    L.append("【四、学生明细（前 10 人）】")
    for r in results[:10]:
        L.append("  %s %s（%s）总分 %s [%s]  已测 %d 项 / 权重 %d"
                 % (r["学号"][:12], r["姓名"], r["性别"], r["总分"], r["等级"],
                    r["已测项目数"], r["已测权重"]))
        if r["短板"]:
            L.append("      短板：" + "、".join(
                "%s(%s分)" % (s["项目"], s["得分"]) for s in r["短板"]))
    L.append("")
    L.append("【五、说明与局限】")
    L.append("  · 年级字段缺失 → 全部按「大一大二」标准计算，补齐年级后需重跑")
    L.append("  · 总分按「已测项目」重新归一化权重，未测项不按 0 分处理")
    L.append("  · 身高/体重缺失的学生无法算 BMI，该项计入缺失")
    L.append("  · 单项得分 < %d 判为「短板」；60-79 为「待提升」，不计入短板数" % PASS_LINE)
    L.append("  · BMI 先四舍五入到 1 位小数再分档（国标区间就是 1 位小数，")
    L.append("    不取整会落进 0.1 的空隙被误判）")
    L.append("")
    L.append("  【本报告不含纵向趋势】")
    L.append("    个人多次体测的时序对比由独立模块 agent2b_trend.py 计算，")
    L.append("    输出 output\\trend_report.txt 与 data\\analysis\\trend.json。")
    L.append("    两模块分开是因为：横向评分不依赖历史数据，纵向趋势依赖。")
    L.append("    分开后即使没有历史数据，横向分析仍可正常交付。")

    report = "\n".join(L)
    os.makedirs(os.path.dirname(REPORT), exist_ok=True)
    with open(REPORT, "w", encoding="utf-8") as fp:
        fp.write(report)
    print(report)
    print()
    print("已写入:")
    print("  " + OUT_JSON)
    print("  " + REPORT)
    return 0


if __name__ == "__main__":
    sys.exit(main())
